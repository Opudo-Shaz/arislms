const express = require('express');
const {
  getAllLoans,
  getLoanById,
  createLoan,
  createLoanWithoutCreditScoring,
  updateLoan,
  deleteLoan,
  getMyLoans,
  approveLoan,
  rejectLoan,
  disburseLoan,
  updatePrincipalAmount,
  writeOffLoan
} = require('../controllers/loanController');
const loanController = require('../controllers/loanController');

const { authenticate, requirePermission } = require('../middleware/authMiddleware');
const { validateIdParam } = require('../middleware/validateIdParam');

const router = express.Router();

/**
 * @openapi
 * /api/loans:
 *   get:
 *     summary: Get all loans (admin only)
 *     tags:
 *       - Loans
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: List of all loans
 *         content:
 *           application/json:
 *             example:
 *               - id: 1
 *                 clientId: 5
 *                 amount: 10000
 *                 status: active
 *                 interestRate: 10
 *               - id: 2
 *                 clientId: 8
 *                 amount: 5000
 *                 status: closed
 */
router.get('/', authenticate, getAllLoans);

/**
 * @openapi
 * /api/loans/my:
 *   get:
 *     summary: Get my loans (authenticated user)
 *     tags:
 *       - Loans
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Loans belonging to logged-in user
 *         content:
 *           application/json:
 *             example:
 *               - id: 10
 *                 amount: 7000
 *                 status: active
 *                 balance: 4200
 */
router.get('/my', authenticate, getMyLoans);

/**
 * @openapi
 * /api/loans/{id}:
 *   get:
 *     summary: Get loan by ID (user can only access own loan unless admin)
 *     tags:
 *       - Loans
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *         example: 10
 *     responses:
 *       200:
 *         description: Loan details
 *         content:
 *           application/json:
 *             example:
 *               id: 10
 *               amount: 7000
 *               interestRate: 8
 *               status: active
 *               balance: 4200
 */
router.get('/:id', authenticate, validateIdParam(), getLoanById);

