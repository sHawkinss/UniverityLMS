import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, ClipboardList, RefreshCw, Users } from "lucide-react";
import { api } from "../../services/api";
import { roleRoutes } from "../../services/http";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { LoadingSpinner } from "../../components/ui/LoadingSpinner";
import { GradebookTable } from "./components/GradebookTable";
import { LearningProgressPanel } from "./components/LearningProgressPanel";
import { StudentMonitoringModal } from "./components/StudentMonitoringModal";
import { instructorCoursePath } from "./instructorCoursePath";
import "./components/instructorMonitoring.css";

export function InstructorMonitoringPage({ course, view }) {
  const courseId = course._id;
  const isProgress = view === "progress";
  const [result, setResult] = useState(null);
  const [retry, setRetry] = useState(0);
  const [inspectRecord, setInspectRecord] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    const request = isProgress ? api.getInstructorCourseProgress : api.getInstructorCourseGradebook;

    request(courseId, {}, { signal: controller.signal })
      .then(({ data }) => {
        if (!controller.signal.aborted) setResult({ retry, data });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setResult({ retry, error });
      });
    return () => controller.abort();
  }, [courseId, isProgress, retry]);

  const loading = result?.retry !== retry;
  const { data, error } = loading ? {} : result;
  const refresh = () => setRetry((current) => current + 1);

  return (
    <section className="lms-section" aria-labelledby="monitor-students-heading">
      <div className="lms-section-head">
        <h2 id="monitor-students-heading">{isProgress ? "Learning Progress" : "Gradebook"}</h2>
        <Button variant="secondary" size="sm" icon={RefreshCw} loading={loading} onClick={refresh}>Refresh</Button>
      </div>

      {loading ? (
        <LoadingSpinner message={isProgress ? "Loading student learning progress..." : "Loading course gradebook..."} />
      ) : error ? (
        <div className="lms-section">
          <ErrorBanner message={error.message || "Unable to retrieve student monitoring data."} onRetry={error.status === 404 ? undefined : refresh} />
          {error.status === 404 && <Link to={roleRoutes.Instructor} className="mon-course-link">Back to Assigned Courses</Link>}
        </div>
      ) : !data?.hasEnrolledStudents ? (
        <EmptyState
          icon={Users}
          title="No students enrolled in this course"
          description="No student gradebook or learning progress information is available until students are enrolled."
        />
      ) : !data.hasAcademicData ? (
        <div className="lms-section" style={{ alignItems: "center" }}>
          <EmptyState
            icon={ClipboardList}
            title="No academic data available yet"
            description={data.emptyReason === "NO_ASSESSMENTS"
              ? `${course.courseCode} has ${data.summary?.enrolledCount ?? 0} enrolled students, but no assignments or quizzes have been created yet.`
              : `${course.courseCode} has ${data.summary?.enrolledCount ?? 0} enrolled students, with no assignment submissions or quiz attempts recorded yet.`}
          />
          <Link className="mon-course-link" to={instructorCoursePath(courseId)}>
            Go to Course Overview <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </div>
      ) : isProgress ? (
        <LearningProgressPanel data={data} onInspectStudent={setInspectRecord} />
      ) : (
        <GradebookTable data={data} onInspectStudent={setInspectRecord} />
      )}

      <StudentMonitoringModal record={inspectRecord} course={course} onClose={() => setInspectRecord(null)} />
    </section>
  );
}
