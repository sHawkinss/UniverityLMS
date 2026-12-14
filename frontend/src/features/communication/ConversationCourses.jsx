export function ConversationCourses({ courses, showNames = false }) {
  if (!courses?.length) return null;

  return (
    <span className="lms-chat-courses">
      {courses.map((course) => (
        <span key={course} className="lms-chat-course" title={showNames ? undefined : course}>
          {showNames ? course : course.split(" — ", 1)[0]}
        </span>
      ))}
    </span>
  );
}
