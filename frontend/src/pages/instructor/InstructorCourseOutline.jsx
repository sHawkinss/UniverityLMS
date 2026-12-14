import { Link, useLocation, useMatch } from "react-router-dom";
import { CourseOutline } from "../../components/materials/CourseOutlineLayout";
import { instructorCoursePath } from "./instructorCoursePath";

export function InstructorCourseOutline({ courseId, courseActivities }) {
  const location = useLocation();
  const onCourseContent = Boolean(useMatch("/instructor/courses/:courseId/materials"));
  const contentPath = instructorCoursePath(courseId, "materials");
  const sources = Object.values(courseActivities.results);

  return (
    <CourseOutline
      activities={sources.flatMap(({ items }) => items ?? []).sort((a, b) => activityOrder[a.activityType] - activityOrder[b.activityType])}
      loaded={courseActivities.loaded}
      failed={sources.some(({ error }) => error)}
      onRetry={courseActivities.retry}
      renderGroupLink={(label, id) => <Link to={`${contentPath}#${id}`}>{label}</Link>}
      renderActivity={(item, title, activityId) => {
        const id = encodeURIComponent(item._id);
        const jump = onCourseContent || item.activityType === "materials";
        const section = item.activityType === "quizzes" ? `quizzes/${id}/edit` : `assignments/${id}`;
        const pathname = jump ? contentPath : instructorCoursePath(courseId, section);
        const hash = jump ? `#${activityId}` : "";
        const current = location.pathname === pathname && location.hash === hash;
        return <Link to={{ pathname, hash }} aria-current={current ? "location" : undefined}>{title}</Link>;
      }}
    />
  );
}

const activityOrder = { materials: 0, assignments: 1, quizzes: 2 };
