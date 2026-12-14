export function studentCoursePath(courseId, section) {
  if (!courseId) return section ? `/student/${section}` : "/student/courses";
  const coursePath = `/student/courses/${encodeURIComponent(courseId)}`;
  return section ? `${coursePath}/${section}` : coursePath;
}
