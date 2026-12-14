import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { api } from "../../services/api";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import Dialog from "../../components/ui/Dialog";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { LoadingSpinner } from "../../components/ui/LoadingSpinner";
import { Select } from "../../components/ui/Select";
import { getMaterialTitle } from "../../utils/materialWeeks";
import "./dashboard.css";

const pageSize = 5;
const defaultTimelinePeriod = "7-days";
const upcomingPeriods = {
  "7-days": { label: "Next 7 days", days: 7 },
  "30-days": { label: "Next 30 days", days: 30 },
  "3-months": { label: "Next 3 months", months: 3 },
  "6-months": { label: "Next 6 months", months: 6 },
};
const eventLabels = { assignment: "Assignment due", opens: "Quiz opens", closes: "Quiz closes" };
const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const dateTime = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });
const monthTitle = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric" });
const dayTitle = new Intl.DateTimeFormat("en-GB", { dateStyle: "full" });

function monthStart(date, offset = 0) {
  return new Date(date.getFullYear(), date.getMonth() + offset, 1);
}

function filterTimeline(events, period, now) {
  if (period === "all") return events;
  if (period === "overdue") {
    return events.filter(({ kind, status, date }) =>
      date < now && ((kind === "assignment" && status === "OVERDUE") || (kind === "closes" && status === "EXPIRED"))
    ).reverse();
  }

  const { days, months } = upcomingPeriods[period];
  const cutoff = new Date(now);
  if (days) {
    cutoff.setDate(now.getDate() + days);
  } else {
    const lastDay = new Date(now.getFullYear(), now.getMonth() + months + 1, 0).getDate();
    cutoff.setMonth(now.getMonth() + months, Math.min(now.getDate(), lastDay));
  }
  return events.filter(({ date }) => date >= now && date <= cutoff);
}

function dayKey(date) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function calendarWeeks(month) {
  const year = month.getFullYear();
  const monthIndex = month.getMonth();
  const firstDay = (month.getDay() + 6) % 7;
  const numDays = new Date(year, monthIndex + 1, 0).getDate();
  return Array.from({ length: Math.ceil((firstDay + numDays) / 7) }, (_, week) =>
    weekdays.map((_, weekday) => {
      const date = week * 7 + weekday - firstDay + 1;
      return date >= 1 && date <= numDays ? new Date(year, monthIndex, date) : null;
    }),
  );
}

function dashboardEvents(assignments, quizzes) {
  const events = [];

  function addEvent(item, kind, timestamp) {
    if (!timestamp) return;
    const date = new Date(timestamp);
    if (!Number.isFinite(date.getTime())) return;

    events.push({
      id: `${kind}-${item._id}`,
      href: `/student/${kind === "assignment" ? "assignments" : "quizzes"}/${item._id}`,
      title: getMaterialTitle(item.title),
      kind,
      date,
      status: item.status,
      course: item.courseId,
    });
  }

  assignments.forEach((assignment) => addEvent(assignment, "assignment", assignment.dueDate));
  quizzes.forEach((quiz) => {
    addEvent(quiz, "opens", quiz.startTime);
    addEvent(quiz, "closes", quiz.endTime);
  });
  return events.sort((first, second) => first.date - second.date);
}

function DashboardActivityList({ events, onPreview }) {
  return (
    <ul className="student-dashboard-activity-list">
      {events.map((event) => (
        <li key={event.id}>
          <div className="student-dashboard-activity-details">
            {onPreview ? (
              <button
                type="button"
                aria-haspopup="dialog"
                aria-label={`${event.title}, ${eventLabels[event.kind]}`}
                onClick={() => onPreview(event)}
              >
                {event.title}
              </button>
            ) : (
              <Link to={event.href} state={{ courseId: event.course?._id }}>{event.title}</Link>
            )}
            <div className="student-dashboard-activity-meta">
              <span>{eventLabels[event.kind]}</span>
              {event.course?.courseCode && <span>{event.course.courseCode}</span>}
            </div>
          </div>
          <div className="student-dashboard-activity-date">
            <time dateTime={event.date.toISOString()}>{dateTime.format(event.date)}</time>
            {event.status && <Badge variant={event.status} size="sm" showDot={false} />}
          </div>
        </li>
      ))}
    </ul>
  );
}

