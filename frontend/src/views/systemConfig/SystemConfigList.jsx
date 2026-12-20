/**
 * SystemConfigList
 *
 * Admin-only view for managing runtime system configurations.
 * Features:
 * - Category filter
 * - Inline status toggle (PATCH /:id/status — no modal needed)
 * - Create / edit via modal
 * - Delete via ConfirmModal
 * - Read-only (infra) rows shown with a lock badge; cannot be edited or deleted
 *
 * @module views/systemConfig/SystemConfigList
 */

import React, { useRef, useState } from 'react'

import {
  CBadge,
  CButton,
  CCard,
  CCardBody,
  CCardHeader,
  CCol,
  CForm,
  CFormInput,
  CFormLabel,
  CFormSwitch,
  CFormTextarea,
  CInputGroup,
  CInputGroupText,
  CModal,
  CModalBody,
  CModalFooter,
  CModalHeader,
  CModalTitle,
  CRow,
  CSpinner,
  CAlert,
} from '@coreui/react'
import FormSelect from '../../components/FormSelect'
import CIcon from '@coreui/icons-react'
import { cilLockLocked, cilPencil, cilPlus, cilReload, cilTrash } from '@coreui/icons'
import { Eye, EyeOff } from 'lucide-react'
import Select from 'react-select'
import { themedSelectStyles } from '../../utils/selectStyles'

import DataTable from '../../components/DataTable'
import CursorPager from '../../components/CursorPager'
import ConfirmModal from '../../components/ConfirmModal'
import { useAuth } from '../../context/AuthContext'
import { getBadgeForValue } from '../../utils/badgePalette'
import {
  useSystemConfigs,
  useCreateSystemConfig,
  useUpdateSystemConfig,
  useToggleSystemConfigStatus,
  useDeleteSystemConfig,
  useRevealSystemConfig,
} from '../../hooks/useSystemConfigs'
import { useCodes, useCodeValues } from '../../hooks/useCodes'
import { useCursorPagination } from '../../hooks/useCursorPagination'


/** Values longer than this are clamped to two lines in the table, with a Show more toggle. */
const LONG_VALUE_CHARS = 80
const CLAMPED_VALUE_STYLE = {
  display: '-webkit-box',
  WebkitLineClamp: 2,
  WebkitBoxOrient: 'vertical',
  overflow: 'hidden',
}
const PAGE_SIZE = 10

const emptyForm = {
  key: '',
  label: '',
  value: '',
  category: 'general',
  description: '',
  isActive: true,
  isBoolean: false,
  isSecret: false,
  isDropdown: false,
  codeId: null,
}

const toForm = (c) => ({
  key: c.key || '',
  label: c.label || '',
  // Leave value blank for secrets so the form starts empty — saving blank keeps the current value
  value: c.isSecret ? '' : (c.value || ''),
  category: c.category || 'general',
  description: c.description || '',
  isActive: c.isActive !== false,
  isBoolean: c.isBoolean === true,
  isSecret: c.isSecret === true,
  isDropdown: c.isDropdown === true,
  codeId: c.codeId || null,
})

// ── Inline create/edit modal ──────────────────────────────────────────────────