/**
 * @openapi
 * /api/loans:
 *   post:
 *     summary: Create a new loan with credit scoring
 *     description: |
 *       Creates a new loan application and automatically runs it through the credit scoring
 *       and risk policy engines before setting the initial status.
 *
 *       **Credit Scoring Flow:**
 *       - Client data and existing loan history are evaluated by the scoring engine.
 *       - A risk score, risk grade (A–E), and DTI (debt-to-income ratio) are calculated.
 *       - The risk policy engine then makes a decision: `APPROVED`, `MANUAL_REVIEW`, or `REJECTED`.
 *
 *       **Resulting Loan Status:**
 *       - `APPROVED` decision → loan is set to `under_review` (awaiting admin approval)
 *       - `MANUAL_REVIEW` or `REJECTED` decision → loan is set to `pending` (requires manual review)
 *
 *       Interest rates, fees, and currency are derived from the selected loan product; the
 *       repayment period (termMonths) is chosen by the applicant within the product's range.
 *       The client must have a verified KYC status to be eligible.
 *     tags:
 *       - Loans
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - clientId
 *               - loanProductId
 *               - principalAmount
 *               - termMonths
 *               - startDate
 *             properties:
 *               clientId:
 *                 type: integer
 *                 description: ID of the client applying for the loan
 *                 example: 1
 *               loanProductId:
 *                 type: integer
 *                 description: ID of the loan product to apply (determines interest rate, allowed term range, fees)
 *                 example: 1
 *               principalAmount:
 *                 type: number
 *                 description: Requested loan amount
 *                 example: 20000
 *               feeTreatment:
 *                 type: string
 *                 enum: [deducted, added_to_principal]
 *                 default: deducted
 *                 description: "deducted: product fees are netted off the disbursement. added_to_principal: fees are added to the principal so the client receives the full requested amount."
 *               startDate:
 *                 type: string
 *                 format: date
 *                 description: Desired loan start date (YYYY-MM-DD)
 *                 example: "2026-04-04"
 *               termMonths:
 *                 type: integer
 *                 description: Repayment period in months chosen by the applicant; must be within the loan product's min/max repayment period. Drives the repayment schedule.
 *                 example: 12
 *               collateral:
 *                 type: object
 *                 description: Collateral provided to secure the loan
 *                 properties:
 *                   type:
 *                     type: string
 *                     example: "Logbook"
 *                   details:
 *                     type: string
 *                     example: "Toyota Vitz 2018, KBZ 123A"
 *               coSignerId:
 *                 type: integer
 *                 nullable: true
 *                 description: User ID of the co-signer (optional)
 *                 example: null
 *               notes:
 *                 type: string
 *                 nullable: true
 *                 description: Any additional notes for the loan application
 *                 example: "First loan application for client."
 *           example:
 *             clientId: 1
 *             loanProductId: 1
 *             principalAmount: 20000
 *             startDate: "2026-04-04"
 *             termMonths: 12
 *             collateral:
 *               type: "Logbook"
 *               details: "Toyota Vitz 2018, KBZ 123A"
 *             coSignerId: null
 *             notes: "First loan application for client."
 *     responses:
 *       201:
 *         description: Loan created and scored successfully
 *         content:
 *           application/json:
 *             example:
 *               success: true
 *               message: Loan created successfully with credit scoring
 *               data:
 *                 id: 25
 *                 clientId: 1
 *                 loanProductId: 1
 *                 referenceCode: "LN-A1B2C3D4"
 *                 principalAmount: 20000
 *                 interestRate: 15.5
 *                 interestType: "reducing"
 *                 termMonths: 12
 *                 installmentAmount: "1823.45"
 *                 status: "under_review"
 *                 currency: "KES"
 *                 startDate: "2026-04-04"
 *                 endDate: "2027-04-04"
 *                 creditScore:
 *                   riskScore: 4
 *                   riskGrade: "B"
 *                   riskDti: 0.28
 *       400:
 *         description: Validation error — missing or invalid fields
 *         content:
 *           application/json:
 *             example:
 *               success: false
 *               message: Validation error
 *               errors:
 *                 - "clientId is required"
 *                 - "principalAmount must be greater than zero"
 *       401:
 *         description: Unauthorized — missing or invalid token
 *       403:
 *         description: Forbidden — insufficient role permissions
 *       422:
 *         description: Loan rejected by risk policy
 *         content:
 *           application/json:
 *             example:
 *               success: false
 *               message: "Loan application rejected by risk policy. Risk Grade: E, Score: 1/5"
 *       500:
 *         description: Server error
 */
router.post('/', authenticate, requirePermission('loans:create'), createLoan);

/**
 * @openapi
 * /api/loans/without-scoring:
 *   post:
 *     summary: Create a new loan without credit scoring (manual/override)
 *     tags:
 *       - Loans
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           example:
 *             clientId: 1
 *             loanProductId: 1
 *             principalAmount: 20000
 *             termMonths: 12
 *             startDate: "2026-04-04"
 *             collateral: { type: "Logbook", details: "Toyota Vitz 2018" }
 *     responses:
 *       201:
 *         description: Loan created successfully without credit scoring
 *         content:
 *           application/json:
 *             example:
 *               success: true
 *               message: Loan created successfully
 *               data:
 *                 id: 25
 *                 clientId: 1
 *                 status: pending
 *       400:
 *         description: Validation error
 *       500:
 *         description: Server error
 */
router.post('/without-scoring', authenticate, requirePermission('loans:create'), createLoanWithoutCreditScoring);

/**
 * @openapi
 * /api/loans/{id}:
 *   put:
 *     summary: Update loan (admin only)
 *     tags:
 *       - Loans
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *         example: 25
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           example:
 *             status: approved
 *             interestRate: 10
 *     responses:
 *       200:
 *         description: Loan updated successfully
 */
router.put('/:id', authenticate, requirePermission('loans:update'), validateIdParam(), updateLoan);

