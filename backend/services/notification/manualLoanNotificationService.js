/**
 * manualLoanNotificationService — lets staff send a loan notification on demand from the loan
 * detail page ("More actions → Send notification").
 *
 * Only events that fit the loan's current repayment state are sendable (e.g. "overdue" needs an
 * installment past its due date). Sends are queued immediately (not deferred to business hours)
 * and limited to one per loan, event and local day via the dispatcher's dedupeKey.
 */
const Loan = require('../../models/loanModel');
const LoanStatus = require('../../enums/loanStatus');
const NotificationChannel = require('../../enums/notificationChannel');
const NotificationDeliveryStatus = require('../../enums/notificationDeliveryStatus');
const NotificationEventType = require('../../enums/notificationEventType');
const notificationDispatcher = require('./notificationDispatcher');
const { buildRecipients } = require('./notificationTriggers');
const repaymentReminderService = require('./repaymentReminderService');
const penaltyService = require('../penaltyService');
const businessHours = require('../../utils/businessHours');
const AuditLogger = require('../../utils/auditLogger');
const { maskName, maskPhone, maskEmail } = require('../../utils/helpers');
const logger = require('../../config/logger');

const Audience = Object.freeze({ CLIENT: 'client', CO_SIGNER: 'co_signer' });

/** Loans with a live repayment schedule. */
const SENDABLE_LOAN_STATUSES = new Set([
  LoanStatus.DISBURSED,
  LoanStatus.ACTIVE,
  LoanStatus.PARTIALLY_PAID,
  LoanStatus.OVERDUE,
  LoanStatus.DEFAULTED,
]);

/** Clients and co-signers are reached on these (in-app is staff-only; push has no provider yet). */
const MANUAL_CHANNELS = [
  NotificationChannel.SMS,
  NotificationChannel.WHATSAPP,
  NotificationChannel.EMAIL,
];

/** True when `person` has an address for `channel`. */
function hasAddress(person, channel) {
  if (!person) return false;
  return channel === NotificationChannel.EMAIL ? !!person.email : !!person.phone;
}

const ok = { eligible: true, reason: null };
const no = (reason) => ({ eligible: false, reason });

/** Ordered list of manually sendable events and their eligibility rules. */
const MANUAL_EVENTS = Object.freeze({
  [NotificationEventType.REPAYMENT_DUE_SOON]: {
    label: 'Repayment due soon',
    audience: Audience.CLIENT,
    check: (s) => {
      if (s.overdueInstallments.length) return no('The loan has overdue installments — send an overdue reminder instead.');
      if (!s.nextInstallment || s.daysToDue < 1) return no('No unpaid installment is due in the coming days.');
      return ok;
    },
  },
  [NotificationEventType.REPAYMENT_DUE_TODAY]: {
    label: 'Repayment due today',
    audience: Audience.CLIENT,
    check: (s) => (s.dueTodayInstallment ? ok : no('No unpaid installment is due today.')),
  },
  [NotificationEventType.REPAYMENT_OVERDUE]: {
    label: 'Repayment overdue',
    audience: Audience.CLIENT,
    check: (s) => (s.overdueInstallments.length ? ok : no('No installment is past its due date.')),
  },
  [NotificationEventType.REPAYMENT_DEFAULT_WARNING]: {
    label: 'Default warning (final demand)',
    audience: Audience.CLIENT,
    check: (s, { loan, cfg }) => {
      if (loan.status === LoanStatus.DEFAULTED && s.overdueInstallments.length) return ok;
      if (s.overdueInstallments.length && s.dpd >= cfg.defaulted.minDpd) return ok;
      return no(`Only for loans in default or at least ${cfg.defaulted.minDpd} days past due.`);
    },
  },
  [NotificationEventType.LOAN_DEFAULTED]: {
    label: 'Loan defaulted',
    audience: Audience.CLIENT,
    check: (_s, { loan }) => (loan.status === LoanStatus.DEFAULTED ? ok : no('The loan is not in defaulted status.')),
  },
  [NotificationEventType.CO_SIGNER_OVERDUE_NOTICE]: {
    label: 'Co-signer overdue notice',
    audience: Audience.CO_SIGNER,
    check: (s, { loan }) => {
      if (!loan.coSignerId) return no('The loan has no co-signer.');
      if (!loan.coSigner || !(loan.coSigner.phone || loan.coSigner.email)) return no('The co-signer has no phone number or email.');
      if (!s.overdueInstallments.length) return no('Only available while an installment is unpaid past its due date.');
      return ok;
    },
  },
});