const ConfigForm = ({ visible, config, categories, onClose }) => {
  const isEdit = Boolean(config)
  const { hasPermission } = useAuth()
  const canReveal = hasPermission('system_config:reveal_secret')
  const createMutation = useCreateSystemConfig()
  const updateMutation = useUpdateSystemConfig()
  const revealMutation = useRevealSystemConfig()
  const saving = createMutation.isPending || updateMutation.isPending

  const [form, setForm] = useState(emptyForm)
  const [error, setError] = useState(null)
  const [showSecretValue, setShowSecretValue] = useState(false)
  const [secretFetched, setSecretFetched] = useState(false)

  const { data: codes } = useCodes()
  const codeOptions = (codes || []).map((c) => ({ value: c.id, label: `${c.name} (${c.key})` }))
  const selectedCodeOption = codeOptions.find((o) => o.value === form.codeId) || null
  const { data: codeValues } = useCodeValues(form.codeId, { activeOnly: true })

  React.useEffect(() => {
    if (visible) {
      setForm(config ? toForm(config) : emptyForm)
      setError(null)
      setShowSecretValue(false)
      setSecretFetched(false)
    }
  }, [visible, config])

  const handleCodeChange = (opt) => {
    setForm((f) => ({ ...f, codeId: opt ? opt.value : null, value: '' }))
  }

  const handleSecretEye = async () => {
    if (!secretFetched && isEdit && config?.id) {
      try {
        const plain = await revealMutation.mutateAsync(config.id)
        setForm((f) => ({ ...f, value: plain }))
        setSecretFetched(true)
        setShowSecretValue(true)
      } catch (err) {
        setError(err?.data?.message || err.message || 'Failed to reveal secret')
      }
    } else {
      setShowSecretValue((v) => !v)
    }
  }

  const set = (field) => (e) => {
    const val = e.target.type === 'checkbox' ? e.target.checked : e.target.value
    setForm((f) => ({ ...f, [field]: val }))
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError(null)
    try {
      if (isEdit) {
        const { key: _k, ...updatePayload } = form
        // Don't overwrite a secret value when the field was left blank
        if (form.isSecret && !updatePayload.value) delete updatePayload.value
        await updateMutation.mutateAsync({ id: config.id, payload: updatePayload })
      } else {
        await createMutation.mutateAsync(form)
      }
      onClose()
    } catch (err) {
      const msgs = err?.data?.errors?.map((e) => e.message).join(', ')
      setError(msgs || err?.data?.message || err.message || 'Save failed')
    }
  }

  return (
    <CModal visible={visible} onClose={onClose} size="lg" backdrop="static">
      <CModalHeader>
        <CModalTitle>{isEdit ? 'Edit Configuration' : 'New Configuration'}</CModalTitle>
      </CModalHeader>
      <CForm onSubmit={handleSubmit}>
        <CModalBody>
          {error && <CAlert color="danger">{error}</CAlert>}
          <CRow className="g-3">
            <CCol md={6}>
              <CFormLabel>Key <span className="text-danger">*</span></CFormLabel>
              <CFormInput
                value={form.key}
                onChange={set('key')}
                placeholder="storage.provider"
                disabled={isEdit}
                required
              />
              {!isEdit && (
                <div className="form-text">Lowercase letters, digits, dots, underscores</div>
              )}
            </CCol>
            <CCol md={6}>
              <CFormLabel>Label <span className="text-danger">*</span></CFormLabel>
              <CFormInput
                value={form.label}
                onChange={set('label')}
                placeholder="Storage Provider"
                required
              />
            </CCol>
            <CCol xs={12}>
              <CFormSwitch
                label="Boolean / feature-flag config (uses Status toggle as the value)"
                checked={form.isBoolean}
                onChange={set('isBoolean')}
                disabled={form.isDropdown}
              />
            </CCol>
            <CCol xs={12}>
              <CFormSwitch
                label="Dropdown config (value must be one of a Code's values)"
                checked={form.isDropdown}
                onChange={(e) => {
                  const checked = e.target.checked
                  setForm((f) => ({ ...f, isDropdown: checked, ...(checked ? {} : { codeId: null }) }))
                }}
                disabled={form.isBoolean}
              />
            </CCol>
            {form.isDropdown && (
              <>
                <CCol md={6}>
                  <CFormLabel>Source Code <span className="text-danger">*</span></CFormLabel>
                  <Select
                    inputId="systemConfigCodeSelect"
                    options={codeOptions}
                    value={selectedCodeOption}
                    onChange={handleCodeChange}
                    placeholder="Search codes…"
                    isClearable
                    styles={themedSelectStyles}
                  />
                </CCol>
                <CCol md={6}>
                  <CFormLabel>Value {!isEdit && <span className="text-danger">*</span>}</CFormLabel>
                  <FormSelect
                    value={form.value}
                    onChange={set('value')}
                    disabled={!form.codeId}
                    required={!isEdit}
                  >
                    <option value="">{form.codeId ? 'Select a value…' : 'Select a code first'}</option>
                    {(codeValues || []).map((cv) => (
                      <option key={cv.id} value={cv.value}>{cv.value}</option>
                    ))}
                  </FormSelect>
                </CCol>
              </>
            )}
            {!form.isBoolean && !form.isDropdown && (
              <CCol md={8}>
                <CFormLabel>Value {!isEdit && <span className="text-danger">*</span>}</CFormLabel>
                {form.isSecret ? (
                  <CInputGroup>
                    <CFormInput
                      type={showSecretValue ? 'text' : 'password'}
                      value={form.value}
                      onChange={set('value')}
                      placeholder={isEdit ? '(leave blank to keep current value)' : 'Enter secret value'}
                      required={!isEdit}
                      autoComplete="new-password"
                    />
                    {(canReveal || !isEdit) && (
                      <CInputGroupText
                        as="button"
                        type="button"
                        title={showSecretValue ? 'Hide value' : (secretFetched ? 'Show value' : 'Reveal current value')}
                        onClick={handleSecretEye}
                        disabled={revealMutation.isPending}
                      >
                        {revealMutation.isPending
                          ? <CSpinner size="sm" style={{ width: 14, height: 14 }} />
                          : showSecretValue ? <EyeOff size={14} /> : <Eye size={14} />
                        }
                      </CInputGroupText>
                    )}
                  </CInputGroup>
                ) : (
                  <CFormInput
                    value={form.value}
                    onChange={set('value')}
                    placeholder="e.g. local, azure, aws"
                    required={!isEdit}
                  />
                )}
              </CCol>
            )}
            <CCol md={form.isBoolean ? 12 : 4}>
              <CFormLabel>Category</CFormLabel>
              <FormSelect value={form.category} onChange={set('category')}>
                {categories.map((c) => (
                  <option key={c} value={c}>{c.charAt(0).toUpperCase() + c.slice(1)}</option>
                ))}
              </FormSelect>
            </CCol>
            <CCol xs={12}>
              <CFormSwitch
                label="Active"
                checked={form.isActive}
                onChange={set('isActive')}
              />
            </CCol>
            <CCol xs={12}>
              <CFormSwitch
                label="Secret value (mask in UI by default)"
                checked={form.isSecret}
                onChange={set('isSecret')}
              />
            </CCol>
            <CCol xs={12}>
              <CFormLabel>Description</CFormLabel>
              <CFormTextarea
                rows={2}
                value={form.description}
                onChange={set('description')}
                placeholder="What does this configuration control?"
              />
            </CCol>
          </CRow>
        </CModalBody>
        <CModalFooter>
          <CButton color="secondary" variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </CButton>
          <CButton color="primary" type="submit" disabled={saving}>
            {saving ? <CSpinner size="sm" className="me-1" /> : null}
            {isEdit ? 'Save Changes' : 'Create'}
          </CButton>
        </CModalFooter>
      </CForm>
    </CModal>
  )
}

