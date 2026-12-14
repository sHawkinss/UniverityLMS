import { useState, useEffect, useCallback, useRef } from "react";
import { Link, useLocation, useOutletContext } from "react-router-dom";
import {
  Search,
  Plus,
  Calendar,
  ArrowRight,
  RotateCcw,
  Megaphone,
} from "lucide-react";
import { api } from "../../../services/api";
import { Button } from "../../../components/ui/Button";
import { Input } from "../../../components/ui/Input";
import { LoadingSpinner } from "../../../components/ui/LoadingSpinner";
import { EmptyState } from "../../../components/ui/EmptyState";
import { ErrorBanner } from "../../../components/ui/ErrorBanner";
import { SuccessBanner } from "../components/SuccessBanner";
import { instructorCoursePath } from "../instructorCoursePath";

const formatPublishedAt = (value) => {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "Unknown date";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
};

export const InstructorAnnouncementsPage = () => {
  const { course } = useOutletContext();
  const courseId = course._id;
  const { state } = useLocation();

  const [announcements, setAnnouncements] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [searchQuery, setSearchQuery] = useState("");
  const [published, setPublished] = useState(state?.publishedAnnouncement || null);
  const requestSeq = useRef(0);

  const fetchAnnouncements = useCallback(async () => {
    const seq = ++requestSeq.current;
    setLoading(true);
    setError("");
    try {
      const params = { courseId };
      if (searchQuery.trim()) params.q = searchQuery.trim();

      const res = await api.getInstructorAnnouncements(params);
      if (seq !== requestSeq.current) return;
      if (res.status === "success") {
        setAnnouncements(res.data || []);
      }
    } catch (err) {
      if (seq !== requestSeq.current) return;
      setError(err.message || "Failed to load announcements.");
    } finally {
      if (seq === requestSeq.current) {
        setLoading(false);
      }
    }
  }, [courseId, searchQuery]);

  useEffect(() => {
    fetchAnnouncements();
    return () => { requestSeq.current += 1; };
  }, [fetchAnnouncements]);

  const canPublish = course.isActive !== false;
  const hasSearch = Boolean(searchQuery.trim());
  const announcementPath = instructorCoursePath(courseId, "announcements");

  return (
    <div className="lms-page">
      <div className="lms-page-header">
        <div className="lms-page-header-left">
          <div className="lms-page-title-row">
            <h2>Course Announcements</h2>
            {!loading && !error && <span className="lms-count-tag">{announcements.length}</span>}
          </div>
        </div>

        {canPublish ? (
          <Link to={`${announcementPath}/new`} className="lms-button lms-button--primary lms-button--md">
            <Plus size={15} aria-hidden="true" /> Create Announcement
          </Link>
        ) : (
          <Button variant="primary" size="md" icon={Plus} disabled>Create Announcement</Button>
        )}
      </div>

      {published && (
        <div className="lms-section">
          <SuccessBanner message={`Announcement "${published.title}" published successfully to ${course.courseCode}.`} onDismiss={() => setPublished(null)} />
          <div><Link className="lms-link" to={`${announcementPath}/${encodeURIComponent(published._id)}`}>View Published Announcement</Link></div>
        </div>
      )}

      <div className="lms-toolbar">
        <div className="instructor-toolbar-search">
          <Input
            icon={Search}
            aria-label="Search announcements"
            placeholder="Search announcements by title or content..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>

        {hasSearch && (
          <Button variant="secondary" size="sm" icon={RotateCcw} onClick={() => setSearchQuery("")}>Reset</Button>
        )}
      </div>

      {loading ? (
        <LoadingSpinner message="Loading course announcements..." />
      ) : error ? (
        <ErrorBanner message={error} onRetry={fetchAnnouncements} />
      ) : announcements.length === 0 ? (
        <EmptyState
          icon={Megaphone}
          title="No announcements found"
          description={hasSearch ? "No announcements matched your search." : "No announcements have been published for this course."}
          actionLabel={hasSearch ? "Clear Search" : undefined}
          onAction={hasSearch ? () => setSearchQuery("") : undefined}
        />
      ) : (
        <div className="lms-section" style={{ gap: "12px" }}>
          {announcements.map((ann) => (
            <article key={ann._id} className="lms-announcement-card">
              <div className="lms-card-head">
                <span
                  className="tabular-nums"
                  style={{ fontSize: "12px", display: "inline-flex", alignItems: "center", gap: "5px" }}
                >
                  <Calendar size={13} aria-hidden="true" />
                  {formatPublishedAt(ann.createdAt)}
                </span>
              </div>

              <h3 className="lms-card-title" style={{ margin: 0 }}>
                <Link to={`${announcementPath}/${encodeURIComponent(ann._id)}`}>{ann.title}</Link>
              </h3>

              <p className="lms-clamp-2">{ann.content}</p>

              <div className="lms-card-footer" style={{ justifyContent: "flex-end" }}>
                <Link to={`${announcementPath}/${encodeURIComponent(ann._id)}`} className="lms-button lms-button--outline lms-button--sm">
                  <ArrowRight size={15} aria-hidden="true" /> View Announcement
                </Link>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
};
