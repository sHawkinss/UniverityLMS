import { useEffect, useId, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { X } from 'lucide-react'
import { useAuth } from '../../app/AuthContext'
import { Button } from '../../components/ui/Button'
import Dialog from '../../components/ui/Dialog'
import { authApi, roleRoutes } from '../../services/http'
import { SessionStatus, LogoutButton } from './SessionControls'
import './session.css'

const title = 'Change password'

export function PasswordField({ id, label, value, onChange, autoComplete = 'new-password', disabled, inputRef, describedBy }) {
  const [visible, setVisible] = useState(false)
  return (
    <div className="session-field">
      <label htmlFor={id}>{label}</label>
      <div className="session-password">
        <input
          ref={inputRef}
          id={id}
          name={id}
          type={visible ? 'text' : 'password'}
          autoComplete={autoComplete}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          required
          disabled={disabled}
          aria-describedby={describedBy}
        />
        <button
          type="button"
          aria-label={`${visible ? 'Hide' : 'Show'} ${label.toLowerCase()}`}
          aria-pressed={visible}
          onClick={() => setVisible(!visible)}
        >
          {visible ? 'Hide' : 'Show'}
        </button>
      </div>
    </div>
  )
}

export function ChangePasswordDialog({ onDismiss, message, showLogout = false }) {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [values, setValues] = useState({ currentPassword: '', password: '', confirmPassword: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const errorRef = useRef(null)
  const currentPasswordRef = useRef(null)
  const lock = useRef(false)
  const formId = useId()
  const titleId = `${formId}-title`
  const hintId = `${formId}-hint`
  const canDismiss = onDismiss && !user?.mustChangePassword

  useEffect(() => { if (error) errorRef.current?.focus() }, [error])

  function update(key, value) {
    setValues((previous) => ({ ...previous, [key]: value }))
    setError('')
  }

  function dismiss() {
    if (canDismiss && !lock.current) onDismiss()
  }

  async function submit(event) {
    event.preventDefault()
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      if (values.password.length < 8) throw new Error('Use at least 8 characters for your new password.')
      if (new TextEncoder().encode(values.password).length > 72) throw new Error('Your new password is too long. Choose a shorter password.')
      if (values.password !== values.confirmPassword) throw new Error('The new passwords do not match.')
      await authApi.changePassword(values)
      navigate('/login', {
        replace: true,
        state: {
          passwordChanged: true,
          message: 'Password updated and previous sessions signed out. Please sign in again.',
        },
      })
    } catch (failure) {
      setError(failure.message)
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  const form = (
    <>
      {user?.mustChangePassword && (
        <p className="session-notice">
          You are using a temporary password. Set a personal password to continue.
        </p>
      )}
      {message && <p className="session-success" role="status">{message}</p>}
      <form id={formId} onSubmit={submit} className="session-form" aria-busy={busy}>
        {error && <div className="session-error" role="alert" ref={errorRef} tabIndex={-1}>{error}</div>}
        <PasswordField
          id="currentPassword"
          label="Current password"
          autoComplete="current-password"
          value={values.currentPassword}
          onChange={(value) => update('currentPassword', value)}
          disabled={busy}
          inputRef={currentPasswordRef}
        />
        <PasswordField
          id="password"
          label="New password"
          autoComplete="new-password"
          value={values.password}
          onChange={(value) => update('password', value)}
          disabled={busy}
          describedBy={hintId}
        />
        <PasswordField
          id="confirmPassword"
          label="Confirm new password"
          value={values.confirmPassword}
          onChange={(value) => update('confirmPassword', value)}
          disabled={busy}
        />
        <p className="session-hint" id={hintId}>At least 8 characters.</p>
      </form>
    </>
  )

  return (
    <Dialog
      className="dialog portal-password-dialog"
      aria-labelledby={titleId}
      onDismiss={dismiss}
      initialFocusRef={currentPasswordRef}
    >
      <div className="dialog-header">
        <h2 id={titleId}>{title}</h2>
        {canDismiss && (
          <button className="dialog-close" type="button" aria-label="Close change password" disabled={busy} onClick={dismiss}>
            <X size={18} aria-hidden="true" />
          </button>
        )}
      </div>
      <div className="dialog-body">{form}</div>
      <div className="dialog-actions">
        {showLogout && <LogoutButton />}
        <Button type="submit" form={formId} loading={busy}>{busy ? 'Saving…' : 'Save new password'}</Button>
      </div>
    </Dialog>
  )
}

export default function AuthenticationPage() {
  const { user, loading, sessionError } = useAuth()
  const navigate = useNavigate()
  const { state } = useLocation()

  useEffect(() => {
    document.title = `${title} | University LMS`
  }, [])

  if (loading || sessionError || !user) return <SessionStatus />

  const portal = user.role === 'Administrator' ? 'admin' : user.role.toLowerCase()
  return (
    <main className={`lms-workspace lms-portal-${portal} ${portal}-workspace password-route`}>
      <ChangePasswordDialog
        message={state?.message}
        onDismiss={() => navigate(roleRoutes[user.role], { replace: true })}
        showLogout
      />
    </main>
  )
}
