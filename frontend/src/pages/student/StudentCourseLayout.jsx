import { useContext, useEffect, useState } from "react";
import { Link, Outlet, useMatch } from "react-router-dom";
import { CourseOutline, CourseOutlineLayout } from "../../components/materials/CourseOutlineLayout";
import { CourseActivitiesContext, CourseOutlinePreferencesContext, courseActivitySources } from "./courseActivities";
import { jumpToCourseActivity } from "../../utils/courseActivityAnchors";
import { studentCoursePath } from "./studentCoursePath";

export function StudentCourseOutlinePreferences() {
  const [outlinePreferences, setOutlinePreferences] = useState({});
  return (
    <CourseOutlinePreferencesContext.Provider value={{ outlinePreferences, setOutlinePreferences }}>
      <Outlet />
    </CourseOutlinePreferencesContext.Provider>
  );
}

function StudentCourseOutline({ courseId, results, retryActivities, currentActivity }) {
  const onCourseContent = Boolean(useMatch("/student/courses/:courseId"));
  const coursePath = studentCoursePath(courseId);
  const activities = Object.keys(courseActivitySources).flatMap((type) => results[type]?.items ?? []);
  const loaded = Object.keys(courseActivitySources).every((type) => results[type]);
  const failed = Object.values(results).some(({ error }) => error);

  function jumpIfVisible(event, id) {
    if (!onCourseContent || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (jumpToCourseActivity(id)) event.preventDefault();
  }

  return (
    <CourseOutline
      activities={activities}
      loaded={loaded}
      failed={failed}
      onRetry={retryActivities}
      renderGroupLink={(label, id) => (
        <Link to={`${coursePath}#${id}`} onClick={(event) => jumpIfVisible(event, id)}>{label}</Link>
      )}
      renderActivity={(item, title, id) => {
        if (id === currentActivity) {
          return <span className="course-outline-current" aria-current="location">{title}</span>;
        }
        if (onCourseContent || item.activityType === "materials") {
          return (
            <Link to={`${coursePath}#${id}`} aria-label={`Jump to ${title}`} onClick={(event) => jumpIfVisible(event, id)}>
              {title}
            </Link>
          );
        }
        return <Link to={`/student/${item.activityType}/${item._id}`} state={{ courseId }}>{title}</Link>;
      }}
    />
  );
}

export function StudentCourseLayout({ courseId, breadcrumbs, currentActivity, startCollapsed = false, children }) {
  const [localOpen, setLocalOpen] = useState(() => !startCollapsed && (typeof window === "undefined" || window.innerWidth > 860));
  const preferences = useContext(CourseOutlinePreferencesContext);
  const rememberOutline = preferences && !startCollapsed;
  const outlineOpen = (rememberOutline ? preferences.outlinePreferences[courseId] : undefined) ?? localOpen;
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState(null);
  const results = result?.courseId === courseId && result?.retry === retry ? result.sources : {};

  useEffect(() => {
    if (!courseId) return;
    let current = true;

    function save(type, response) {
      if (!current) return;
      setResult((previous) => ({
        courseId,
        retry,
        sources: {
          ...(previous?.courseId === courseId && previous.retry === retry ? previous.sources : {}),
          [type]: response,
        },
      }));
    }

    for (const [type, load] of Object.entries(courseActivitySources)) {
      Promise.resolve().then(() => load(courseId))
        .then(({ course, data }) => save(type, { course, items: data.map((item) => ({ ...item, activityType: type })) }))
        .catch((error) => save(type, { error }));
    }
    return () => { current = false; };
  }, [courseId, retry]);

  const retryActivities = () => setRetry((current) => current + 1);

  function toggleOutline() {
    if (rememberOutline) {
      preferences.setOutlinePreferences((current) => ({ ...current, [courseId]: !outlineOpen }));
    } else {
      setLocalOpen((open) => !open);
    }
  }

  return (
    <CourseOutlineLayout
      breadcrumbs={breadcrumbs}
      outlineOpen={outlineOpen}
      onToggleOutline={toggleOutline}
      outline={courseId && (
        <StudentCourseOutline key={courseId} courseId={courseId} results={results} retryActivities={retryActivities} currentActivity={currentActivity} />
      )}
    >
      <CourseActivitiesContext.Provider value={{ results, retryActivities }}>
        {children}
      </CourseActivitiesContext.Provider>
    </CourseOutlineLayout>
  );
}
