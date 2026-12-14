import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation, useParams } from "react-router-dom";
import { api } from "../../services/api";
import { Badge } from "../../components/ui/Badge";
import { LoadingSpinner } from "../../components/ui/LoadingSpinner";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { StudentCourseLayout } from "./StudentCourseLayout";

const courseTabs = [
  { path: "", label: "Course Content" },
  { path: "/assignments", label: "Assignments" },
  { path: "/quizzes", label: "Quizzes" },
  { path: "/announcements", label: "Announcements" },
  { path: "/assistant", label: "AI Assistant" },
];

export const CourseDetailsPage = () => {
  const { courseId } = useParams();
  const { pathname } = useLocation();
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState(null);
  const coursePath = `/student/courses/${courseId}`;

  useEffect(() => {
    let current = true;
    api.getCourseDetails(courseId)
      .then(({ data }) => {
        if (current) setResult({ courseId, retry, course: data });
      })
      .catch((error) => {
        if (current) setResult({ courseId, retry, error });
      });
    return () => { current = false; };
  }, [courseId, retry]);

  const loaded = result?.courseId === courseId && result?.retry === retry;
  const { course, error } = loaded ? result : {};
  return (
    <StudentCourseLayout
      key={courseId}
      courseId={course ? courseId : undefined}
      breadcrumbs={[{ label: "My Courses", to: "/student/courses" }, { label: course?.courseCode || "Course" }]}
    >
      {!loaded ? (
        <LoadingSpinner message="Loading course…" />
      ) : error ? (
        <ErrorBanner message={error.message || "Unable to load this course."} onRetry={() => setRetry(retry + 1)} />
      ) : (
        <>
          <div className="student-course-overview">
            <header className="student-page-heading student-course-heading">
              <h1>{course.courseName}</h1>
              <div className="student-course-heading-meta">
                <span>{course.courseCode}</span>
                {course.instructor && <span>{course.instructor}</span>}
                {course.isActive === false && <Badge variant="INACTIVE" size="sm" showDot={false} />}
              </div>
              {course.description && <p>{course.description}</p>}
            </header>

            <nav className="student-course-tabs" aria-label="Course sections">
              {courseTabs.map(({ path, label }) => (
                <NavLink key={label} to={`${coursePath}${path}`} end={!path}>
                  {label}
                </NavLink>
              ))}
              {pathname === `${coursePath}/materials` && (
                <NavLink to={`${coursePath}/materials`}>Materials</NavLink>
              )}
            </nav>
          </div>

          <div className="student-course-section">
            <Outlet />
          </div>
        </>
      )}
    </StudentCourseLayout>
  );
};
