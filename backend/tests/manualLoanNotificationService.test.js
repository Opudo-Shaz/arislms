const test = require('node:test');
const assert = require('node:assert/strict');

const Loan = require('../models/loanModel');
const notificationDispatcher = require('../services/notification/notificationDispatcher');
const repaymentReminderService = require('../services/notification/repaymentReminderService');
const penaltyService = require('../services/penaltyService');
const businessHours = require('../utils/businessHours');
const AuditLogger = require('../utils/auditLogger');
const {
  getLoanState,
  checkEligibility,
  sendManualNotification,
  getManualNotificationOptions,
} = require('../services/notification/manualLoanNotificationService');

const TODAY = '2026-12-20';
const cfg = { defaulted: { minDpd: 31 }, priority: 0 };

const installment = (dueDate, overrides = {}) => ({
  id: dueDate, dueDate, totalAmount: 1000, paidAmount: 0, status: 'pending', ...overrides,
});

const client = { id: 1, firstName: 'Jane', lastName: 'Borrower', phone: '0711111111', email: 'jane@test.com' };
const coSigner = { id: 2, firstName: 'Carl', lastName: 'Guarantor', phone: '0722222222', email: 'carl@test.com' };

const makeLoan = (overrides = {}) => ({
  id: 7,
  status: 'active',
  referenceCode: 'LN-7',
  currency: 'KES',
  penalties: 0,
  coSignerId: 2,
  client,
  coSigner,
  loanProduct: { penaltyRate: 0 },
  repaymentSchedules: [],
  ...overrides,
});

const eligible = (eventKey, loan) => checkEligibility(eventKey, {
  loan, cfg, state: getLoanState(loan.repaymentSchedules, TODAY),
}).eligible;

// ---- eligibility (pure) -----------------------------------------------------

test('co-signer notice requires an installment strictly past its due date', () => {
  assert.equal(eligible('co_signer_overdue_notice', makeLoan({ repaymentSchedules: [installment(TODAY)] })), false);
  assert.equal(eligible('co_signer_overdue_notice', makeLoan({ repaymentSchedules: [installment('2026-12-19')] })), true);
});

test('co-signer notice is ineligible without a co-signer or co-signer contacts', () => {
  const overdue = [installment('2026-12-01')];
  assert.equal(eligible('co_signer_overdue_notice', makeLoan({ coSignerId: null, coSigner: null, repaymentSchedules: overdue })), false);
  assert.equal(eligible('co_signer_overdue_notice', makeLoan({ coSigner: { ...coSigner, phone: null, email: null }, repaymentSchedules: overdue })), false);
});

test('paid installments do not count as overdue', () => {
  const loan = makeLoan({ repaymentSchedules: [installment('2026-12-01', { paidAmount: 1000, status: 'paid' })] });
  assert.equal(eligible('repayment_overdue', loan), false);
  assert.equal(eligible('co_signer_overdue_notice', loan), false);
});

test('due soon and overdue are mutually exclusive', () => {
  const upcoming = makeLoan({ repaymentSchedules: [installment('2026-12-23')] });
  assert.equal(eligible('repayment_due_soon', upcoming), true);
  assert.equal(eligible('repayment_overdue', upcoming), false);

  const late = makeLoan({ repaymentSchedules: [installment('2026-12-10'), installment('2026-12-23')] });
  assert.equal(eligible('repayment_due_soon', late), false);
  assert.equal(eligible('repayment_overdue', late), true);
});

test('due today only when an unpaid installment falls due today', () => {
  assert.equal(eligible('repayment_due_today', makeLoan({ repaymentSchedules: [installment(TODAY)] })), true);
  assert.equal(eligible('repayment_due_today', makeLoan({ repaymentSchedules: [installment('2026-12-21')] })), false);
});

test('default warning needs the defaulted DPD threshold or defaulted status', () => {
  assert.equal(eligible('repayment_default_warning', makeLoan({ repaymentSchedules: [installment('2026-12-10')] })), false);
  assert.equal(eligible('repayment_default_warning', makeLoan({ repaymentSchedules: [installment('2026-11-01')] })), true);
  assert.equal(eligible('repayment_default_warning', makeLoan({ status: 'defaulted', repaymentSchedules: [installment('2026-12-10')] })), true);
});

test('loan defaulted requires defaulted status', () => {
  assert.equal(eligible('loan_defaulted', makeLoan()), false);
  assert.equal(eligible('loan_defaulted', makeLoan({ status: 'defaulted' })), true);
});

test('closed and pre-disbursement loans make everything ineligible', () => {
  for (const status of ['closed', 'approved', 'written_off']) {
    const loan = makeLoan({ status, repaymentSchedules: [installment('2026-12-01')] });
    assert.equal(eligible('repayment_overdue', loan), false, status);
    assert.equal(eligible('co_signer_overdue_notice', loan), false, status);
  }
});

// ---- send / options (stubbed DB + dispatcher) -------------------------------

