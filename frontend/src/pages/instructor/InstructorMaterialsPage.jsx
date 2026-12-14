import { useEffect, useState } from "react";
import { useLocation, useOutletContext, useSearchParams } from "react-router-dom";
import { Download, Edit3, ExternalLink, Plus, Search, Trash2 } from "lucide-react";
import { api } from "../../services/api";
import { CourseActivityList, CourseActivityRow } from "../../components/materials/CourseActivityList";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { Input } from "../../components/ui/Input";
import { LoadingSpinner } from "../../components/ui/LoadingSpinner";
import { Select } from "../../components/ui/Select";
import { courseActivityId, jumpToCourseActivity } from "../../utils/courseActivityAnchors";
import { externalMaterialUrl, openMaterialResource } from "../../utils/materialDownloads";
import { getMaterialTitle } from "../../utils/materialWeeks";
import { ConfirmDeleteModal } from "./components/ConfirmDeleteModal";
import { InstructorAssignmentRow, InstructorQuizRow } from "./components/InstructorActivityRows";
import { MaterialFormModal } from "./components/MaterialFormModal";
import { MaterialPreviewModal } from "./components/MaterialPreviewModal";
import { SuccessBanner } from "./components/SuccessBanner";

const activityTypes = ["materials", "assignments", "quizzes"];
const activityFilters = [
  { label: "All activities", value: "" },
  { label: "Materials", value: "materials" },
  { label: "Lecture Notes", value: "LectureNote" },
  { label: "Videos", value: "Video" },
  { label: "Attachments", value: "Attachment" },
  { label: "Assignments", value: "assignments" },
  { label: "Quizzes", value: "quizzes" },
];

