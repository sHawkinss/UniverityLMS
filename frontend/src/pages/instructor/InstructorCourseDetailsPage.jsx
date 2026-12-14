import { useCallback, useEffect, useState } from "react";
import { Link, Navigate, NavLink, Outlet, useLocation, useOutletContext, useParams } from "react-router-dom";
import { api } from "../../services/api";
import { roleRoutes } from "../../services/http";
import { CourseOutlineLayout } from "../../components/materials/CourseOutlineLayout";
import { Badge } from "../../components/ui/Badge";
import { Breadcrumb } from "../../components/ui/Breadcrumb";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { LoadingSpinner } from "../../components/ui/LoadingSpinner";
import { InstructorCourseOutline } from "./InstructorCourseOutline";
import { instructorCoursePath } from "./instructorCoursePath";
import { useInstructorCourseActivities } from "./useInstructorCourseActivities";

const assignedCourses = { label: "Assigned Courses", to: roleRoutes.Instructor };
const courseSections = [
  { path: "overview", label: "Overview" },
  { path: "materials", label: "Materials" },
  { path: "assignments", label: "Assignments" },
  { path: "quizzes", label: "Quizzes" },
  { path: "students", label: "Students" },
  { path: "announcements", label: "Announcements" },
];

export function InstructorCourseDetailsPage() {
  const { courseId } = useParams();
  const [result, setResult] = useState(null);
  const [retry, setRetry] = useState(0);
  const refreshCourse = useCallback(() => setRetry((current) => current + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    api.getInstructorCourseDetails(courseId, { signal: controller.signal })
      .then(({ data }) => {
        if (!controller.signal.aborted) setResult({ courseId, retry, course: data?.course });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setResult({ courseId, retry, error });
      });
    return () => controller.abort();
  }, [courseId, retry]);

  if (!result || result.courseId !== courseId || (result.retry !== retry && !result.course)) {
    return <LoadingSpinner message="Loading course workspace..." />;
  }

  const { course, error } = result;
  if (error || !course) {
    return (
      <div className="lms-page">
        <Breadcrumb items={[assignedCourses, { label: "Course Workspace" }]} />
        <ErrorBanner
          message={error?.message || "Failed to load course workspace."}
          onRetry={error?.status === 404 ? undefined : refreshCourse}
        />
        <div><Link to={assignedCourses.to} className="lms-link">Back to Assigned Courses</Link></div>
      </div>
    );
  }

  return <InstructorCourseWorkspace key={courseId} course={course} revision={result.retry} refreshCourse={refreshCourse} />;
}

function InstructorCourseWorkspace({ course, revision, refreshCourse }) {
  const [outlineOpen, setOutlineOpen] = useState(() => typeof window === "undefined" || window.innerWidth > 860);
  const courseActivities = useInstructorCourseActivities(course._id, revision);

  return (
    <CourseOutlineLayout
      breadcrumbs={[assignedCourses, { label: course.courseCode }]}
      outlineOpen={outlineOpen}
      onToggleOutline={() => setOutlineOpen((open) => !open)}
      outline={<InstructorCourseOutline courseId={course._id} courseActivities={courseActivities} />}
    >
      <section className="instructor-course-overview">
        <header className="instructor-course-heading">
          <h1>{course.courseName}</h1>
          <div className="instructor-course-heading-meta">
            <span>{course.courseCode}</span>
            <Badge variant={course.isActive === false ? "INACTIVE" : "ACTIVE"} size="sm" />
          </div>
          {course.description && <p>{course.description}</p>}
        </header>
        <nav className="instructor-course-tabs" aria-label="Course sections">
          {courseSections.map(({ path, label }) => (
            <NavLink key={path} to={instructorCoursePath(course._id, path)}>{label}</NavLink>
          ))}
        </nav>
      </section>

      <Outlet context={{ course, refreshCourse, courseActivities }} />
    </CourseOutlineLayout>
  );
}

export function InstructorCourseIndex() {
  const { course } = useOutletContext();
  const { search, hash, state } = useLocation();
  const params = new URLSearchParams(search);
  const requestedTab = params.get("tab");
  const section = courseSections.find(({ path }) => path === requestedTab)?.path ?? "materials";
  params.delete("tab");

  return <Navigate to={{ pathname: instructorCoursePath(course._id, section), search: params.toString(), hash }} state={state} replace />;
}

export function InstructorCourseOverview() {
  const { course } = useOutletContext();

  return (
    <section className="lms-section" aria-labelledby="instructor-course-summary">
      <h2 id="instructor-course-summary">Course Overview</h2>
      <dl className="lms-metric-strip">
        {[
          ["Enrolled Students", course.enrolledCount],
          ["Materials", course.materialCount],
          ["Assignments", course.assignmentCount],
          ["Quizzes", course.quizCount],
        ].map(([label, count]) => (
          <div key={label} className="lms-metric-cell">
            <dt className="lms-metric-label">{label}</dt>
            <dd className="lms-metric-value">{count ?? 0}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
