import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useOutletContext } from "react-router-dom";
import { ArrowLeft, Send, BookX } from "lucide-react";
import { api } from "../../../services/api";
import { Button } from "../../../components/ui/Button";
import { Input } from "../../../components/ui/Input";
import { Textarea } from "../../../components/ui/Textarea";
import { EmptyState } from "../../../components/ui/EmptyState";
import { ErrorBanner } from "../../../components/ui/ErrorBanner";
import { instructorCoursePath } from "../instructorCoursePath";

const MAX_TITLE_LENGTH = 200;
const MAX_CONTENT_LENGTH = 5000;

export const InstructorCreateAnnouncementPage = () => {
  const { course } = useOutletContext();
  const navigate = useNavigate();
  const announcementPath = instructorCoursePath(course._id, "announcements");

  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [fieldErrors, setFieldErrors] = useState({});
  const [submitError, setSubmitError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const publishAttempt = useRef(0);

  useEffect(() => () => { publishAttempt.current += 1; }, []);

  const validate = () => {
    const errors = {};
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      errors.title = "Announcement title is required.";
    } else if (trimmedTitle.length > MAX_TITLE_LENGTH) {
      errors.title = `Announcement title cannot exceed ${MAX_TITLE_LENGTH} characters.`;
    }

    const trimmedContent = content.trim();
    if (!trimmedContent) {
      errors.content = "Announcement content cannot be empty.";
    } else if (trimmedContent.length > MAX_CONTENT_LENGTH) {
      errors.content = `Announcement content cannot exceed ${MAX_CONTENT_LENGTH} characters.`;
    }

    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting || course.isActive === false) return;
    setSubmitError("");

    if (!validate()) return;

    const attempt = ++publishAttempt.current;
    setSubmitting(true);
    try {
      const res = await api.publishInstructorAnnouncement({
        courseId: course._id,
        title: title.trim(),
        content: content.trim(),
      });

      if (attempt === publishAttempt.current && res.status === "success") {
        navigate(announcementPath, { replace: true, state: { publishedAnnouncement: res.data } });
      }
    } catch (err) {
      setSubmitError(err.message || "Failed to publish announcement.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="lms-page" style={{ maxWidth: "760px" }}>
      <div className="lms-page-header">
        <div className="lms-page-header-left">
          <h2>Create Course Announcement</h2>
        </div>

        <Link to={announcementPath} className="lms-button lms-button--secondary lms-button--sm">
          <ArrowLeft size={15} aria-hidden="true" /> Back to Announcements
        </Link>
      </div>

      {course.isActive === false ? (
        <EmptyState
          icon={BookX}
          title="This course is inactive"
          description="You can only publish announcements for active courses assigned to you."
        />
      ) : (
        <section className="lms-panel lms-panel-pad lms-form-stack">
          {submitError && <ErrorBanner message={submitError} />}

          <form onSubmit={handleSubmit} noValidate className="lms-form-stack">
            <Input
              id="announcement-title"
              label="Announcement Title"
              placeholder="e.g., Week 05 Lab Room Change & Midterm Guidelines"
              value={title}
              error={fieldErrors.title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (fieldErrors.title) setFieldErrors((prev) => ({ ...prev, title: "" }));
              }}
              helperText={`${title.trim().length} / ${MAX_TITLE_LENGTH} characters`}
            />

            <Textarea
              id="announcement-content"
              label="Announcement Content"
              rows={7}
              placeholder="Write instructions, schedule updates, or examination details..."
              value={content}
              error={fieldErrors.content}
              onChange={(e) => {
                setContent(e.target.value);
                if (fieldErrors.content) setFieldErrors((prev) => ({ ...prev, content: "" }));
              }}
              helperText={`${content.trim().length} / ${MAX_CONTENT_LENGTH} characters`}
            />

            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                justifyContent: "flex-end",
                gap: "8px",
                paddingTop: "10px",
                borderTop: "1px solid var(--color-border-subtle)",
              }}
            >
              <Link to={announcementPath} className="lms-button lms-button--secondary lms-button--md">Cancel</Link>
              <Button
                type="submit"
                variant="primary"
                size="md"
                icon={Send}
                loading={submitting}
                disabled={submitting}
              >
                Publish Announcement
              </Button>
            </div>
          </form>
        </section>
      )}
    </div>
  );
};