function CalendarActivityPreview({ event, onClose }) {
  const titleId = useId();
  const closeButton = useRef(null);
  const course = [event.course?.courseCode, event.course?.courseName].filter(Boolean).join(" · ");

  return (
    <Dialog aria-labelledby={titleId} onDismiss={onClose} initialFocusRef={closeButton} className="dialog student-calendar-preview">
      <header className="dialog-header">
        <h2 id={titleId}>{event.title}</h2>
        <button ref={closeButton} type="button" className="dialog-close" aria-label="Close activity preview" onClick={onClose}>
          <X size={18} aria-hidden="true" />
        </button>
      </header>
      <div className="dialog-body">
        <dl className="student-calendar-preview-details">
          <div>
            <dt>{eventLabels[event.kind]}</dt>
            <dd><time dateTime={event.date.toISOString()}>{dateTime.format(event.date)}</time></dd>
          </div>
          {course && <div><dt>Course</dt><dd>{course}</dd></div>}
          {event.status && (
            <div><dt>Status</dt><dd><Badge variant={event.status} size="sm" showDot={false} /></dd></div>
          )}
        </dl>
      </div>
      <footer className="dialog-actions">
        <Link className="lms-button lms-button--primary lms-button--md" to={event.href} state={{ courseId: event.course?._id }}>
          Go to activity
        </Link>
      </footer>
    </Dialog>
  );
}

