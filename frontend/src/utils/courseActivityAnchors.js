export function courseWeekId(week) {
  return `course-week-${week ?? "general"}`;
}

export function courseActivityId({ activityType, _id }) {
  return `course-activity-${activityType}-${encodeURIComponent(_id)}`;
}

export function jumpToCourseActivity(id) {
  const target = document.getElementById(id);
  const group = target?.closest("details");
  if (!group) return false;

  group.open = true;
  const control = target.querySelector(target === group ? "summary" : ".course-activity-title");
  control?.focus({ preventScroll: true });
  target.scrollIntoView?.({ block: "nearest" });
  return true;
}
