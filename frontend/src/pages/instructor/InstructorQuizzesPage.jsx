import { useState, useEffect } from "react";
import { Link, useLocation, useOutletContext } from "react-router-dom";
import { HelpCircle, Plus, Search } from "lucide-react";
import { api } from "../../services/api";
import { CourseActivityList } from "../../components/materials/CourseActivityList";
import { Button } from "../../components/ui/Button";
import { Input } from "../../components/ui/Input";
import { Select } from "../../components/ui/Select";
import { LoadingSpinner } from "../../components/ui/LoadingSpinner";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { ConfirmDeleteModal } from "./components/ConfirmDeleteModal";
import { SuccessBanner } from "./components/SuccessBanner";
import { instructorCoursePath } from "./instructorCoursePath";
import { InstructorQuizRow } from "./components/InstructorActivityRows";

const statuses = [
  { value: "ALL", label: "All Quizzes" },
  { value: "AVAILABLE", label: "Available" },
  { value: "UPCOMING", label: "Upcoming" },
  { value: "EXPIRED", label: "Closed" },
];

export const InstructorQuizzesPage = () => {
  const { course, refreshCourse } = useOutletContext();
  const courseId = course._id;
  const location = useLocation();
  const [listResult, setListResult] = useState(null);
  const [listAttempt, setListAttempt] = useState(0);
  const [feedback, setFeedback] = useState(location.state?.quizMessage || "");

  const [statusFilter, setStatusFilter] = useState("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const q = searchQuery.trim();
  const queryKey = JSON.stringify([courseId, statusFilter, q, listAttempt]);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const params = { courseId };
    if (statusFilter !== "ALL") params.status = statusFilter;
    if (q) params.q = q;
    api.getInstructorQuizzes(params, { signal: controller.signal })
      .then(({ data }) => {
        if (!controller.signal.aborted) {
          const items = data.map((item) => ({ ...item, activityType: "quizzes" }));
          setListResult({ queryKey, quizzes: items });
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) setListResult({ queryKey, error });
      });
    return () => controller.abort();
  }, [courseId, statusFilter, q, queryKey]);

  const refreshQuizzes = () => setListAttempt((current) => current + 1);

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError("");
    try {
      await api.deleteQuiz(deleteTarget._id);
      setFeedback(`Deleted quiz "${deleteTarget.title}".`);
      setDeleteTarget(null);
      refreshQuizzes();
      refreshCourse();
    } catch (error) {
      setDeleteError(error.message || "Failed to delete quiz.");
      if (error.code === "QUIZ_HAS_ATTEMPTS") refreshQuizzes();
    } finally {
      setDeleting(false);
    }
  };

  const resetFilters = () => {
    setStatusFilter("ALL");
    setSearchQuery("");
  };

  const currentList = listResult?.queryKey === queryKey ? listResult : null;
  const quizzes = currentList?.quizzes ?? [];
  const error = currentList?.error;
  const loading = !currentList;
  const canCreate = course.isActive !== false;
  const hasFilters = Boolean(statusFilter !== "ALL" || q);

  return (
    <section className="course-activities instructor-course-activities" aria-label="Quizzes">
      <div className="course-activity-toolbar course-activity-toolbar--with-action">
        <Input type="search" icon={Search} aria-label="Search quizzes" placeholder="Search quizzes" value={searchQuery} maxLength={200} onChange={(event) => setSearchQuery(event.target.value)} />
        <Select aria-label="Filter quizzes by status" options={statuses} value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} />
        {canCreate ? (
          <Link to={instructorCoursePath(courseId, "quizzes/new")} className="lms-button lms-button--primary lms-button--md">
            <Plus size={15} aria-hidden="true" /> Create Quiz
          </Link>
        ) : (
          <Button variant="primary" size="md" icon={Plus} disabled>Create Quiz</Button>
        )}
      </div>

      <SuccessBanner message={feedback} onDismiss={() => setFeedback("")} />

      {error ? (
        <ErrorBanner message={error.message || "Failed to load quizzes."} onRetry={refreshQuizzes} />
      ) : loading ? (
        <LoadingSpinner message="Loading quizzes…" />
      ) : quizzes.length === 0 ? (
        <EmptyState
          icon={HelpCircle}
          title={hasFilters ? "No quizzes matched your filters" : "No quizzes created yet"}
          actionLabel={hasFilters ? "Clear filters" : undefined}
          onAction={hasFilters ? resetFilters : undefined}
        />
      ) : (
        <CourseActivityList key={JSON.stringify([q, statusFilter])} items={quizzes} expanded={hasFilters} singular="quiz" plural="quizzes">
          {(item) => (
            <InstructorQuizRow
              key={item._id}
              item={item}
              courseId={courseId}
              canManage={canCreate}
              showFullSchedule
              onDelete={(target) => { setDeleteError(""); setDeleteTarget(target); }}
            />
          )}
        </CourseActivityList>
      )}

      <ConfirmDeleteModal
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
        title="Delete Quiz"
        itemName={deleteTarget?.title}
        warningText="A quiz can only be deleted before students start an attempt."
        loading={deleting}
        error={deleteError}
      />
    </section>
  );
};
