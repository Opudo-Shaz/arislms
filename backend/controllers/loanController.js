const Joi = require('joi');
const loanService = require('../services/loanService');
const coSignerConsentService = require('../services/coSignerConsentService');
const Loan = require('../models/loanModel');
const logger = require('../config/logger');
const { getUserId, isAdmin } = require('../utils/helpers');
const { validateSync } = require('../utils/validationMiddleware');
const LoanResponseDto = require('../dtos/loan/LoanResponseDto');
const LoanRequestDto = require('../dtos/loan/LoanRequestDto');
const SendLoanNotificationRequestDto = require('../dtos/loan/SendLoanNotificationRequestDto');
const manualLoanNotificationService = require('../services/notification/manualLoanNotificationService');
const missedPaymentService = require('../utils/missedPaymentService');
const { parseKeysetQuery, toPaginationDto } = require('../utils/keysetPagination');

exports.getAllLoans = async (req, res) => {
  try {
    const { cursor, direction, limit } = parseKeysetQuery(req.query);
    const { status, search } = req.query;

    const result = await loanService.getAllLoans({ cursor, direction, limit, status, search });

    return res.status(200).json({
      success: true,
      data: result.rows.map(l => new LoanResponseDto(l)),
      pagination: toPaginationDto(result),
    });
  } catch (error) {
    logger.error(`GetAllLoans Error: ${error.message}`);
    if (error.statusCode === 400) return res.status(400).json({ success: false, message: error.message });
    return res.status(500).json({ success: false, message: 'Server error fetching loans' });
  }
};

exports.getMyLoans = async (req, res) => {
  // Client loans are served by the self-service portal API with a client session.
  return res.status(410).json({ success: false, message: 'Moved: use GET /api/portal/me/loans with a client session' });
};

exports.getLoanById = async (req, res) => {
  try {
    const userId = getUserId(req);
    const loanId = req.params.id;

    logger.info(`User ${userId} fetching loan ${loanId}`);

    const loan = await loanService.getLoanById(
      loanId,
      req.user.roles,
      userId
    );

    if (!loan) {
      return res.status(404).json({
        success: false,
        message: 'Loan not found'
      });
    }

    if (loan === 403) {
      return res.status(403).json({
        success: false,
        message: 'Access denied: You can only access your own loans'
      });
    }

    return res.status(200).json({
      success: true,
      data: new LoanResponseDto(loan)
    });
  } catch (error) {
    logger.error(`GetLoanById Error (${req.params.id}): ${error.message}`);

    // Map known service errors to appropriate HTTP status codes
    const msg = (error && error.message) ? error.message : 'Server error fetching loan';
    let status = 500;
    if (/not found/i.test(msg)) status = 404;
    else if (/access denied/i.test(msg)) status = 403;

    return res.status(status).json({
      success: false,
      message: msg
    });
  }
};

