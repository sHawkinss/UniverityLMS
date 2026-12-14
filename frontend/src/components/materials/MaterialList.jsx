import { ChevronRight } from "lucide-react";
import { groupMaterialsByWeek } from "../../utils/materialWeeks";
import "./materialList.css";

export function WeekViewToggle({ byWeek, onChange, allLabel = "All Materials" }) {
  return (
    <div className="material-view-toggle" role="group" aria-label="Group by teaching week">
      <button
        type="button"
        className={byWeek ? "lms-pill-tab" : "lms-pill-tab active"}
        aria-pressed={!byWeek}
        onClick={() => onChange(false)}
      >
        {allLabel}
      </button>
      <button
        type="button"
        className={byWeek ? "lms-pill-tab active" : "lms-pill-tab"}
        aria-pressed={byWeek}
        onClick={() => onChange(true)}
      >
        By Week
      </button>
    </div>
  );
}

export function WeekList({
  items, byWeek, expandAll, openFirstWeek = false, getGroupId,
  singular = "material", plural = "materials", unassignedHint, unassignedLabel = "Uncategorized", children,
}) {
  if (!byWeek) return children(items);
  const groups = groupMaterialsByWeek(items, unassignedLabel);
  const firstWeek = groups.find(({ week }) => week !== null)?.week;
  return (
    <div className="material-week-list">
      {unassignedHint && firstWeek === undefined && <p className="week-assignment-hint">{unassignedHint}</p>}
      {groups.map(({ week, label, items }, index) => (
        <details
          className="material-week-group"
          key={week ?? "uncategorized"}
          id={getGroupId?.(week)}
          open={expandAll || index === 0 || (openFirstWeek && week === firstWeek)}
        >
          <summary>
            <ChevronRight size={16} aria-hidden="true" />
            <span>{label}</span>
            <span className="material-week-count">
              {items.length} {items.length === 1 ? singular : plural}
            </span>
          </summary>
          {children(items)}
        </details>
      ))}
    </div>
  );
}
