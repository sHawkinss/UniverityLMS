import { useState, useEffect, useCallback } from "react";
import { useOutletContext, useParams } from "react-router-dom";
import { api } from "../../../services/api";
import { AnnouncementDetailView } from "../../../features/communication/AnnouncementDetailView";
import { instructorCoursePath, requireInstructorResourceCourse } from "../instructorCoursePath";

export function InstructorAnnouncementDetailsPage() {
  const { announcementId } = useParams();
  const { course } = useOutletContext();
  return <AnnouncementDetails key={announcementId} announcementId={announcementId} courseId={course._id} />;
}

function AnnouncementDetails({ announcementId, courseId }) {
  const [announcement, setAnnouncement] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const fetchAnnouncement = useCallback(async (signal) => {
    setLoading(true);
    setError("");
    try {
      const res = await api.getInstructorAnnouncementDetails(announcementId, { signal });
      if (signal?.aborted) return;
      if (res.status === "success") {
        requireInstructorResourceCourse(res.data, courseId, "announcement");
        setAnnouncement(res.data);
      }
    } catch (err) {
      if (!signal?.aborted) setError(err.message || "Failed to load announcement details.");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [announcementId, courseId]);

  useEffect(() => {
    const controller = new AbortController();
    fetchAnnouncement(controller.signal);
    return () => controller.abort();
  }, [fetchAnnouncement]);

  return (
    <AnnouncementDetailView
      announcement={announcement}
      loading={loading}
      error={error}
      onRetry={() => fetchAnnouncement()}
      titleAs="h2"
      backTo={instructorCoursePath(courseId, "announcements")}
      backLabel="Back to Announcements"
    />
  );
}