// ── Main list component ───────────────────────────────────────────────────────

const SystemConfigList = () => {
  const { hasPermission } = useAuth()
  const canManage = hasPermission('system_config:update')
  const canCreate = hasPermission('system_config:create')

  const [categoryFilter, setCategoryFilter] = useState('')
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const debounceRef = useRef(null)
  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState(null)
  const [toDelete, setToDelete] = useState(null)
  const [revealedValues, setRevealedValues] = useState({})
  const [expandedValues, setExpandedValues] = useState({})
  const canReveal = hasPermission('system_config:reveal_secret')

  const revealMutation = useRevealSystemConfig()

  const handleReveal = async (row) => {
    if (revealedValues[row.id] !== undefined) {
      // Already revealed — toggle off, clear stored plaintext
      setRevealedValues((prev) => { const next = { ...prev }; delete next[row.id]; return next })
      return
    }
    try {
      const plainValue = await revealMutation.mutateAsync(row.id)
      setRevealedValues((prev) => ({ ...prev, [row.id]: plainValue }))
    } catch {
      // error surfaced via revealMutation.error — nothing extra needed
    }
  }

  const filters = {
    category: categoryFilter || undefined,
    q: debouncedSearch || undefined,
  }
  const { cursorParams, goTo } = useCursorPagination(filters)
  const queryParams = { ...filters, ...cursorParams, limit: PAGE_SIZE }
  const { data: result, isLoading, error, refetch, isFetching } = useSystemConfigs(queryParams)

  const configs = result?.data ?? []
  const categories = result?.categories ?? []

  const toggleMutation = useToggleSystemConfigStatus()
  const deleteMutation = useDeleteSystemConfig()

  const handleSearchChange = (e) => {
    const val = e.target.value
    setSearch(val)
    clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => setDebouncedSearch(val), 350)
  }

  const openCreate = () => { setEditing(null); setShowForm(true) }
  const openEdit = (c) => { setEditing(c); setShowForm(true) }

  const handleToggle = (c) => {
    if (!canManage || c.isReadOnly) return
    toggleMutation.mutate(c.id)
  }

  const handleDelete = async () => {
    if (!toDelete) return
    await deleteMutation.mutateAsync(toDelete.id)
    setToDelete(null)
  }

  const columns = [
    {
      key: 'label',
      label: 'Name / Key',
      render: (row) => (
        <div>
          <div className="fw-semibold">
            {row.label}
            {row.isReadOnly && (
              <CBadge color="secondary" className="ms-2 fw-normal">
                <CIcon icon={cilLockLocked} size="sm" className="me-1" />env
              </CBadge>
            )}
          </div>
          <div className="text-body-secondary small font-monospace">{row.key}</div>
          {row.description && (
            <div className="text-body-secondary small mt-1">{row.description}</div>
          )}
        </div>
      ),
    },
    {
      key: 'category',
      label: 'Category',
      render: (row) => {
        const badge = getBadgeForValue(row.category, categories)
        return (
          <CBadge color={badge.color} textColor={badge.textColor} shape="rounded-pill">
            {row.category}
          </CBadge>
        )
      },
    },
    {
      key: 'value',
      label: 'Value',
      render: (row) => {
        if (row.isBoolean) {
          return <span className="text-body-secondary fst-italic">boolean</span>
        }
        if (!row.value) {
          return <span className="text-body-secondary">—</span>
        }
        if (row.isSecret) {
          const revealed = revealedValues[row.id] !== undefined
          const isRevealing = revealMutation.isPending && revealMutation.variables === row.id
          return (
            <span className="d-inline-flex align-items-center gap-2">
              <span className="font-monospace">
                {revealed ? revealedValues[row.id] : '•'.repeat(12)}
              </span>
              {canReveal && (
                <CButton
                  color="secondary"
                  variant="ghost"
                  size="sm"
                  className="p-0 border-0"
                  style={{ lineHeight: 1 }}
                  title={revealed ? 'Hide value' : 'Reveal value'}
                  onClick={() => handleReveal(row)}
                  disabled={isRevealing}
                >
                  {isRevealing
                    ? <CSpinner size="sm" style={{ width: 14, height: 14 }} />
                    : revealed ? <EyeOff size={14} /> : <Eye size={14} />
                  }
                </CButton>
              )}
            </span>
          )
        }
        const isLong = row.value.length > LONG_VALUE_CHARS
        const expanded = Boolean(expandedValues[row.id])
        return (
          <div style={{ maxWidth: 360 }}>
            <div
              className="font-monospace"
              title={isLong && !expanded ? row.value : undefined}
              style={{ overflowWrap: 'anywhere', ...(isLong && !expanded ? CLAMPED_VALUE_STYLE : {}) }}
            >
              {row.value}
            </div>
            {isLong && (
              <CButton
                color="link"
                size="sm"
                className="p-0 small"
                onClick={() => setExpandedValues((prev) => ({ ...prev, [row.id]: !expanded }))}
              >
                {expanded ? 'Show less' : 'Show more'}
              </CButton>
            )}
          </div>
        )
      },
    },
    {
      key: 'isActive',
      label: 'Status',
      render: (row) => {
        const isToggling = toggleMutation.isPending && toggleMutation.variables === row.id
        return (
          <CFormSwitch
            checked={row.isActive}
            onChange={() => handleToggle(row)}
            disabled={!canManage || row.isReadOnly || isToggling}
            title={row.isReadOnly ? 'Managed by environment variable' : row.isActive ? 'Disable' : 'Enable'}
          />
        )
      },
    },
    {
      key: 'actions',
      label: '',
      className: 'text-end',
      render: (row) =>
        canManage && !row.isReadOnly ? (
          <div className="d-flex justify-content-end gap-2">
            <CButton color="primary" variant="outline" size="sm" onClick={() => openEdit(row)}>
              <CIcon icon={cilPencil} />
            </CButton>
            <CButton
              color="danger"
              variant="outline"
              size="sm"
              onClick={() => setToDelete(row)}
            >
              <CIcon icon={cilTrash} />
            </CButton>
          </div>
        ) : null,
    },
  ]

  return (
    <>
      <CCard>
        <CCardHeader className="d-flex align-items-center gap-2 flex-wrap">
          <span className="fw-semibold me-auto">System Configurations</span>

          <FormSelect
            size="sm"
            style={{ width: 'auto' }}
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
          >
            <option value="">All categories</option>
            {categories.map((c) => (
              <option key={c} value={c}>{c.charAt(0).toUpperCase() + c.slice(1)}</option>
            ))}
          </FormSelect>

          <CButton
            color="secondary"
            variant="outline"
            size="sm"
            onClick={() => refetch()}
            disabled={isFetching}
          >
            <CIcon icon={cilReload} />
          </CButton>

          {canCreate && (
            <CButton color="primary" size="sm" onClick={openCreate}>
              <CIcon icon={cilPlus} className="me-1" /> New Config
            </CButton>
          )}
        </CCardHeader>

        <CCardBody>
          <CFormInput
            size="sm"
            className="mb-3"
            placeholder="Search name, key, value, description…"
            value={search}
            onChange={handleSearchChange}
          />
          <DataTable columns={columns} rows={configs} loading={isLoading} error={error?.message} />
          <CursorPager
            pagination={result?.pagination}
            onNavigate={goTo}
            disabled={isFetching}
            summary={`Showing ${configs.length} config${configs.length === 1 ? '' : 's'}`}
          />
        </CCardBody>
      </CCard>

      <ConfigForm
        visible={showForm}
        config={editing}
        categories={categories}
        onClose={() => { setShowForm(false); setEditing(null) }}
      />

      <ConfirmModal
        visible={Boolean(toDelete)}
        title="Delete Configuration"
        body={`Delete "${toDelete?.label}" (${toDelete?.key})? This cannot be undone.`}
        confirmText="Delete"
        confirmColor="danger"
        onConfirm={handleDelete}
        onClose={() => setToDelete(null)}
        loading={deleteMutation.isPending}
      />
    </>
  )
}

export default SystemConfigList
