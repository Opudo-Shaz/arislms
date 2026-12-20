/**
 * Loans API.
 *
 * Wraps the backend `/loans` endpoints (CRUD + approve/disburse/principal).
 * The HTTP layer unwraps the axios response to the JSON body, so each call
 * here returns the inner `data` payload from `{ success, data }`.
 *
 * Repayment schedules, credit score, and collaterals are embedded in the loan
 * detail response (`repaymentSchedules`, `creditScore`, `collaterals`).
 *
 * @module api/loanApi
 */

import http from './http'
import { EMPTY_PAGINATION } from './pagination'

/** @returns {Promise<{loans:object[],pagination:object}>} Keyset-paginated loans (admin/manager). */
export const listLoans = async (params = {}) => {
  const clean = Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== '' && v !== null && v !== undefined),
  )
  const res = await http.get('/loans', { params: clean })
  return { loans: res?.data ?? [], pagination: res?.pagination ?? EMPTY_PAGINATION }
}

/** @returns {Promise<{loans:object[],pagination:object}>} Paginated loans for the logged-in user. */
export const listMyLoans = async (params = {}) => {
  const clean = Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== '' && v !== null && v !== undefined),
  )
  const res = await http.get('/loans/my', { params: clean })
  return { loans: res?.data ?? [], pagination: res?.pagination ?? EMPTY_PAGINATION }
}

/** @param {number|string} id @returns {Promise<object>} */
export const getLoan = async (id) => {
  const res = await http.get(`/loans/${id}`)
  return res?.data ?? null
}

/** Create a loan application; runs the backend credit-scoring pipeline. */
export const createLoan = async (payload) => {
  const res = await http.post('/loans', payload)
  return res?.data
}

/** @param {number|string} id @param {object} payload @returns {Promise<object>} */
export const updateLoan = async (id, payload) => {
  const res = await http.put(`/loans/${id}`, payload)
  return res?.data
}

/** @param {number|string} id @param {{ reason: string, notes?: string }} payload @returns {Promise<object>} */
export const deleteLoan = async (id, payload) => {
  // DELETE bodies are often stripped by clients/proxies; send as query params instead
  const params = payload ? { ...payload } : undefined
  const res = await http.delete(`/loans/${id}`, { params })
  return res?.data
}

/** Approve a loan. @param {number|string} id @param {string} approvalDate YYYY-MM-DD */
export const approveLoan = async (id, approvalDate) => {
  const res = await http.post(`/loans/${id}/approve`, { approvalDate })
  return res?.data
}

/** Disburse an approved loan; generates the repayment schedule. */
export const disburseLoan = async (id, disbursementDate) => {
  const res = await http.post(`/loans/${id}/disburse`, { disbursementDate })
  return res?.data
}

/** Update the principal amount of a loan (admin only). */
export const updatePrincipal = async (id, newPrincipalAmount) => {
  const res = await http.put(`/loans/${id}/update_principal`, { newPrincipalAmount })
  return res?.data
}

/** Reject a loan application with a required note (admin only). */
export const rejectLoan = async (id, rejectionNote) => {
  const res = await http.post(`/loans/${id}/reject`, { rejectionNote })
  return res?.data
}

/**
 * Write off a loan (full or partial). Omit writeOffAmount for a full write-off.
 * @param {number|string} id
 * @param {{ reason: string, writeOffAmount?: number }} payload
 */
export const writeOffLoan = async (id, payload) => {
  const res = await http.post(`/loans/${id}/write-off`, payload)
  return res?.data
}

/** Latest co-signer consent request for a loan (or null). */
export const getCoSignerConsent = async (id) => (await http.get(`/loans/${id}/co-signer-consent`))?.data ?? null

/** Send the co-signer a fresh consent link. Resolves to `{ sentTo }`. */
export const resendCoSignerConsent = async (id) => (await http.post(`/loans/${id}/co-signer-consent/resend`))?.data

/** Add/replace the co-signer and send them a consent request. Resolves to `{ sentTo }`. */
export const assignCoSigner = async (id, coSignerId) => (await http.put(`/loans/${id}/co-signer`, { coSignerId }))?.data

/** Manually sendable notifications for a loan with eligibility, channels and a masked recipient. */
export const getLoanNotificationOptions = async (id) =>
  (await http.get(`/loans/${id}/notifications/options`))?.data ?? []

/** Send a loan notification now. Resolves to `{ eventKey, audience, queued: [{ channel, toAddress }] }`. */
export const sendLoanNotification = async (id, { eventKey, channels }) =>
  (await http.post(`/loans/${id}/notifications`, { eventKey, channels }))?.data

export default {
  assignCoSigner,
  getLoanNotificationOptions,
  sendLoanNotification,
  getCoSignerConsent,
  resendCoSignerConsent,
  listLoans,
  listMyLoans,
  getLoan,
  createLoan,
  updateLoan,
  deleteLoan,
  approveLoan,
  disburseLoan,
  updatePrincipal,
  rejectLoan,
  writeOffLoan,
}
