/**
 * Mount only while open (the parent renders it conditionally) so each opening starts fresh.
 *
 * SendLoanNotificationModal — lets staff send a loan notification (repayment reminder, overdue,
 * default warning, co-signer overdue notice, ...) right away from the loan detail page.
 * Options, eligibility and channels come from the API, so only notifications that fit the loan's
 * current state can be sent.
 */
import React, { useState } from 'react'
import PropTypes from 'prop-types'
import {
  CAlert,
  CBadge,
  CButton,
  CForm,
  CFormLabel,
  CFormSelect,
  CModal,
  CModalBody,
  CModalFooter,
  CModalHeader,
  CModalTitle,
  CSpinner,
} from '@coreui/react'
import { useLoanNotificationOptions, useSendLoanNotification } from '../../hooks/useLoans'
import toast from '../../utils/toast'

const CHANNEL_LABELS = { sms: 'SMS', whatsapp: 'WhatsApp', email: 'Email' }
const CHANNEL_ORDER = ['sms', 'whatsapp', 'email']
const AUDIENCE_LABELS = { client: 'Client', co_signer: 'Co-signer' }

/** Round, channel-coloured checkbox pill whose tick draws in when checked (styles: .channel-check in style.scss). */
const ChannelToggle = ({ channel, checked, disabled, onToggle }) => (
  <label
    className={`channel-check${checked ? ' is-checked' : ''}${disabled ? ' is-disabled' : ''}`}
    style={{ '--ch-color': `var(--tpl-ch-${channel})` }}
  >
    <input
      type="checkbox"
      className="channel-check__input"
      id={`loan-notification-channel-${channel}`}
      checked={checked}
      disabled={disabled}
      onChange={onToggle}
    />
    <span className="channel-check__box" aria-hidden="true">
      <svg viewBox="0 0 16 16">
        <polyline points="3.5 8.5 6.5 11.5 12.5 5.5" />
      </svg>
    </span>
    <span>{CHANNEL_LABELS[channel] || channel}</span>
  </label>
)

ChannelToggle.propTypes = {
  channel: PropTypes.string.isRequired,
  checked: PropTypes.bool.isRequired,
  disabled: PropTypes.bool,
  onToggle: PropTypes.func.isRequired,
}

const SendLoanNotificationModal = ({ loanId, visible, onClose }) => {
  const { data: options = [], isLoading, error: loadError } = useLoanNotificationOptions(loanId, visible)
  const sendMutation = useSendLoanNotification(loanId)

  // null = nothing picked yet → default to the first eligible notification.
  const [pickedEventKey, setPickedEventKey] = useState(null)
  // Per-notification channel choices; unset → every available channel is pre-ticked.
  const [channelsByEvent, setChannelsByEvent] = useState({})
  const [error, setError] = useState(null)

  const anyEligible = options.some((o) => o.eligible)
  const eventKey = pickedEventKey ?? options.find((o) => o.eligible)?.eventKey ?? ''
  const selected = options.find((o) => o.eventKey === eventKey) || null
  const channels = selected?.eligible ? (channelsByEvent[eventKey] ?? selected.channels) : []

  const toggleChannel = (channel) =>
    setChannelsByEvent((prev) => ({
      ...prev,
      [eventKey]: channels.includes(channel) ? channels.filter((c) => c !== channel) : [...channels, channel],
    }))

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!selected?.eligible) return setError('Select a notification that can be sent for this loan.')
    if (!channels.length) return setError('Select at least one channel.')
    setError(null)
    try {
      const res = await sendMutation.mutateAsync({ eventKey, channels })
      const sentOn = (res?.queued || []).map((q) => `${CHANNEL_LABELS[q.channel] || q.channel} (${q.toAddress})`)
      toast.success(`${selected.label} queued${sentOn.length ? `: ${sentOn.join(', ')}` : ''}`)
      onClose()
    } catch (err) {
      setError(err?.message || 'Could not send the notification.')
    }
  }

  const recipient = selected?.recipient

  return (
    <CModal visible={visible} onClose={onClose} alignment="center">
      <CForm onSubmit={handleSubmit}>
        <CModalHeader>
          <CModalTitle>Send Notification</CModalTitle>
        </CModalHeader>
        <CModalBody>
          {isLoading && (
            <div className="text-center py-3">
              <CSpinner color="primary" />
            </div>
          )}
          {loadError && <CAlert color="danger">{loadError.message || 'Could not load notification options.'}</CAlert>}

          {!isLoading && !loadError && (
            <>
              {!anyEligible && (
                <CAlert color="info">
                  No notification fits this loan&apos;s current state. Reminders depend on upcoming or overdue
                  installments; the co-signer notice needs an installment unpaid past its due date.
                </CAlert>
              )}

              <CFormLabel htmlFor="loan-notification-event">Notification</CFormLabel>
              <CFormSelect
                id="loan-notification-event"
                value={eventKey}
                onChange={(e) => {
                  setPickedEventKey(e.target.value)
                  setError(null)
                }}
                disabled={sendMutation.isPending}
              >
                <option value="">Select a notification…</option>
                {options.map((o) => (
                  <option key={o.eventKey} value={o.eventKey} disabled={!o.eligible}>
                    {o.label} — to {AUDIENCE_LABELS[o.audience] || o.audience}
                    {!o.eligible ? ' (not available)' : ''}
                  </option>
                ))}
              </CFormSelect>

              {selected && !selected.eligible && selected.reason && (
                <div className="form-text text-warning">{selected.reason}</div>
              )}

              {selected && (
                <div className="mt-3 p-2 border rounded small">
                  <div className="mb-1">
                    <CBadge color={selected.audience === 'co_signer' ? 'warning' : 'info'} className="me-2">
                      {AUDIENCE_LABELS[selected.audience] || selected.audience}
                    </CBadge>
                    <strong>{recipient?.name || '—'}</strong>
                  </div>
                  <div className="text-body-secondary">
                    {[recipient?.phone, recipient?.email].filter(Boolean).join(' · ') || 'No contact details'}
                  </div>
                </div>
              )}

              {selected?.eligible && (
                <div className="mt-3">
                  <CFormLabel className="d-block">Channels</CFormLabel>
                  {CHANNEL_ORDER.map((channel) => (
                    <ChannelToggle
                      key={channel}
                      channel={channel}
                      checked={channels.includes(channel)}
                      disabled={!selected.channels.includes(channel) || sendMutation.isPending}
                      onToggle={() => toggleChannel(channel)}
                    />
                  ))}
                  <div className="form-text">
                    Sent immediately. Each notification can go out once per loan per channel per day.
                  </div>
                </div>
              )}

              {error && <CAlert color="danger" className="mt-3 mb-0">{error}</CAlert>}
            </>
          )}
        </CModalBody>
        <CModalFooter>
          <CButton type="button" color="secondary" variant="outline" onClick={onClose} disabled={sendMutation.isPending}>
            Cancel
          </CButton>
          <CButton
            type="submit"
            color="primary"
            disabled={sendMutation.isPending || !selected?.eligible || !channels.length}
          >
            {sendMutation.isPending && <CSpinner size="sm" className="me-2" />}
            Send
          </CButton>
        </CModalFooter>
      </CForm>
    </CModal>
  )
}

SendLoanNotificationModal.propTypes = {
  loanId: PropTypes.oneOfType([PropTypes.string, PropTypes.number]).isRequired,
  visible: PropTypes.bool.isRequired,
  onClose: PropTypes.func.isRequired,
}

export default SendLoanNotificationModal
