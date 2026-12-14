import { useId, useState } from "react";
import { ChevronRight, PanelLeft } from "lucide-react";
import { Breadcrumb } from "../ui/Breadcrumb";
import { getMaterialTitle, groupMaterialsByWeek } from "../../utils/materialWeeks";
import { courseActivityId, courseWeekId } from "../../utils/courseActivityAnchors";
import "./courseOutline.css";

export function CourseOutlineLayout({ breadcrumbs, outline, outlineTitle = "Course outline", outlineOpen, onToggleOutline, outlineDetails, renderHeading, children }) {
  const outlineId = useId();
  const toggleLabel = `${outlineOpen ? "Hide" : "Show"} ${outlineTitle.toLowerCase()}`;
  const hasSidebar = (outline && outlineOpen) || outlineDetails;
  const outlineToggle = outline && (
    <button
      type="button"
      className="course-outline-toggle"
      aria-controls={outlineId}
      aria-expanded={outlineOpen}
      aria-label={toggleLabel}
      title={outlineOpen || renderHeading ? toggleLabel : undefined}
      onClick={onToggleOutline}
    >
      <PanelLeft size={18} aria-hidden="true" />
      {!outlineOpen && !renderHeading && <span>{outlineTitle}</span>}
    </button>
  );
  const outlinePanel = outline && (
    <aside id={outlineId} className="course-outline-panel" hidden={!outlineOpen} aria-label={`${outlineTitle} panel`}>
      <div className="course-outline-heading">{outlineTitle}</div>
      <div className="course-outline-scroll">{outline}</div>
    </aside>
  );

  return (
    <div className={`course-outline-layout${hasSidebar ? " has-outline" : ""}`}>
      {(outline || breadcrumbs || renderHeading) && (
        <div className="course-outline-location">
          {renderHeading ? renderHeading(outlineToggle) : (
            <>
              {outlineToggle}
              <Breadcrumb items={breadcrumbs} />
            </>
          )}
        </div>
      )}
      {outlineDetails ? (
        <div className="course-outline-sidebar">
          {outlinePanel}
          {outlineDetails}
        </div>
      ) : outlinePanel}
      <div className="course-outline-content">{children}</div>
    </div>
  );
}

export function CourseOutline({ activities, loaded, failed, onRetry, renderActivity, renderGroupLink }) {
  const [collapsedGroups, setCollapsedGroups] = useState(() => new Set());
  const navId = useId();
  const groups = groupMaterialsByWeek(activities, "General");

  function toggleGroup(week) {
    setCollapsedGroups((current) => {
      const next = new Set(current);
      if (next.has(week)) next.delete(week);
      else next.add(week);
      return next;
    });
  }

  return (
    <nav className="course-outline-nav" aria-label="Course outline">
      <ul>
        {groups.map(({ week, label, items }) => {
          const expanded = !collapsedGroups.has(week);
          const id = courseWeekId(week);
          const groupId = `${navId}-${id}`;
          return (
            <li key={id}>
              <div className="course-outline-group">
                <button
                  type="button"
                  className={renderGroupLink ? "course-outline-disclosure" : "course-outline-group-button"}
                  aria-label={`${expanded ? "Collapse" : "Expand"} ${label}`}
                  aria-expanded={expanded}
                  aria-controls={groupId}
                  onClick={() => toggleGroup(week)}
                >
                  <ChevronRight size={16} aria-hidden="true" />
                  {!renderGroupLink && <span>{label}</span>}
                </button>
                {renderGroupLink?.(label, id)}
              </div>
              <ul id={groupId} className="course-outline-items" hidden={!expanded}>
                {items.map((item) => {
                  const activityId = courseActivityId(item);
                  return <li key={activityId}>{renderActivity(item, getMaterialTitle(item.title), activityId)}</li>;
                })}
              </ul>
            </li>
          );
        })}
      </ul>
      {!loaded && <p className="course-outline-empty">Loading activities…</p>}
      {loaded && !failed && !groups.length && <p className="course-outline-empty">No activities to show</p>}
      {failed && (
        <p className="course-outline-empty">
          Some activities could not be loaded. <button type="button" onClick={onRetry}>Retry</button>
        </p>
      )}
    </nav>
  );
}
