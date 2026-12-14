import { useEffect, useRef, useState } from 'react'
import Dialog from '../../../components/ui/Dialog'
import { changeCourseStatus, courseErrorMessage } from './coursePreview'

export default function CourseActionDialog({ course, action, authenticated = false, preview = false, onClose, onSaved }) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const cancelRef = useRef(null)
  const request = useRef(null)
  const lock = useRef(false)
  const deactivate = action === 'deactivate'
  const label = deactivate ? 'Deactivate' : 'Activate'

  useEffect(() => () => request.current?.abort(), [])

  function close() {
    request.current?.abort()
    onClose()
  }

  async function confirm() {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setMessage('')
    const controller = new AbortController()
    request.current = controller
    try {
      const nextStatus = deactivate ? 'Inactive' : 'Active'
      const result = await changeCourseStatus(course.id, nextStatus, {
        signal: controller.signal,
        authenticated,
      })
      const suffix = result.preview ? ' in this preview.' : '.'
      onSaved(result, `${course.code} ${deactivate ? 'deactivated' : 'activated'}${suffix}`)
    } catch (error) {
      if (controller.signal.aborted) return
      setMessage(courseErrorMessage(error))
      lock.current = false
      setBusy(false)
    }
  }

  return (
    <Dialog
      initialFocusRef={cancelRef}
      onDismiss={close}
      aria-labelledby="course-action-title"
      aria-describedby="course-action-description"
    >
      <header className="dialog-header">
        <h2 id="course-action-title">{label} course?</h2>
      </header>

      <div className="dialog-body user-form">
        <div className="user-confirm-identity">
          <span>{course.code}</span>
          <strong>{course.name}</strong>
        </div>
        <p id="course-action-description">
          {preview
            ? 'Sample data in this tab only.'
            : deactivate
              ? 'The course will be hidden from students’ active course lists until reactivated.'
              : 'Enrolled students and instructors will see this course in their active course lists.'}
        </p>
        {message && <p className="user-error-summary" role="alert">{message}</p>}
        <span className="sr-only" role="status">{busy ? 'Updating the course catalog.' : ''}</span>
      </div>

      <footer className="dialog-actions">
        <button ref={cancelRef} className="secondary-button" onClick={close}>Cancel</button>
        <button className={`admin-button ${deactivate ? 'user-danger-solid' : 'user-primary'}`} disabled={busy} onClick={confirm}>
          {busy ? 'Updating…' : `${label} course`}
        </button>
      </footer>
    </Dialog>
  )
}