export function InstructorMaterialsPage() {
  const { course, refreshCourse, courseActivities } = useOutletContext();
  const { results, loaded, retry } = courseActivities;
  const { hash, key } = useLocation();
  const [params, setParams] = useSearchParams();
  const [feedback, setFeedback] = useState("");
  const [formMaterial, setFormMaterial] = useState(undefined);
  const [previewMaterial, setPreviewMaterial] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [downloadingId, setDownloadingId] = useState(null);
  const [downloadError, setDownloadError] = useState(null);

  const query = params.get("q") ?? "";
  const search = query.trim().normalize("NFC").toLowerCase();
  const category = activityFilters.find(({ value }) => value === params.get("type"))?.value ?? "";
  const hasFilters = Boolean(search || category);
  const canManage = course.isActive !== false;
  const failed = activityTypes.filter((type) => results[type]?.error);

  const items = activityTypes.flatMap((type) => results[type]?.items ?? []).filter((item) => {
    if (category && item.activityType !== category && item.type !== category) return false;
    return !search || [item.title, item.description, item.fileName, course.courseCode]
      .some((value) => value?.normalize("NFC").toLowerCase().includes(search));
  });

  useEffect(() => {
    if (loaded && hash.startsWith("#course-")) jumpToCourseActivity(hash.slice(1));
  }, [loaded, hash, key]);

  function updateFilter(name, value) {
    const next = new URLSearchParams(params);
    if (value) next.set(name, value);
    else next.delete(name);
    setParams(next, { replace: true });
  }

  async function saveMaterial(payload, id) {
    const result = id ? await api.updateMaterial(id, payload) : await api.createMaterial(payload);
    setFeedback(result.message);
    refreshCourse();
  }

  async function deleteMaterial() {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError("");
    try {
      await api.deleteMaterial(deleteTarget._id);
      setFeedback(`Deleted "${deleteTarget.title}".`);
      setDeleteTarget(null);
      refreshCourse();
    } catch (error) {
      setDeleteError(error.message || "Failed to delete material.");
    } finally {
      setDeleting(false);
    }
  }

  async function download(material) {
    if (downloadingId) return;
    setDownloadingId(material._id);
    setDownloadError(null);
    try {
      await openMaterialResource(material, api.downloadInstructorMaterialBlob);
    } catch (error) {
      setDownloadError({ material, message: error.message || "Unable to open this material." });
    } finally {
      setDownloadingId(null);
    }
  }

  function renderActivity(item) {
    const id = courseActivityId(item);
    if (item.activityType === "assignments") return <InstructorAssignmentRow key={id} item={item} courseId={course._id} />;
    if (item.activityType === "quizzes") return <InstructorQuizRow key={id} item={item} courseId={course._id} />;

    const title = getMaterialTitle(item.title);
    const external = Boolean(externalMaterialUrl(item.fileUrl));
    return (
      <CourseActivityRow key={id} item={item} onOpen={() => { setPreviewMaterial(item); setDownloadError(null); }}>
        <span className="course-activity-actions">
          {item.fileUrl && (
            <Button
              variant="outline" size="sm" icon={external ? ExternalLink : Download}
              disabled={Boolean(downloadingId) && downloadingId !== item._id}
              loading={downloadingId === item._id}
              aria-label={`${external ? "Open" : "Download"} ${title}`}
              onClick={() => download(item)}
            >
              {external ? "Open" : "Download"}
            </Button>
          )}
          <Button variant="outline" size="sm" icon={Edit3} aria-label={`Edit ${title}`} title="Edit material" disabled={!canManage} onClick={() => setFormMaterial(item)} />
          <Button
            variant="danger" size="sm" icon={Trash2} aria-label={`Delete ${title}`} title="Delete material" disabled={!canManage}
            onClick={() => { setDeleteError(""); setDeleteTarget(item); }}
          />
        </span>
      </CourseActivityRow>
    );
  }

  return (
    <section className="course-activities instructor-course-activities" aria-label="Materials">
      <div className="course-activity-toolbar course-activity-toolbar--with-action">
        <Input type="search" icon={Search} aria-label="Search course content" placeholder="Search course content" value={query} maxLength={200} onChange={(event) => updateFilter("q", event.target.value)} />
        <Select aria-label="Filter course content by activity type" options={activityFilters} value={category} onChange={(event) => updateFilter("type", event.target.value)} />
        <Button variant="primary" size="md" icon={Plus} disabled={!canManage} onClick={() => setFormMaterial(null)}>Upload Material</Button>
      </div>

      <SuccessBanner message={feedback} onDismiss={() => setFeedback("")} />
      {downloadError && !previewMaterial && <ErrorBanner message={downloadError.message} onRetry={() => download(downloadError.material)} />}
      {!loaded && <LoadingSpinner message="Loading course content…" />}
      {failed.length > 0 && <ErrorBanner message={`Unable to load ${failed.join(", ")}.`} onRetry={retry} />}
      {loaded && !failed.length && !items.length && (
        <EmptyState
          title={hasFilters ? "No matching course content" : "No course content yet"}
          actionLabel={hasFilters ? "Clear filters" : undefined}
          onAction={hasFilters ? () => setParams({}, { replace: true }) : undefined}
        />
      )}
      {items.length > 0 && (
        <CourseActivityList key={JSON.stringify([search, category])} items={items} expanded={hasFilters} weekAnchors singular="activity" plural="activities">
          {renderActivity}
        </CourseActivityList>
      )}

      {formMaterial !== undefined && (
        <MaterialFormModal material={formMaterial} course={course} onClose={() => setFormMaterial(undefined)} onSave={saveMaterial} />
      )}
      <MaterialPreviewModal
        material={previewMaterial}
        onClose={() => { if (!downloadingId) setPreviewMaterial(null); }}
        onDownload={download}
        downloading={Boolean(downloadingId) && downloadingId === previewMaterial?._id}
        error={downloadError?.material._id === previewMaterial?._id ? downloadError?.message : undefined}
      />
      <ConfirmDeleteModal
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={deleteMaterial}
        title="Delete Learning Material"
        itemName={deleteTarget?.title}
        warningText="Students enrolled in this course will no longer be able to view or download this resource."
        loading={deleting}
        error={deleteError}
      />
    </section>
  );
}
