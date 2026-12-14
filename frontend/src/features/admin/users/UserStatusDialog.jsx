import { useEffect, useRef, useState } from 'react'
import Dialog from '../../../components/ui/Dialog'
import { changeUserStatus, userErrorMessage } from './userPreview'

export default function UserStatusDialog({ user, authenticated = false, preview = false, onClose, onSaved }) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const cancelRef = useRef(null)
  const request = useRef(null)
  const lock = useRef(false)
  const deactivate = user.status === 'Active'
  const action = deactivate ? 'Deactivate' : 'Activate'

  useEffect(() => () => request.current?.abort(), [])

  async function confirm() {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setMessage('')
    const controller = new AbortController()
    request.current = controller
    try {
      const nextStatus = deactivate ? 'Inactive' : 'Active'
      const result = await changeUserStatus(user.id, nextStatus, {
        signal: controller.signal,
        authenticated,
      })
      const suffix = result.preview ? ' in this preview.' : '.'
      onSaved(result, `${user.name} ${deactivate ? 'deactivated' : 'activated'}${suffix}`)
    } catch (error) {
      if (controller.signal.aborted) return
      setMessage(userErrorMessage(error))
      lock.current = false
      setBusy(false)
    }
  }

  return <Dialog
    initialFocusRef={cancelRef}
    onDismiss={onClose}
    aria-labelledby="user-status-title"
    aria-describedby="user-status-description"
  >
    <header className="dialog-header">
      <h2 id="user-status-title">{action} user?</h2>
    </header>

    <div className="dialog-body user-form">
      <div className="user-confirm-identity">
        <strong>{user.name}</strong>
        <span>{user.email} · {user.role}</span>
      </div>
      <p id="user-status-description">
        {preview
          ? 'Sample data in this tab only.'
          : deactivate
            ? 'This signs the user out on all devices and blocks sign-in until reactivation.'
            : 'The user can sign in again with their assigned role.'}
      </p>
      {message && <p className="user-error-summary" role="alert">{message}</p>}
      <span className="sr-only" role="status">{busy ? 'Updating account status.' : ''}</span>
    </div>

    <footer className="dialog-actions">
      <button ref={cancelRef} className="secondary-button" onClick={onClose}>Cancel</button>
      <button className={`admin-button ${deactivate ? 'user-danger-solid' : 'user-primary'}`} onClick={confirm} disabled={busy}>
        {busy ? 'Updating…' : `${action} user`}
      </button>
    </footer>
  </Dialog>
}
