import { useState, useEffect } from "react";
import { useOutletContext } from "react-router-dom";
import { FileText, Plus, Search } from "lucide-react";
import { api } from "../../services/api";
import { CourseActivityList } from "../../components/materials/CourseActivityList";
import { Button } from "../../components/ui/Button";
import { Input } from "../../components/ui/Input";
import { Select } from "../../components/ui/Select";
import { LoadingSpinner } from "../../components/ui/LoadingSpinner";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { AssignmentFormModal } from "./components/AssignmentFormModal";
import { ConfirmDeleteModal } from "./components/ConfirmDeleteModal";
import { SuccessBanner } from "./components/SuccessBanner";
import { InstructorAssignmentRow } from "./components/InstructorActivityRows";

const statuses = [
  { value: "ALL", label: "All Assignments" },
  { value: "NEEDS_GRADING", label: "Needs Grading" },
  { value: "OPEN", label: "Open" },
  { value: "PAST_DUE", label: "Past Due" },
];

export const InstructorAssignmentsPage = () => {
  const { course, refreshCourse } = useOutletContext();
  const courseId = course._id;
  const [listResult, setListResult] = useState(null);
  const [listAttempt, setListAttempt] = useState(0);
  const [feedback, setFeedback] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const q = searchQuery.trim();
  const queryKey = JSON.stringify([courseId, statusFilter, q, listAttempt]);

  const [formModal, setFormModal] = useState({ open: false, assignment: null });
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const params = { courseId };
    if (statusFilter !== "ALL") params.status = statusFilter;
    if (q) params.q = q;
    api.getInstructorAssignments(params, { signal: controller.signal })
      .then(({ data }) => {
        if (!controller.signal.aborted) {
          const items = data.map((item) => ({ ...item, activityType: "assignments" }));
          setListResult({ queryKey, assignments: items });
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) setListResult({ queryKey, error });
      });
    return () => controller.abort();
  }, [courseId, statusFilter, q, queryKey]);

  const refreshAssignments = () => setListAttempt((current) => current + 1);

  const handleSaveAssignment = async (payload, assignmentId) => {
    const result = assignmentId
      ? await api.updateAssignment(assignmentId, payload)
      : await api.createAssignment(payload);
    setFeedback(result.message);
    refreshAssignments();
    refreshCourse();
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError("");
    try {
      await api.deleteAssignment(deleteTarget._id);
      setFeedback(`Deleted assignment "${deleteTarget.title}".`);
      setDeleteTarget(null);
      refreshAssignments();
      refreshCourse();
    } catch (error) {
      setDeleteError(error.message || "Failed to delete assignment.");
    } finally {
      setDeleting(false);
    }
  };

  const resetFilters = () => {
    setStatusFilter("ALL");
    setSearchQuery("");
  };

  const currentList = listResult?.queryKey === queryKey ? listResult : null;
  const assignments = currentList?.assignments ?? [];
  const error = currentList?.error;
  const loading = !currentList;
  const canCreate = course.isActive !== false;
  const hasFilters = Boolean(statusFilter !== "ALL" || q);
  const openNewAssignment = () => setFormModal({ open: true, assignment: null });

  return (
    <section className="course-activities instructor-course-activities" aria-label="Assignments">
      <div className="course-activity-toolbar course-activity-toolbar--with-action">
        <Input type="search" icon={Search} aria-label="Search assignments" placeholder="Search assignments" value={searchQuery} maxLength={200} onChange={(event) => setSearchQuery(event.target.value)} />
        <Select aria-label="Filter assignments by status" options={statuses} value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} />
        <Button variant="primary" size="md" icon={Plus} disabled={!canCreate} onClick={openNewAssignment}>Create Assignment</Button>
      </div>

      <SuccessBanner message={feedback} onDismiss={() => setFeedback("")} />

      {error ? (
        <ErrorBanner message={error.message || "Failed to load assignments."} onRetry={refreshAssignments} />
      ) : loading ? (
        <LoadingSpinner message="Loading assignments…" />
      ) : assignments.length === 0 ? (
        <EmptyState
          icon={FileText}
          title={hasFilters ? "No assignments matched your filters" : "No assignments created yet"}
          actionLabel={hasFilters ? "Clear filters" : undefined}
          onAction={hasFilters ? resetFilters : undefined}
        />
      ) : (
        <CourseActivityList key={JSON.stringify([q, statusFilter])} items={assignments} expanded={hasFilters} singular="assignment" plural="assignments">
          {(item) => (
            <InstructorAssignmentRow
              key={item._id}
              item={item}
              courseId={courseId}
              canManage={canCreate}
              onEdit={(assignment) => setFormModal({ open: true, assignment })}
              onDelete={(target) => { setDeleteError(""); setDeleteTarget(target); }}
            />
          )}
        </CourseActivityList>
      )}

      <AssignmentFormModal
        isOpen={formModal.open}
        onClose={() => setFormModal({ open: false, assignment: null })}
        assignment={formModal.assignment}
        course={course}
        onSave={handleSaveAssignment}
      />

      <ConfirmDeleteModal
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
        title="Delete Assignment"
        itemName={deleteTarget?.title}
        warningText="An assignment can only be deleted before students submit work."
        loading={deleting}
        error={deleteError}
      />
    </section>
  );
};