const stub = (t, loan, { notifyResult, unavailable = [] } = {}) => {
  t.mock.method(Loan, 'findByPk', async () => loan);
  t.mock.method(repaymentReminderService, 'getReminderConfig', async () => cfg);
  t.mock.method(businessHours, 'getBusinessHoursConfig', async () => ({ timezone: 'Africa/Nairobi' }));
  t.mock.method(businessHours, 'localDateKey', () => TODAY);
  t.mock.method(penaltyService, 'getPenaltyConfig', async () => ({ penaltyEnabled: false, graceDays: 0 }));
  t.mock.method(notificationDispatcher, 'isChannelAvailable', async (_e, c) => !unavailable.includes(c));
  const audit = t.mock.method(AuditLogger, 'log', async () => {});
  const notify = t.mock.method(notificationDispatcher, 'notify', async (_e, opts) => notifyResult || {
    skipped: false,
    rows: opts.channels.map((channel) => ({
      channel, status: 'queued', toAddress: channel === 'email' ? opts.recipients[0].email : opts.recipients[0].phone,
    })),
  });
  return { notify, audit };
};

test('co-signer notice goes to the co-signer, not the borrower, with names in the context', async (t) => {
  const loan = makeLoan({ repaymentSchedules: [installment('2026-12-15')] });
  const { notify, audit } = stub(t, loan);

  const result = await sendManualNotification(7, { eventKey: 'co_signer_overdue_notice', channels: ['sms', 'email'] }, { actorUserId: 5 });

  const [eventKey, opts] = notify.mock.calls[0].arguments;
  assert.equal(eventKey, 'co_signer_overdue_notice');
  assert.deepEqual(opts.recipients, [{ email: coSigner.email, phone: coSigner.phone }]);
  assert.equal(opts.context.coSignerName, 'Carl Guarantor');
  assert.equal(opts.context.clientName, 'Jane Borrower');
  assert.equal(opts.context.daysOverdue, 5);
  assert.equal(opts.businessHoursOnly, false);
  assert.equal(opts.dedupeKey, `manual:co_signer_overdue_notice:7:${TODAY}`);
  assert.deepEqual(result.queued.map((q) => q.channel), ['sms', 'email']);
  assert.ok(!result.queued[0].toAddress.includes('0722222222'), 'addresses are masked');
  assert.equal(audit.mock.calls[0].arguments[0].action, 'SEND_NOTIFICATION');
});

test('ineligible event is rejected with 409 and nothing is queued', async (t) => {
  const loan = makeLoan({ repaymentSchedules: [installment(TODAY)] });
  const { notify } = stub(t, loan);

  await assert.rejects(
    sendManualNotification(7, { eventKey: 'co_signer_overdue_notice', channels: ['sms'] }, { actorUserId: 5 }),
    (err) => err.statusCode === 409,
  );
  assert.equal(notify.mock.callCount(), 0);
});

test('a repeat send the same day (dedupe suppresses every row) is a 409', async (t) => {
  const loan = makeLoan({ repaymentSchedules: [installment('2026-12-15')] });
  stub(t, loan, { notifyResult: { skipped: false, rows: [] } });

  await assert.rejects(
    sendManualNotification(7, { eventKey: 'repayment_overdue', channels: ['sms'] }, { actorUserId: 5 }),
    (err) => err.statusCode === 409 && /already sent/.test(err.message),
  );
});

test('only channels that are enabled and reach the recipient are used', async (t) => {
  const loan = makeLoan({ client: { ...client, email: null }, repaymentSchedules: [installment('2026-12-15')] });
  const { notify } = stub(t, loan, { unavailable: ['whatsapp'] });

  await sendManualNotification(7, { eventKey: 'repayment_overdue', channels: ['sms', 'whatsapp', 'email', 'in_app'] }, { actorUserId: 5 });
  assert.deepEqual(notify.mock.calls[0].arguments[1].channels, ['sms']);
});

test('no usable channel is a 422', async (t) => {
  const loan = makeLoan({ client: { ...client, phone: null }, repaymentSchedules: [installment('2026-12-15')] });
  stub(t, loan);

  await assert.rejects(
    sendManualNotification(7, { eventKey: 'repayment_overdue', channels: ['sms'] }, { actorUserId: 5 }),
    (err) => err.statusCode === 422,
  );
});

test('missing loan is a 404', async (t) => {
  stub(t, null);
  await assert.rejects(getManualNotificationOptions(99), (err) => err.statusCode === 404);
});

test('options list eligibility, available channels and a masked recipient', async (t) => {
  const loan = makeLoan({ repaymentSchedules: [installment('2026-12-15')] });
  stub(t, loan, { unavailable: ['whatsapp'] });

  const options = await getManualNotificationOptions(7);
  const byKey = Object.fromEntries(options.map((o) => [o.eventKey, o]));
  assert.equal(byKey.co_signer_overdue_notice.eligible, true);
  assert.equal(byKey.co_signer_overdue_notice.audience, 'co_signer');
  assert.equal(byKey.co_signer_overdue_notice.recipient.name, 'Carl G.');
  assert.deepEqual(byKey.repayment_overdue.channels, ['sms', 'email']);
  assert.equal(byKey.repayment_due_today.eligible, false);
  assert.ok(byKey.repayment_due_today.reason);
});