exports.createLoanWithoutCreditScoring = async (req, res) => {
  try {
    const userId = getUserId(req);
    const userAgent = req.headers['user-agent'];


    logger.info(`User ${userId} creating a new loan`);

    // Validate request payload with Joi schema
    const validation = validateSync(req.body, LoanRequestDto.createSchema);
    if (!validation.valid) {
      logger.warn(`Loan creation validation failed: ${JSON.stringify(validation.errors)}`);
      return res.status(400).json({
        success: false,
        message: 'Validation error',
        errors: validation.errors
      });
    }

    const newLoan = await loanService.createLoanWithoutCreditScoring(validation.value, req.user, userAgent);

    return res.status(201).json({
      success: true,
      message: 'Loan created successfully',
      data: new LoanResponseDto(newLoan)
    });
  } catch (error) {
    logger.error(`CreateLoan Error: ${error.message}`);

    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

/**
 * Create a new loan with integrated credit scoring and risk policy evaluation
 * POST /loans
 */
exports.createLoan = async (req, res) => {
  try {
    const userId = getUserId(req);
    const userAgent = req.headers['user-agent'];

    logger.info(`User ${userId} creating a new loan with credit scoring`);

    // Validate request payload with Joi schema
    const validation = validateSync(req.body, LoanRequestDto.createSchema);
    if (!validation.valid) {
      logger.warn(`Loan creation validation failed: ${JSON.stringify(validation.errors)}`);
      return res.status(400).json({
        success: false,
        message: 'Validation error',
        errors: validation.errors
      });
    }

    const newLoan = await loanService.createLoan(validation.value, req.user, userAgent);

    return res.status(201).json({
      success: true,
      message: 'Loan created successfully with credit scoring',
      data: new LoanResponseDto(newLoan)
    });
  } catch (error) {
    logger.error(`CreateLoan Error: ${error.message}`);

    // Return 422 for policy rejection (unprocessable entity)
    const status = error.message.includes('rejected by risk policy') ? 422 : 500;

    return res.status(status).json({
      success: false,
      message: error.message
    });
  }
};

exports.updateLoan = async (req, res) => {
  try {
    const userId = getUserId(req);
    const userAgent = req.headers['user-agent'];
    const loanId = req.params.id;

    logger.info(`User ${userId} updating loan ${loanId}`);

    // Validate request payload with Joi schema
    const validation = validateSync(req.body, LoanRequestDto.updateSchema);
    if (!validation.valid) {
      logger.warn(`Loan update validation failed: ${JSON.stringify(validation.errors)}`);
      return res.status(400).json({
        success: false,
        message: 'Validation error',
        errors: validation.errors
      });
    }

    const updatedLoan = await loanService.updateLoan(loanId, validation.value, userId, userAgent);

    return res.status(200).json({
      success: true,
      message: 'Loan updated successfully',
      data: new LoanResponseDto(updatedLoan)
    });
  } catch (error) {
    logger.error(`UpdateLoan Error (${req.params.id}): ${error.message}`);

    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

exports.approveLoan = async (req, res) => {
  try {
    const userId = getUserId(req);
    const userAgent = req.headers['user-agent'];
    const loanId = req.params.id;
    const { approvalDate } = req.body;
    logger.info(JSON.stringify(req.user));

    if(!isAdmin(req.user.roles)) {
      return res.status(403).json({
        success: false,
        message: 'User not authorized to approve loans'
      });
    }

    logger.info(`User ${userId} approving loan ${loanId}`);

    // Validate approval date is provided
    if (!approvalDate) {
      return res.status(400).json({
        success: false,
        message: 'Approval date is required'
      });
    }

    // Validate date format
    const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
    if (!dateRegex.test(approvalDate)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid date format. Expected YYYY-MM-DD'
      });
    }

    // Validate it's a valid date
    const parsedDate = new Date(approvalDate);
    if (isNaN(parsedDate.getTime())) {
      return res.status(400).json({
        success: false,
        message: 'Invalid approval date'
      });
    }

    const approvedLoan = await loanService.approveLoan(
      loanId,
      approvalDate,
      userId,
      userAgent
    );

    return res.status(200).json({
      success: true,
      message: 'Loan approved successfully',
      data: new LoanResponseDto(approvedLoan)
    });
  } catch (error) {
    logger.error(`ApproveLoan Error (${req.params.id}): ${error.message}`);

    // Map known errors to appropriate status codes
    let status = 500;
    const msg = error.message;

    if (/not found/i.test(msg)) {
      status = 404;
    } else if (/cannot be approved/i.test(msg)) {
      status = 400;
    }

    return res.status(status).json({
      success: false,
      message: msg
    });
  }
};

exports.rejectLoan = async (req, res) => {
  try {
    const userId = getUserId(req);
    const userAgent = req.headers['user-agent'];
    const loanId = req.params.id;
    const { rejectionNote } = req.body;

    if (!isAdmin(req.user.roles)) {
      return res.status(403).json({
        success: false,
        message: 'User not authorized to reject loans'
      });
    }

    if (!rejectionNote || !String(rejectionNote).trim()) {
      return res.status(400).json({
        success: false,
        message: 'A rejection note is required'
      });
    }

    logger.info(`User ${userId} rejecting loan ${loanId}`);
    const rejectedLoan = await loanService.rejectLoan(loanId, String(rejectionNote).trim(), userId, userAgent);

    return res.status(200).json({
      success: true,
      message: 'Loan rejected successfully',
      data: new LoanResponseDto(rejectedLoan)
    });
  } catch (error) {
    logger.error(`RejectLoan Error (${req.params.id}): ${error.message}`);
    let status = 500;
    const msg = error.message;
    if (/not found/i.test(msg)) status = 404;
    else if (/cannot be rejected/i.test(msg)) status = 400;
    return res.status(status).json({ success: false, message: msg });
  }
};

exports.deleteLoan = async (req, res) => {
  try {
    const userId = getUserId(req);
    const userAgent = req.headers['user-agent'];
    const loanId = req.params.id;
    // DELETE requests often have their body stripped by clients/proxies, so
    // fall back to query params (e.g. DELETE /loans/:id?reason=data_entry_error)
    const { reason, notes } = (req.body && req.body.reason)
      ? req.body
      : req.query;

    logger.warn(`User ${userId} deleting loan ${loanId} (reason: ${reason})`);

    await loanService.deleteLoan(loanId, { reason, notes }, userId, userAgent);

    return res.status(200).json({
      success: true,
      message: 'Loan deleted successfully'
    });
  } catch (error) {
    logger.error(`DeleteLoan Error (${req.params.id}): ${error.message}`);

    const status = error.statusCode
      || (/not found/i.test(error.message) ? 404
        : /disabled by system configuration/i.test(error.message) ? 403
        : /reason/i.test(error.message) ? 422
        : 500);

    return res.status(status).json({
      success: false,
      message: error.message
    });
  }
};

exports.disburseLoan = async (req, res) => {
  try {
    const userId = getUserId(req);
    const userAgent = req.headers['user-agent'];
    const loanId = req.params.id;
    const { disbursementDate } = req.body;

    logger.info(`User ${userId} disbursing loan ${loanId}`);

    // Validate disbursement date is provided
    if (!disbursementDate) {
      return res.status(400).json({
        success: false,
        message: 'Disbursement date is required'
      });
    }

    // Validate date format
    const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
    if (!dateRegex.test(disbursementDate)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid date format. Expected YYYY-MM-DD'
      });
    }

    // Validate it's a valid date
    const parsedDate = new Date(disbursementDate);
    if (isNaN(parsedDate.getTime())) {
      return res.status(400).json({
        success: false,
        message: 'Invalid disbursement date'
      });
    }

    const result = await loanService.disburseLoan(
      loanId,
      disbursementDate,
      userId,
      userAgent
    );

    return res.status(200).json({
      success: true,
      message: 'Loan disbursed successfully',
      data: {
        loan: new LoanResponseDto(result.loan),
        installmentsCount: result.installmentsCount,
        disbursementDate: result.loan.disbursementDate,
        nextPaymentDate: result.loan.nextPaymentDate
      }
    });
  } catch (error) {
    logger.error(`DisburseLoan Error (${req.params.id}): ${error.message}`);

    // Map known errors to appropriate status codes
    let status = 500;
    const msg = error.message;

    if (/not found/i.test(msg)) {
      status = 404;
    } else if (/cannot be disbursed|already been disbursed|already exists/i.test(msg)) {
      status = 400;
    }

    return res.status(status).json({
      success: false,
      message: msg
    });
  }
};