/**
 * @openapi
 * /api/loans/{id}/co-signer-consent:
 *   get:
 *     summary: Latest co-signer consent request for a loan
 *     tags:
 *       - Loans
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Consent request (or null if none)
 */
router.get('/:id/co-signer-consent', authenticate, requirePermission('loans:read'), validateIdParam(), loanController.getCoSignerConsent);

/**
 * @openapi
 * /api/loans/{id}/co-signer:
 *   put:
 *     summary: Add or replace the co-signer on a loan that hasn't been disbursed, and send them a consent request
 *     tags:
 *       - Loans
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           example:
 *             coSignerId: 42
 *     responses:
 *       200:
 *         description: Co-signer set and consent request sent
 *       409:
 *         description: Loan already disbursed/closed, or client is already the co-signer
 *       422:
 *         description: Co-signer not eligible
 */
router.put('/:id/co-signer', authenticate, requirePermission('loans:update'), validateIdParam(), loanController.assignCoSigner);

/**
 * @openapi
 * /api/loans/{id}/co-signer-consent/resend:
 *   post:
 *     summary: Send the co-signer a fresh consent link (supersedes the previous one)
 *     tags:
 *       - Loans
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Consent request sent
 *       409:
 *         description: Loan not awaiting a decision, or consent already given
 */
router.post('/:id/co-signer-consent/resend', authenticate, requirePermission('loans:update'), validateIdParam(), loanController.resendCoSignerConsent);

/**
 * @openapi
 * /api/loans/{id}/notifications/options:
 *   get:
 *     summary: Loan notifications staff can send manually, with eligibility, channels and a masked recipient preview
 *     tags:
 *       - Loans
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: Options list
 *         content:
 *           application/json:
 *             example:
 *               success: true
 *               data:
 *                 - eventKey: co_signer_overdue_notice
 *                   label: Co-signer overdue notice
 *                   audience: co_signer
 *                   eligible: true
 *                   reason: null
 *                   channels: [sms, email]
 *                   recipient: { name: Jane W., phone: "07** *** 678", email: "j***@mail.com" }
 *       404:
 *         description: Loan not found
 */
router.get('/:id/notifications/options', authenticate, requirePermission('loans:send_notification'), validateIdParam(), loanController.getLoanNotificationOptions);

/**
 * @openapi
 * /api/loans/{id}/notifications:
 *   post:
 *     summary: Send a loan notification (repayment reminder, overdue, default, co-signer notice) now
 *     description: |
 *       Queues the notification immediately (not deferred to business hours). The event must fit the
 *       loan's current repayment state; the co-signer overdue notice requires an installment unpaid past
 *       its due date. Each event can be sent once per loan per channel per day.
 *     tags:
 *       - Loans
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           example:
 *             eventKey: repayment_overdue
 *             channels: [sms, email]
 *     responses:
 *       200:
 *         description: Notification queued
 *       400:
 *         description: Validation error
 *       404:
 *         description: Loan not found
 *       409:
 *         description: Not eligible for this loan's state, or already sent today
 *       422:
 *         description: No selected channel can reach the recipient, or the template is inactive
 */
router.post('/:id/notifications', authenticate, requirePermission('loans:send_notification'), validateIdParam(), loanController.sendLoanNotification);

/**
 * @openapi
 * /api/loans/{id}:
 *   delete:
 *     summary: Delete loan (admin only)
 *     tags:
 *       - Loans
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *         example: 25
 *     responses:
 *       200:
 *         description: Loan deleted successfully
 */
router.delete('/:id', authenticate, requirePermission('loans:delete'), validateIdParam(), deleteLoan);

/**
 * @openapi
 * /api/loans/{id}/disburse:
 *   post:
 *     summary: Disburse an approved loan and generate repayment schedule (admin only)
 *     tags:
 *       - Loans
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *         example: 25
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - disbursementDate
 *             properties:
 *               disbursementDate:
 *                 type: string
 *                 format: date
 *                 description: Date when loan is disbursed (YYYY-MM-DD)
 *                 example: "2026-03-01"
 *     responses:
 *       200:
 *         description: Loan disbursed successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 message:
 *                   type: string
 *                 data:
 *                   type: object
 *                   properties:
 *                     loan:
 *                       type: object
 *                     installmentsCount:
 *                       type: integer
 *                     disbursementDate:
 *                       type: string
 *                       format: date
 *                     nextPaymentDate:
 *                       type: string
 *                       format: date
 *       400:
 *         description: Invalid request or loan cannot be disbursed
 *       404:
 *         description: Loan not found
 */
