export function instructorCoursePath(courseId, section = "") {
  const coursePath = `/instructor/courses/${encodeURIComponent(courseId)}`;
  return section ? `${coursePath}/${section}` : coursePath;
}

export function instructorResourceCourseId(resource) {
  return resource?.courseId?._id ?? resource?.courseId;
}

export function requireInstructorResourceCourse(resource, courseId, resourceName) {
  if (String(instructorResourceCourseId(resource)) !== String(courseId)) {
    throw new Error(`This ${resourceName} does not belong to the selected course.`);
  }
}
