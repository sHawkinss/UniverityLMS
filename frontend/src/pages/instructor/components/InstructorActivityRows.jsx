import { Link } from "react-router-dom";
import { Edit3, Trash2 } from "lucide-react";
import { CourseActivityRow } from "../../../components/materials/CourseActivityList";
import { Badge } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import { getMaterialTitle } from "../../../utils/materialWeeks";
import { instructorCoursePath } from "../instructorCoursePath";
import { formatDateTime } from "./formatters";

export function InstructorAssignmentRow({ item, courseId, canManage, onEdit, onDelete }) {
  const title = getMaterialTitle(item.title);
  const submissions = item.submissionCount ?? 0;
  const path = instructorCoursePath(courseId, `assignments/${encodeURIComponent(item._id)}`);

  return (
    <CourseActivityRow
      item={item}
      to={path}
      details={
        <>
          {item.dueDate && <time dateTime={item.dueDate}>Due {formatDateTime(item.dueDate)}</time>}
          <span>{submissions} / {item.enrolledCount ?? 0} submitted</span>
          <span>{item.maxScore ?? 10} pts</span>
          {item.ungradedCount > 0 ? (
            <Badge variant="PENDING" label={`${item.ungradedCount} ungraded`} size="sm" showDot={false} />
          ) : submissions > 0 && (
            <Badge variant="GRADED" label="All graded" size="sm" showDot={false} />
          )}
        </>
      }
    >
      {onEdit && (
        <span className="course-activity-actions">
          <Button variant="outline" size="sm" icon={Edit3} aria-label={`Edit ${title}`} title="Edit assignment" disabled={!canManage} onClick={() => onEdit(item)} />
          <Button
            variant="danger"
            size="sm"
            icon={Trash2}
            aria-label={`Delete ${title}`}
            title={submissions > 0 ? "Assignments with submissions cannot be deleted." : "Delete assignment"}
            disabled={!canManage || submissions > 0}
            onClick={() => onDelete(item)}
          />
        </span>
      )}
    </CourseActivityRow>
  );
}

export function InstructorQuizRow({ item, courseId, canManage, onDelete, showFullSchedule = false }) {
  const title = getMaterialTitle(item.title);
  const path = instructorCoursePath(courseId, `quizzes/${encodeURIComponent(item._id)}`);
  const upcoming = item.computedStatus === "UPCOMING";
  const showStart = item.startTime && (showFullSchedule || upcoming);
  const showEnd = item.endTime && (showFullSchedule || !upcoming);

  return (
    <CourseActivityRow
      item={item}
      to={`${path}/edit`}
      details={
        <>
          {showStart && (
            <time dateTime={item.startTime}>
              {upcoming ? "Opens" : "Opened"} {formatDateTime(item.startTime)}
            </time>
          )}
          {showEnd && (
            <time dateTime={item.endTime}>
              {item.computedStatus === "EXPIRED" ? "Closed" : "Closes"} {formatDateTime(item.endTime)}
            </time>
          )}
          <span>{item.timeLimit} mins limit</span>
          <span>{item.questionCount} questions</span>
          <span>{item.maxScore ?? 10} pts</span>
          {item.computedStatus && <Badge variant={item.computedStatus} size="sm" showDot={false} />}
          {onDelete && (
            <>
              <span>{item.attemptCount ?? 0} submitted</span>
              {item.avgScore != null && <span>Avg. {item.avgScore} / {item.maxScore ?? 10}</span>}
            </>
          )}
        </>
      }
    >
      <span className="course-activity-actions">
        <Link className="lms-button lms-button--outline lms-button--sm" to={`${path}/results`}>Results</Link>
        {onDelete && (
          <Button
            variant="danger"
            size="sm"
            icon={Trash2}
            aria-label={`Delete ${title}`}
            title={item.hasAttempts ? "A quiz with attempts cannot be deleted." : "Delete quiz"}
            disabled={!canManage || item.hasAttempts}
            onClick={() => onDelete(item)}
          />
        )}
      </span>
    </CourseActivityRow>
  );
}