router.post('/:id/disburse', authenticate, requirePermission('loans:disburse'), disburseLoan);

/**
 * @openapi
 * /api/loans/{id}/approve:
 *   post:
 *     summary: Approve a pending loan (admin only)
 *     tags:
 *       - Loans
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *         example: 25
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - approvalDate
 *             properties:
 *               approvalDate:
 *                 type: string
 *                 format: date
 *                 description: Date when loan is approved (YYYY-MM-DD)
 *                 example: "2026-02-22"
 *     responses:
 *       200:
 *         description: Loan approved successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 message:
 *                   type: string
 *                 data:
 *                   type: object
 *       400:
 *         description: Invalid request or loan cannot be approved
 *       404:
 *         description: Loan not found
 */
router.post('/:id/approve', authenticate, requirePermission('loans:approve'), approveLoan);
router.post('/:id/reject', authenticate, requirePermission('loans:reject'), rejectLoan);

/**
 * @openapi
 * /api/loans/{id}/update_principal:
 *   put:
 *     summary: Update principal amount before approval (admin only)
 * /api/loans/{id}/missed-payments:
 *   get:
 *     summary: Get missed payments for a loan
 *     tags:
 *       - Loans
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *         example: 25
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - newPrincipalAmount
 *             properties:
 *               newPrincipalAmount:
 *                 type: number
 *                 description: New principal amount (must be positive and different from current)
 *                 example: 12000
 *     responses:
 *       200:
 *         description: Principal amount updated successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 message:
 *                   type: string
 *                 data:
 *                   type: object
 *       400:
 *         description: Invalid request or loan cannot be updated
 *       403:
 *         description: User not authorized
 *       404:
 *         description: Loan not found
 */
router.put('/:id/update_principal', authenticate, requirePermission('loans:update'), validateIdParam(), updatePrincipalAmount);

/**
 * @openapi
 * /api/loans/{id}/write-off:
 *   post:
 *     summary: Write off a loan (full or partial) — admin only
 *     description: |
 *       Formally writes off all or part of a loan's outstanding balance.
 *       The provision for bad debts (account 1300) is automatically topped up if it falls
 *       short of the write-off amount before the write-off entry is posted.
 *
 *       **Journal entries posted:**
 *       - (If gap exists) DR 5002 Bad Debt Expense / CR 1300 Provision for Bad Debts
 *       - DR 1300 Provision for Bad Debts / CR 1100 Loans Receivable
 *
 *       Omit `writeOffAmount` to write off the full outstanding balance.
 *     tags:
 *       - Loans
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *         example: 10
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - reason
 *             properties:
 *               writeOffAmount:
 *                 type: number
 *                 description: Amount to write off. Omit for full write-off.
 *                 example: 15000
 *               reason:
 *                 type: string
 *                 description: Mandatory reason / notes for the write-off
 *                 example: "Borrower untraceable after 6 months of non-payment"
 *     responses:
 *       200:
 *         description: Loan written off successfully
 *         content:
 *           application/json:
 *             example:
 *               success: true
 *               message: Loan written off successfully
 *               data:
 *                 id: 10
 *                 status: written_off
 *                 outstandingBalance: 0
 *                 writtenOffAmount: 15000
 *                 writtenOffDate: "2026-07-07"
 *       400:
 *         description: Invalid request or loan cannot be written off
 *       403:
 *         description: Forbidden — admin only
 *       404:
 *         description: Loan not found
 */
router.post('/:id/write-off', authenticate, requirePermission('loans:write_off'), writeOffLoan);


module.exports = router;
