import { Link, useOutletContext, useSearchParams } from "react-router-dom";
import { InstructorMonitoringPage } from "./InstructorMonitoringPage";
import { EnrolledStudentsPanel } from "./components/EnrolledStudentsPanel";
import { instructorCoursePath } from "./instructorCoursePath";

const studentViews = [
  { id: "roster", label: "Enrolled Students" },
  { id: "gradebook", label: "Gradebook" },
  { id: "progress", label: "Learning Progress" },
];

export function InstructorStudentsPage() {
  const { course } = useOutletContext();
  const [params] = useSearchParams();
  const requestedView = params.get("view");
  const view = requestedView === "gradebook" || requestedView === "progress" ? requestedView : "roster";
  const studentsPath = instructorCoursePath(course._id, "students");

  return (
    <div className="lms-page">
      <nav className="lms-toolbar-group instructor-student-views" aria-label="Student views">
        {studentViews.map(({ id, label }) => (
          <Link
            key={id}
            to={id === "roster" ? studentsPath : `${studentsPath}?view=${id}`}
            aria-current={id === view ? "page" : undefined}
            className={`lms-pill-tab ${id === view ? "active" : ""}`}
          >
            {label}
          </Link>
        ))}
      </nav>

      {view === "roster"
        ? <EnrolledStudentsPanel key={course._id} course={course} />
        : <InstructorMonitoringPage key={`${course._id}:${view}`} course={course} view={view} />}
    </div>
  );
}
