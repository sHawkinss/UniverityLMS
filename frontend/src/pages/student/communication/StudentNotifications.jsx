import { useEffect, useId, useRef, useState } from "react";
import { Bell, X } from "lucide-react";
import { Link } from "react-router-dom";
import { Badge } from "../../../components/ui/Badge";
import Dialog from "../../../components/ui/Dialog";
import { ErrorBanner } from "../../../components/ui/ErrorBanner";
import { LoadingSpinner } from "../../../components/ui/LoadingSpinner";
import { api } from "../../../services/api";
import "./studentNotifications.css";

const notificationDate = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });

function NotificationsDialog({ onDismiss }) {
  const titleId = useId();
  const closeButton = useRef(null);
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    api.getAnnouncements({}, { signal: controller.signal })
      .then(({ data }) => {
        if (!controller.signal.aborted) setResult({ announcements: data });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setResult({ error: error.message || "Unable to load notifications." });
      });
    return () => controller.abort();
  }, [attempt]);

  function retry() {
    setResult(null);
    setAttempt((current) => current + 1);
  }

  return (
    <Dialog
      className="dialog student-notifications"
      aria-labelledby={titleId}
      onDismiss={onDismiss}
      initialFocusRef={closeButton}
    >
      <div className="dialog-header">
        <h2 id={titleId}>Notifications</h2>
        <button ref={closeButton} type="button" className="dialog-close" aria-label="Close notifications" onClick={onDismiss}>
          <X size={18} aria-hidden="true" />
        </button>
      </div>

      <div className="student-notifications-content">
        {!result ? (
          <LoadingSpinner message="Loading notifications…" />
        ) : result.error ? (
          <ErrorBanner className="student-notifications-feedback" message={result.error} onRetry={retry} />
        ) : result.announcements.length === 0 ? (
          <p className="student-notifications-feedback" role="status">No course announcements yet.</p>
        ) : (
          <ul className="student-notifications-list" aria-label="Course announcements" role="list">
            {result.announcements.map((announcement) => {
              const itemId = `${titleId}-${announcement._id}`;
              const course = announcement.courseId;
              const courseLabel = [course?.courseCode, course?.courseName].filter(Boolean).join(" — ") || "Course";
              const date = new Date(announcement.createdAt);

              return (
                <li key={announcement._id} className="student-notification">
                  <Link
                    className="student-notification-title"
                    to={`/student/announcements/${encodeURIComponent(announcement._id)}`}
                    aria-describedby={`${itemId}-meta`}
                    onClick={onDismiss}
                  >
                    {announcement.title}
                  </Link>
                  <span className="student-notification-meta" id={`${itemId}-meta`}>
                    <span>{courseLabel}</span>
                    {Number.isFinite(date.getTime()) && (
                      <time dateTime={announcement.createdAt}>{notificationDate.format(date)}</time>
                    )}
                    {!announcement.isRead && <Badge variant="UNREAD" size="sm" showDot={false} />}
                  </span>
                  {announcement.content && <span className="student-notification-preview">{announcement.content}</span>}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Dialog>
  );
}

export function StudentNotifications() {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        className="portal-header-tool student-notifications-trigger"
        aria-label="Notifications"
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Notifications"
        onClick={(event) => {
          event.currentTarget.focus();
          setOpen(true);
        }}
      >
        <Bell size={19} aria-hidden="true" />
      </button>
      {open && <NotificationsDialog onDismiss={() => setOpen(false)} />}
    </>
  );
}
