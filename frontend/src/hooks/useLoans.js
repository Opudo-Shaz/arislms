/**
 * TanStack Query hooks for the Loans module.
 *
 * Centralizes query keys, list/detail queries, and mutations (CRUD, approve,
 * disburse, principal update) with cache invalidation so screens stay in sync.
 *
 * @module hooks/useLoans
 */

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import loanApi from '../api/loanApi'
import { ledgerKeys } from './useLedger'
import { notificationOutboxKeys } from './useNotificationOutbox'

export const loanKeys = {
  all: ['loans'],
  lists: (params) => [...loanKeys.all, 'list', params],
  detail: (id) => [...loanKeys.all, 'detail', String(id)],
}

/** List all loans. Returns {loans, pagination}. */
export const useLoans = (params = {}) =>
  useQuery({
    queryKey: loanKeys.lists(params),
    queryFn: () => loanApi.listLoans(params),
    placeholderData: keepPreviousData,
  })

/** Fetch a single loan by id (includes schedule, credit score, collaterals). */
export const useLoan = (id) =>
  useQuery({
    queryKey: loanKeys.detail(id),
    queryFn: () => loanApi.getLoan(id),
    enabled: Boolean(id),
  })

/** Create a loan application (runs credit scoring). */
export const useCreateLoan = () => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (payload) => loanApi.createLoan(payload),
    onSuccess: () => qc.invalidateQueries({ queryKey: loanKeys.all }),
  })
}

/** Update a loan. */
export const useUpdateLoan = () => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, payload }) => loanApi.updateLoan(id, payload),
    onSuccess: (_data, { id }) => {
      qc.invalidateQueries({ queryKey: loanKeys.lists() })
      qc.invalidateQueries({ queryKey: loanKeys.detail(id) })
    },
  })
}

/** Delete a loan. */
export const useDeleteLoan = () => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, payload }) => loanApi.deleteLoan(id, payload),
    onSuccess: () => qc.invalidateQueries({ queryKey: loanKeys.all }),
  })
}

/** Write off a loan (admin only). */
export const useWriteOffLoan = () => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, payload }) => loanApi.writeOffLoan(id, payload),
    onSuccess: (_data, { id }) => {
      qc.invalidateQueries({ queryKey: loanKeys.lists() })
      qc.invalidateQueries({ queryKey: loanKeys.detail(id) })
    },
  })
}

/**
 * Lifecycle actions: approve, disburse, principal update, reject.
 * `action` is one of `approve`, `disburse`, `principal`, `reject`.
 */
export const useLoanAction = () => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, action, value }) => {
      switch (action) {
        case 'approve':
          return loanApi.approveLoan(id, value)
        case 'disburse':
          return loanApi.disburseLoan(id, value)
        case 'principal':
          return loanApi.updatePrincipal(id, value)
        case 'reject':
          return loanApi.rejectLoan(id, value)
        default:
          throw new Error(`Unknown loan action: ${action}`)
      }
    },
    onSuccess: (_data, { id }) => {
      qc.invalidateQueries({ queryKey: loanKeys.lists() })
      qc.invalidateQueries({ queryKey: loanKeys.detail(id) })
      // Approving commits funds and disbursing moves cash — refresh the ledger views
      qc.invalidateQueries({ queryKey: ledgerKeys.all })
    },
  })
}

/** Latest co-signer consent request for a loan. */
export const useCoSignerConsent = (id, enabled = true) =>
  useQuery({
    queryKey: [...loanKeys.detail(id), 'coSignerConsent'],
    queryFn: () => loanApi.getCoSignerConsent(id),
    enabled: Boolean(id) && enabled,
  })

/** Re-send the co-signer consent link. */
export const useResendCoSignerConsent = (id) => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => loanApi.resendCoSignerConsent(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: loanKeys.detail(id) }),
  })
}

/** Add or replace the co-signer on a not-yet-disbursed loan. */
export const useAssignCoSigner = (id) => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (coSignerId) => loanApi.assignCoSigner(id, coSignerId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: loanKeys.lists() })
      qc.invalidateQueries({ queryKey: loanKeys.detail(id) })
    },
  })
}

/** Manually sendable notifications for a loan (only fetched while `enabled`, e.g. the modal is open). */
export const useLoanNotificationOptions = (id, enabled = true) =>
  useQuery({
    queryKey: [...loanKeys.detail(id), 'notificationOptions'],
    queryFn: () => loanApi.getLoanNotificationOptions(id),
    enabled: Boolean(id) && enabled,
    staleTime: 0,
  })

/** Send a loan notification (repayment reminder, overdue, co-signer notice, ...) now. */
export const useSendLoanNotification = (id) => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (payload) => loanApi.sendLoanNotification(id, payload),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [...loanKeys.detail(id), 'notificationOptions'] })
      qc.invalidateQueries({ queryKey: notificationOutboxKeys.lists() })
    },
  })
}