const MANUAL_EVENT_KEYS = Object.freeze(Object.keys(MANUAL_EVENTS));

const httpError = (message, statusCode) => Object.assign(new Error(message), { statusCode });

/**
 * Pure: repayment state of a loan's schedule on `todayKey` ('YYYY-MM-DD').
 * Overdue means strictly past the due date — an installment due today is not overdue.
 */
function getLoanState(schedules, todayKey) {
  const unpaid = (schedules || [])
    .filter(repaymentReminderService.isUnpaid)
    .sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)));

  const overdueInstallments = unpaid.filter((s) => businessHours.daysBetween(String(s.dueDate), todayKey) > 0);
  const nextInstallment = unpaid.find((s) => businessHours.daysBetween(todayKey, String(s.dueDate)) >= 0) || null;
  const dueTodayInstallment = unpaid.find((s) => String(s.dueDate) === todayKey) || null;

  return {
    overdueInstallments,
    dpd: overdueInstallments.length ? businessHours.daysBetween(String(overdueInstallments[0].dueDate), todayKey) : 0,
    nextInstallment,
    dueTodayInstallment,
    daysToDue: nextInstallment ? businessHours.daysBetween(todayKey, String(nextInstallment.dueDate)) : null,
  };
}

/** Pure: eligibility of `eventKey` for `loan` given its schedule state. */
function checkEligibility(eventKey, { loan, state, cfg }) {
  const event = MANUAL_EVENTS[eventKey];
  if (!event) return no('This notification cannot be sent manually.');
  if (!SENDABLE_LOAN_STATUSES.has(loan.status)) return no(`Not available for ${loan.status} loans.`);
  return event.check(state, { loan, cfg });
}

/** Context for buildContext: the classification shape repaymentReminderService expects. */
function toClassification(state) {
  return {
    dpd: state.dpd,
    overdueInstallments: state.overdueInstallments,
    nextInstallment: state.nextInstallment,
    daysToDue: state.daysToDue ?? '',
  };
}

function fullName(person) {
  return person ? `${person.firstName || ''} ${person.lastName || ''}`.trim() : '';
}

function maskedRecipient(person) {
  if (!person) return null;
  return {
    name: maskName(person.firstName, person.lastName),
    phone: person.phone ? maskPhone(person.phone) : null,
    email: person.email ? maskEmail(person.email) : null,
  };
}

function maskAddress(channel, address) {
  if (!address) return null;
  return channel === NotificationChannel.EMAIL ? maskEmail(address) : maskPhone(address);
}

async function loadLoan(loanId) {
  const loan = await Loan.findByPk(loanId, {
    include: [
      { association: 'repaymentSchedules', required: false, separate: true },
      { association: 'client', required: false, attributes: ['id', 'firstName', 'lastName', 'email', 'phone'] },
      { association: 'coSigner', required: false, attributes: ['id', 'firstName', 'lastName', 'email', 'phone'] },
      { association: 'loanProduct', required: false, attributes: ['id', 'penaltyRate'] },
    ],
  });
  if (!loan) throw httpError('Loan not found', 404);
  return loan;
}

async function loadEvaluationContext(loan, now) {
  const [cfg, hours] = await Promise.all([
    repaymentReminderService.getReminderConfig(),
    businessHours.getBusinessHoursConfig(),
  ]);
  const todayKey = businessHours.localDateKey(now, hours.timezone);
  return { cfg, todayKey, state: getLoanState(loan.repaymentSchedules, todayKey) };
}

/**
 * Channels that would actually deliver `eventKey` to `person`: template-enabled ∩ globally
 * enabled ∩ the person has an address for it.
 */
async function availableChannels(eventKey, person) {
  const candidates = MANUAL_CHANNELS.filter((c) => hasAddress(person, c));
  const checks = await Promise.all(candidates.map((c) => notificationDispatcher.isChannelAvailable(eventKey, c)));
  return candidates.filter((_c, i) => checks[i]);
}

/**
 * Every manually sendable event with its eligibility for this loan, the channels it can go out
 * on, and a masked preview of who would receive it.
 */
