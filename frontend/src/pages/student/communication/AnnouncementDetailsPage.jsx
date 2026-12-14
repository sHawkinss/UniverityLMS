import { useState, useEffect, useCallback } from "react";
import { useParams } from "react-router-dom";
import { api } from "../../../services/api";
import { AnnouncementDetailView } from "../../../features/communication/AnnouncementDetailView";
import { studentCoursePath } from "../studentCoursePath";
import { StudentCourseLayout } from "../StudentCourseLayout";

export const AnnouncementDetailsPage = () => {
  const { announcementId } = useParams();
  return <AnnouncementDetails key={announcementId} announcementId={announcementId} />;
};

const AnnouncementDetails = ({ announcementId }) => {
  const [announcement, setAnnouncement] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const fetchAnnouncement = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await api.getAnnouncementDetails(announcementId);
      if (res.status === "success") {
        setAnnouncement(res.data);
      }
    } catch (err) {
      setError(err.message || "Failed to load announcement details.");
    } finally {
      setLoading(false);
    }
  }, [announcementId]);

  useEffect(() => {
    fetchAnnouncement();
  }, [fetchAnnouncement]);

  const courseId = announcement?.courseId?._id;
  const announcementsPath = studentCoursePath(courseId, "announcements");

  return (
    <StudentCourseLayout
      courseId={courseId}
      breadcrumbs={[
        { label: "My Courses", to: "/student/courses" },
        { label: "Announcements", to: announcementsPath },
        { label: announcement?.title || "Announcement Details" },
      ]}
    >
      <AnnouncementDetailView
        announcement={announcement}
        loading={loading}
        error={error}
        onRetry={fetchAnnouncement}
        backTo={announcementsPath}
        backLabel="Back to Announcements"
        courseWorkspacePath={courseId ? studentCoursePath(courseId) : undefined}
        courseWorkspaceLabel="Go to Course Workspace"
      />
    </StudentCourseLayout>
  );
};