function DashboardCalendar({ events, today }) {
  const [month, setMonth] = useState(() => monthStart(today));
  const [selectedDay, setSelectedDay] = useState(null);
  const [previewEvent, setPreviewEvent] = useState(null);
  const agendaHeading = useRef(null);
  const title = monthTitle.format(month);
  const todayKey = dayKey(today);
  const selectedKey = selectedDay ? dayKey(selectedDay) : "";
  const eventsByDay = new Map();
  for (const event of events) {
    const key = dayKey(event.date);
    if (!eventsByDay.has(key)) eventsByDay.set(key, []);
    eventsByDay.get(key).push(event);
  }
  const selectedEvents = eventsByDay.get(selectedKey) ?? [];

  useEffect(() => {
    if (selectedDay) agendaHeading.current?.focus();
  }, [selectedDay]);

  function changeMonth(nextMonth) {
    setMonth(nextMonth);
    setSelectedDay(null);
  }

  return (
    <section className="lms-panel student-dashboard-panel" aria-labelledby="student-calendar-title">
      <header className="student-dashboard-panel-heading">
        <h2 id="student-calendar-title">Calendar</h2>
        <div className="student-dashboard-controls">
          <Button variant="outline" size="sm" onClick={() => changeMonth(monthStart(today))}>Today</Button>
          <Button
            variant="outline"
            size="sm"
            icon={ChevronLeft}
            aria-label="Previous month"
            onClick={() => changeMonth(monthStart(month, -1))}
          />
          <span aria-live="polite" className="student-dashboard-month">{title}</span>
          <Button
            variant="outline"
            size="sm"
            icon={ChevronRight}
            aria-label="Next month"
            onClick={() => changeMonth(monthStart(month, 1))}
          />
        </div>
      </header>

      <table className="student-dashboard-calendar" aria-label={`Calendar for ${title}`}>
        <thead>
          <tr>
            {weekdays.map((day) => <th key={day} scope="col" aria-label={day}>{day.slice(0, 3)}</th>)}
          </tr>
        </thead>
        <tbody>
          {calendarWeeks(month).map((week) => (
            <tr key={dayKey(week.find(Boolean))}>
              {week.map((day, index) => {
                if (!day) return <td className="student-dashboard-calendar-blank" key={index} />;
                const key = dayKey(day);
                const dayEvents = eventsByDay.get(key) ?? [];
                const isToday = key === todayKey;
                const activityCount = `${dayEvents.length} ${dayEvents.length === 1 ? "activity" : "activities"}`;

                return (
                  <td key={index} className={key === selectedKey ? "student-dashboard-calendar-selected" : undefined}>
                    {dayEvents.length ? (
                      <button
                        type="button"
                        className="student-dashboard-day"
                        aria-current={isToday ? "date" : undefined}
                        aria-pressed={key === selectedKey}
                        aria-label={`${dayTitle.format(day)}, ${activityCount}`}
                        onClick={() => setSelectedDay(day)}
                      >
                        {day.getDate()}
                        <span className="student-dashboard-day-count" aria-hidden="true">{dayEvents.length}</span>
                      </button>
                    ) : (
                      <time className="student-dashboard-day" dateTime={key} aria-current={isToday ? "date" : undefined}>
                        {day.getDate()}
                      </time>
                    )}
                    {dayEvents.length > 0 && (
                      <ul className="student-dashboard-calendar-events">
                        {dayEvents.slice(0, 2).map((event) => (
                          <li key={event.id}>
                            <button
                              type="button"
                              className="student-dashboard-calendar-event"
                              aria-haspopup="dialog"
                              aria-label={`${event.title}, ${eventLabels[event.kind]}`}
                              title={`${eventLabels[event.kind]} · ${event.title}`}
                              data-kind={event.kind}
                              onClick={() => setPreviewEvent(event)}
                            >
                              <span>{event.title}</span>
                            </button>
                          </li>
                        ))}
                        {dayEvents.length > 2 && (
                          <li><button type="button" onClick={() => setSelectedDay(day)}>+{dayEvents.length - 2} more</button></li>
                        )}
                      </ul>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {selectedDay && (
        <div className="student-dashboard-agenda">
          <h3 ref={agendaHeading} tabIndex={-1}>{dayTitle.format(selectedDay)}</h3>
          {selectedEvents.length > 0 ? (
            <DashboardActivityList events={selectedEvents} onPreview={setPreviewEvent} />
          ) : (
            <p className="student-dashboard-empty">No scheduled activities on this day.</p>
          )}
        </div>
      )}
      {previewEvent && <CalendarActivityPreview event={previewEvent} onClose={() => setPreviewEvent(null)} />}
    </section>
  );
}

export function DashboardPage() {
  const [result, setResult] = useState(null);
  const [retry, setRetry] = useState(0);
  const [courseId, setCourseId] = useState("");
  const [period, setPeriod] = useState(defaultTimelinePeriod);
  const [visibleCount, setVisibleCount] = useState(pageSize);
  const today = new Date();

  useEffect(() => {
    let current = true;
    Promise.allSettled([api.getAssignments(), api.getQuizzes()]).then(([assignments, quizzes]) => {
      if (!current) return;
      const failed = [];
      if (assignments.status === "rejected") failed.push("assignments");
      if (quizzes.status === "rejected") failed.push("quizzes");
      setResult({
        retry,
        failed,
        events: dashboardEvents(assignments.value?.data ?? [], quizzes.value?.data ?? []),
      });
    });
    return () => { current = false; };
  }, [retry]);

  const currentResult = result?.retry === retry ? result : null;
  const events = currentResult?.events ?? [];
  const courses = new Map();
  for (const { course } of events) {
    if (course?._id) courses.set(course._id, course.courseName || course.courseCode || "Course");
  }
  const selectedCourse = courses.has(courseId) ? courseId : "";
  const filteredEvents = selectedCourse ? events.filter(({ course }) => course?._id === selectedCourse) : events;
  const timeline = filterTimeline(filteredEvents, period, today);
  const emptyMessage = {
    all: "No scheduled activities.",
    overdue: "No overdue activities.",
  }[period] ?? "No activities in this date range.";

  return (
    <div className="student-dashboard">
      <header className="student-page-heading">
        <h1>Dashboard</h1>
      </header>
      {!currentResult ? (
        <div className="lms-panel student-dashboard-panel"><LoadingSpinner message="Loading dashboard…" /></div>
      ) : (
        <>
          {currentResult.failed.length > 0 && (
            <ErrorBanner
              message={`Unable to load ${currentResult.failed.join(" and ")}.`}
              onRetry={() => setRetry((current) => current + 1)}
            />
          )}
          {currentResult.failed.length < 2 && (
            <>
              <section className="lms-panel student-dashboard-panel" aria-labelledby="student-timeline-title">
                <header className="student-dashboard-panel-heading">
                  <h2 id="student-timeline-title">Timeline</h2>
                  <div className="student-timeline-filters">
                    <Select
                      aria-label="Activity period"
                      value={period}
                      onChange={(event) => {
                        setPeriod(event.target.value);
                        setVisibleCount(pageSize);
                      }}
                    >
                      <option value="all">All</option>
                      <option value="overdue">Overdue</option>
                      <optgroup label="Date range">
                        {Object.entries(upcomingPeriods).map(([value, { label }]) => (
                          <option key={value} value={value}>{label}</option>
                        ))}
                      </optgroup>
                    </Select>
                    {courses.size > 0 && (
                      <Select
                        aria-label="Filter dashboard by course"
                        value={selectedCourse}
                        onChange={(event) => {
                          setCourseId(event.target.value);
                          setVisibleCount(pageSize);
                        }}
                        options={[
                          { value: "", label: "All courses" },
                          ...Array.from(courses, ([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label)),
                        ]}
                      />
                    )}
                  </div>
                </header>
                {timeline.length > 0 ? (
                  <DashboardActivityList events={timeline.slice(0, visibleCount)} />
                ) : (
                  <p className="student-dashboard-empty" role="status">{emptyMessage}</p>
                )}
                {visibleCount < timeline.length && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="student-dashboard-more"
                    onClick={() => setVisibleCount((current) => current + pageSize)}
                  >
                    Show more
                  </Button>
                )}
              </section>
              <DashboardCalendar events={filteredEvents} today={today} />
            </>
          )}
        </>
      )}
    </div>
  );
}