async function getManualNotificationOptions(loanId, { now = new Date() } = {}) {
  const loan = await loadLoan(loanId);
  const { cfg, state } = await loadEvaluationContext(loan, now);

  return Promise.all(MANUAL_EVENT_KEYS.map(async (eventKey) => {
    const event = MANUAL_EVENTS[eventKey];
    const person = event.audience === Audience.CO_SIGNER ? loan.coSigner : loan.client;
    const { eligible, reason } = checkEligibility(eventKey, { loan, state, cfg });
    const channels = await availableChannels(eventKey, person);
    return {
      eventKey,
      label: event.label,
      audience: event.audience,
      eligible: eligible && channels.length > 0,
      reason: eligible && !channels.length ? 'No enabled channel reaches this recipient (check their contacts and the template).' : reason,
      channels,
      recipient: maskedRecipient(person),
    };
  }));
}

/**
 * Queues one manual notification for a loan. Throws errors carrying `statusCode`:
 * 404 loan missing, 409 not eligible / already sent today, 422 nothing deliverable.
 *
 * @param {number} loanId
 * @param {{eventKey:string, channels:string[]}} payload
 * @param {{actorUserId:number, userAgent?:string, now?:Date}} meta
 */
async function sendManualNotification(loanId, { eventKey, channels }, { actorUserId, userAgent, now = new Date() } = {}) {
  const event = MANUAL_EVENTS[eventKey];
  if (!event) throw httpError('This notification cannot be sent manually.', 400);

  const loan = await loadLoan(loanId);
  const { cfg, todayKey, state } = await loadEvaluationContext(loan, now);

  const { eligible, reason } = checkEligibility(eventKey, { loan, state, cfg });
  if (!eligible) throw httpError(reason, 409);

  const person = event.audience === Audience.CO_SIGNER ? loan.coSigner : loan.client;
  const recipients = buildRecipients({ client: person });
  if (!recipients.length) throw httpError('The recipient has no phone number or email.', 422);

  const available = await availableChannels(eventKey, person);
  const selected = (channels || []).filter((c) => available.includes(c));
  if (!selected.length) throw httpError('None of the selected channels can reach this recipient.', 422);

  const penaltyCfg = await penaltyService.getPenaltyConfig();
  const context = {
    ...repaymentReminderService.buildContext(loan, loan.client, toClassification(state), penaltyCfg),
    ...(event.audience === Audience.CO_SIGNER ? { coSignerName: fullName(loan.coSigner) } : {}),
  };

  const result = await notificationDispatcher.notify(eventKey, {
    recipients,
    channels: selected,
    context,
    relatedLoanId: loan.id,
    dedupeKey: `manual:${eventKey}:${loan.id}:${todayKey}`,
    priority: cfg.priority,
    businessHoursOnly: false,
  });

  if (result?.skipped) {
    throw httpError(`Notification not sent (${String(result.reason || 'unknown').replace(/_/g, ' ')}).`, 422);
  }
  // Every selected channel has an address, so a missing row means the dispatcher's dedupe suppressed it.
  const queuedRows = (result?.rows || []).filter((r) => r.status === NotificationDeliveryStatus.QUEUED);
  if (!queuedRows.length) throw httpError('This notification was already sent for this loan today on the selected channel(s).', 409);

  const queued = queuedRows.map((r) => ({ channel: r.channel, toAddress: maskAddress(r.channel, r.toAddress) }));

  await AuditLogger.log({
    entityType: 'LOAN',
    entityId: loan.id,
    action: 'SEND_NOTIFICATION',
    data: { eventKey, audience: event.audience, channels: selected, queued: queued.map((q) => q.channel) },
    actorId: actorUserId || AuditLogger.SYSTEM_USER_ID,
    options: { actorType: 'USER', source: userAgent },
  });

  logger.info(`[manualLoanNotification] user ${actorUserId} sent ${eventKey} for loan ${loan.id} on ${queued.map((q) => q.channel).join(',')}`);
  return { eventKey, audience: event.audience, queued };
}

module.exports = {
  Audience,
  MANUAL_EVENTS,
  MANUAL_EVENT_KEYS,
  MANUAL_CHANNELS,
  getLoanState,
  checkEligibility,
  getManualNotificationOptions,
  sendManualNotification,
};
