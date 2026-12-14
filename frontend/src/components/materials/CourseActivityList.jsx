import { Link } from "react-router-dom";
import { FileUp, ListTodo } from "lucide-react";
import { WeekList } from "./MaterialList";
import { MaterialIcon } from "./MaterialIcon";
import { courseActivityId, courseWeekId } from "../../utils/courseActivityAnchors";
import { getMaterialTitle } from "../../utils/materialWeeks";
import "./courseActivities.css";

const activityTypes = {
  materials: { label: "Material" },
  assignments: { icon: FileUp, label: "Assignment" },
  quizzes: { icon: ListTodo, label: "Quiz" },
};

export function CourseActivityList({ items, expanded, singular, plural, weekAnchors = false, children }) {
  return (
    <WeekList
      items={items}
      byWeek
      expandAll={expanded}
      openFirstWeek
      getGroupId={weekAnchors ? courseWeekId : undefined}
      singular={singular}
      plural={plural}
      unassignedLabel="General"
    >
      {(weekItems) => <ul className="course-activity-list">{weekItems.map(children)}</ul>}
    </WeekList>
  );
}

export function CourseActivityRow({ item, to, linkState, onOpen, details, children }) {
  const { icon: Icon, label } = activityTypes[item.activityType];
  const title = getMaterialTitle(item.title);

  return (
    <li className="course-activity-row" id={courseActivityId(item)}>
      <div className="course-activity-icon" data-activity-type={item.activityType}>
        {item.activityType === "materials"
          ? <MaterialIcon material={item} />
          : <Icon size={25} strokeWidth={1.8} aria-hidden="true" />}
      </div>
      <div className="course-activity-name">
        <span>{label}</span>
        {to ? (
          <Link className="course-activity-title" to={to} state={linkState}>{title}</Link>
        ) : (
          <button type="button" className="course-activity-title" onClick={onOpen}>{title}</button>
        )}
        {details && <div className="course-activity-details">{details}</div>}
      </div>
      {children && <div className="course-activity-meta">{children}</div>}
    </li>
  );
}
