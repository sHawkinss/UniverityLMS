import { useEffect, useState } from "react";
import { Link, Navigate, useLocation, useParams } from "react-router-dom";
import { api } from "../../services/api";
import { roleRoutes } from "../../services/http";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { LoadingSpinner } from "../../components/ui/LoadingSpinner";
import { instructorCoursePath, instructorResourceCourseId } from "./instructorCoursePath";

export function InstructorCatalogRedirect() {
  const { search, hash, state } = useLocation();
  return <Navigate to={{ pathname: roleRoutes.Instructor, search, hash }} state={state} replace />;
}

export function InstructorSectionRedirect({ section, defaultView }) {
  const { courseId: routeCourseId } = useParams();
  const { search, hash, state } = useLocation();
  const params = new URLSearchParams(search);
  const courseId = routeCourseId || params.get("courseId");
  params.delete("courseId");
  if (defaultView && !params.has("view")) params.set("view", defaultView);

  const pathname = courseId ? instructorCoursePath(courseId, section) : roleRoutes.Instructor;
  return <Navigate to={{ pathname, search: courseId || !section ? params.toString() : "", hash }} state={state} replace />;
}

const resourceRoutes = {
  assignment: {
    param: "assignmentId",
    load: api.getInstructorAssignmentDetails,
    item: (data) => data?.assignment,
    path: (id) => `assignments/${id}`,
  },
  quizEditor: {
    param: "quizId",
    load: api.getInstructorQuizDetails,
    item: (data) => data,
    path: (id) => `quizzes/${id}/edit`,
  },
  quizResults: {
    param: "quizId",
    load: api.getInstructorQuizDetails,
    item: (data) => data,
    path: (id) => `quizzes/${id}/results`,
  },
  announcement: {
    param: "announcementId",
    load: api.getInstructorAnnouncementDetails,
    item: (data) => data,
    path: (id) => `announcements/${id}`,
  },
};

export function InstructorResourceRedirect({ type }) {
  const params = useParams();
  const route = resourceRoutes[type];
  const resourceId = params[route.param];
  return <ResourceLookup key={`${type}:${resourceId}`} route={route} resourceId={resourceId} />;
}

function ResourceLookup({ route, resourceId }) {
  const { search, hash, state } = useLocation();
  const [result, setResult] = useState(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    route.load(resourceId, { signal: controller.signal })
      .then(({ data }) => {
        if (!controller.signal.aborted) setResult({ retry, courseId: instructorResourceCourseId(route.item(data)) });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setResult({ retry, error });
      });
    return () => controller.abort();
  }, [resourceId, retry, route]);

  if (result?.retry !== retry) return <LoadingSpinner message="Opening course workspace..." />;
  if (result.courseId) {
    const params = new URLSearchParams(search);
    params.delete("courseId");
    const pathname = instructorCoursePath(result.courseId, route.path(encodeURIComponent(resourceId)));
    return <Navigate to={{ pathname, search: params.toString(), hash }} state={state} replace />;
  }

  return (
    <div className="lms-page">
      <ErrorBanner
        message={result.error?.message || "This course item is unavailable."}
        onRetry={result.error?.status >= 500 || result.error?.status === 0 ? () => setRetry((current) => current + 1) : undefined}
      />
      <div><Link to={roleRoutes.Instructor} className="lms-link">Back to Assigned Courses</Link></div>
    </div>
  );
}