exports.updatePrincipalAmount = async (req, res) => {
  try {
    const userId = getUserId(req);
    const userAgent = req.headers['user-agent'];
    const loanId = req.params.id;
    const { newPrincipalAmount } = req.body;

    if (!isAdmin(req.user.roles)) {
      return res.status(403).json({
        success: false,
        message: 'User not authorized to update loan principal amount'
      });
    }

    logger.info(`User ${userId} updating principal for loan ${loanId}`);

    // Validate new principal amount is provided
    if (!newPrincipalAmount) {
      return res.status(400).json({
        success: false,
        message: 'New Principal Amount is required'
      });
    }

    const principal = parseFloat(newPrincipalAmount);
    const updatedLoan = await loanService.updatePrincipalAmount(loanId, principal, userId, userAgent);

    return res.status(200).json({
      success: true,
      message: 'Loan principal amount updated successfully',
      data: new LoanResponseDto(updatedLoan)
    });
  } catch (error) {
    logger.error(`UpdatePrincipalAmount Error (${req.params.id}): ${error.message}`);

    let status = 500;
    if (/not found/i.test(error.message)) status = 404;
    else if (/cannot update|same as current|below minimum|exceeds maximum/i.test(error.message)) status = 400;
    else if (/must be/i.test(error.message)) status = 400;

    return res.status(status).json({
      success: false,
      message: error.message
    });
  }
};

exports.writeOffLoan = async (req, res) => {
  try {
    const userId = getUserId(req);
    const userAgent = req.headers['user-agent'];
    const loanId = req.params.id;
    const { writeOffAmount, reason } = req.body;

    if (!isAdmin(req.user.roles)) {
      return res.status(403).json({
        success: false,
        message: 'User not authorized to write off loans'
      });
    }

    if (!reason || !String(reason).trim()) {
      return res.status(400).json({
        success: false,
        message: 'A reason is required for a loan write-off'
      });
    }

    logger.info(`User ${userId} writing off loan ${loanId}`);

    const updatedLoan = await loanService.writeOffLoan(loanId, {
      writeOffAmount: writeOffAmount != null ? parseFloat(writeOffAmount) : undefined,
      reason: String(reason).trim(),
      performedBy: userId,
      userAgent,
    });

    return res.status(200).json({
      success: true,
      message: 'Loan written off successfully',
      data: new LoanResponseDto(updatedLoan),
    });
  } catch (error) {
    logger.error(`WriteOffLoan Error (${req.params.id}): ${error.message}`);

    const status = error.statusCode || (/not found/i.test(error.message) ? 404 : /cannot be written off|exceed|must be|reason/i.test(error.message) ? 400 : 500);

    return res.status(status).json({
      success: false,
      message: error.message,
    });
  }
};


/** GET /api/loans/:id/co-signer-consent — latest consent request for a co-signed loan. */
exports.getCoSignerConsent = async (req, res) => {
  try {
    const consent = await coSignerConsentService.getLatestForLoan(req.params.id);
    return res.status(200).json({
      success: true,
      data: consent
        ? {
            id: consent.id,
            status: consent.status,
            coSignerId: consent.coSignerId,
            expiresAt: consent.expiresAt,
            respondedAt: consent.respondedAt,
            declineReason: consent.declineReason,
            requestedBy: consent.requestedBy,
            requestedAt: consent.createdAt ?? consent.created_at,
          }
        : null,
    });
  } catch (error) {
    logger.error(`GetCoSignerConsent Error (${req.params.id}): ${error.message}`);
    return res.status(500).json({ success: false, message: 'Server error fetching co-signer consent' });
  }
};

/** PUT /api/loans/:id/co-signer — add/replace the co-signer before disbursement and request their consent. */
exports.assignCoSigner = async (req, res) => {
  try {
    const { error, value } = Joi.object({
      coSignerId: Joi.number().integer().positive().required()
        .messages({ 'any.required': 'Select a co-signer' }),
    }).validate(req.body);
    if (error) return res.status(400).json({ success: false, message: error.message });

    const { sentTo } = await coSignerConsentService.assignByStaff(
      req.params.id, value.coSignerId, getUserId(req), req.headers['user-agent']
    );
    return res.status(200).json({ success: true, message: 'Co-signer added and consent request sent.', data: { sentTo } });
  } catch (error) {
    logger.error(`AssignCoSigner Error (${req.params.id}): ${error.message}`);
    return res.status(error.statusCode || 500).json({ success: false, message: error.statusCode ? error.message : 'Server error adding co-signer' });
  }
};

/** POST /api/loans/:id/co-signer-consent/resend — issue a fresh consent link to the co-signer. */
exports.resendCoSignerConsent = async (req, res) => {
  try {
    const loan = await Loan.findByPk(req.params.id);
    if (!loan) return res.status(404).json({ success: false, message: 'Loan not found' });
    if (!coSignerConsentService.STAFF_ASSIGNABLE.includes(loan.status) || loan.disbursementDate) {
      return res.status(409).json({ success: false, message: `Consent can only be requested while the loan awaits a decision (status: ${loan.status}).` });
    }
    if (loan.coSignerConsentStatus === 'accepted') {
      return res.status(409).json({ success: false, message: 'The co-signer has already consented.' });
    }
    const { sentTo } = await coSignerConsentService.requestConsent(loan, {
      requestedBy: `user:${getUserId(req)}`,
      userAgent: req.headers['user-agent'],
    });
    return res.status(200).json({ success: true, message: 'Consent request sent to the co-signer.', data: { sentTo } });
  } catch (error) {
    logger.error(`ResendCoSignerConsent Error (${req.params.id}): ${error.message}`);
    return res.status(error.statusCode || 500).json({ success: false, message: error.statusCode ? error.message : 'Server error sending consent request' });
  }
};

/** GET /api/loans/:id/notifications/options — manually sendable notifications and their eligibility. */
exports.getLoanNotificationOptions = async (req, res) => {
  try {
    const options = await manualLoanNotificationService.getManualNotificationOptions(Number(req.params.id));
    return res.status(200).json({ success: true, data: options });
  } catch (error) {
    logger.error(`LoanController.getLoanNotificationOptions Error (${req.params.id}): ${error.message}`);
    return res.status(error.statusCode || 500).json({ success: false, message: error.statusCode ? error.message : 'Server error loading notification options' });
  }
};

/** POST /api/loans/:id/notifications — staff sends a loan notification to the client or co-signer now. */
exports.sendLoanNotification = async (req, res) => {
  try {
    const validation = validateSync(req.body, SendLoanNotificationRequestDto.createSchema);
    if (!validation.valid) {
      return res.status(400).json({ success: false, message: validation.errors.map((e) => e.message).join('; '), errors: validation.errors });
    }
    const result = await manualLoanNotificationService.sendManualNotification(Number(req.params.id), validation.value, {
      actorUserId: getUserId(req),
      userAgent: req.headers['user-agent'],
    });
    return res.status(200).json({ success: true, message: 'Notification queued for delivery.', data: result });
  } catch (error) {
    logger.error(`LoanController.sendLoanNotification Error (${req.params.id}): ${error.message}`);
    return res.status(error.statusCode || 500).json({ success: false, message: error.statusCode ? error.message : 'Server error sending notification' });
  }
};
