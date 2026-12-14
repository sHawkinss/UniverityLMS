import { useContext, useEffect, useState } from "react";
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom";
import { Download, ExternalLink, Search } from "lucide-react";
import { api } from "../../services/api";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Input } from "../../components/ui/Input";
import { Select } from "../../components/ui/Select";
import { LoadingSpinner } from "../../components/ui/LoadingSpinner";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { CourseActivityList, CourseActivityRow } from "../../components/materials/CourseActivityList";
import { externalMaterialUrl, openMaterialResource } from "../../utils/materialDownloads";
import { getMaterialTitle } from "../../utils/materialWeeks";
import { StudentMaterialDialog } from "./StudentMaterialDialog";
import { CourseActivitiesContext } from "./courseActivities";
import { courseActivityId, jumpToCourseActivity } from "../../utils/courseActivityAnchors";

const views = {
  content: { sources: ["materials", "assignments", "quizzes"], label: "course content", singular: "activity", plural: "activities" },
  assignments: {
    sources: ["assignments"], label: "assignments", singular: "assignment", plural: "assignments",
    statuses: [["PENDING", "Not submitted"], ["OVERDUE", "Past due"], ["SUBMITTED", "Submitted"], ["GRADED", "Graded"]],
  },
  quizzes: {
    sources: ["quizzes"], label: "quizzes", singular: "quiz", plural: "quizzes",
    statuses: [["UPCOMING", "Upcoming"], ["AVAILABLE", "Available"], ["IN_PROGRESS", "In progress"], ["COMPLETED", "Completed"], ["EXPIRED", "Closed"]],
  },
};

const dateTime = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });

function ActivityRow({ item, courseId, preview, download, downloading }) {
  const title = getMaterialTitle(item.title);
  const isMaterial = item.activityType === "materials";
  const isAssignment = item.activityType === "assignments";
  const external = isMaterial && Boolean(externalMaterialUrl(item.fileUrl));
  const resultPath = item.status === "COMPLETED" && item.attemptId
    ? `/student/quiz-attempts/${item.attemptId}/result`
    : null;
  const detailsPath = `/student/${item.activityType}/${item._id}`;

  return (
    <CourseActivityRow
      item={item}
      to={isMaterial ? undefined : detailsPath}
      linkState={{ courseId }}
      onOpen={isMaterial ? () => preview(item) : undefined}
    >
      {isAssignment && item.dueDate && <time dateTime={item.dueDate}>Due {dateTime.format(new Date(item.dueDate))}</time>}
      {isAssignment && item.status === "GRADED" && item.submission?.grade != null && (
        <span>{item.submission.grade} / {item.maxScore} pts</span>
      )}
      {item.activityType === "quizzes" && item.status === "UPCOMING" && item.startTime && (
        <time dateTime={item.startTime}>Opens {dateTime.format(new Date(item.startTime))}</time>
      )}
      {item.activityType === "quizzes" && ["AVAILABLE", "IN_PROGRESS"].includes(item.status) && item.endTime && (
        <time dateTime={item.endTime}>Closes {dateTime.format(new Date(item.endTime))}</time>
      )}
      {!isMaterial && item.status && <Badge variant={item.status} size="sm" showDot={false} />}
      {isMaterial && (
        <Button
          variant="outline"
          size="sm"
          icon={external ? ExternalLink : Download}
          disabled={Boolean(downloading) && downloading !== item._id}
          loading={downloading === item._id}
          aria-label={`${external ? "Open" : "Download"} ${title}`}
          onClick={() => download(item)}
        >
          {external ? "Open" : "Download"}
        </Button>
      )}
      {resultPath && <Link to={resultPath} state={{ courseId }} className="course-activity-result-link">View result</Link>}
    </CourseActivityRow>
  );
}

export function CourseActivitiesPage({ view }) {
  const { courseId } = useParams();
  const { results, retryActivities } = useContext(CourseActivitiesContext);
  const { hash } = useLocation();
  const [params, setParams] = useSearchParams();
  const [material, setMaterial] = useState(null);
  const [downloading, setDownloading] = useState(null);
  const [downloadError, setDownloadError] = useState(null);
  const config = views[view];
  const query = params.get("q") ?? "";
  const search = query.trim().normalize("NFC").toLowerCase();
  const status = config.statuses?.find(([value]) => value === params.get("status"))?.[0] ?? "";
  const hasFilters = Boolean(search || status);

  const loaded = config.sources.every((type) => results[type]);
  const failed = config.sources.filter((type) => results[type]?.error);
  const items = config.sources.flatMap((type) => results[type]?.items ?? []).filter((item) => {
    if (status && item.status !== status) return false;
    return !search || (item.title ?? "").normalize("NFC").toLowerCase().includes(search)
      || (item.description ?? "").normalize("NFC").toLowerCase().includes(search);
  });

  useEffect(() => {
    if (view === "content" && loaded && hash.startsWith("#course-")) {
      jumpToCourseActivity(hash.slice(1));
    }
  }, [view, loaded, hash]);

  function updateFilter(key, value) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  }

  async function download(item) {
    if (downloading) return;
    setDownloading(item._id);
    setDownloadError(null);
    try {
      await openMaterialResource(item, api.downloadMaterialBlob);
    } catch (error) {
      setDownloadError({ item, message: error.message || "Unable to open this material." });
    } finally {
      setDownloading(null);
    }
  }

  return (
    <section className="course-activities" aria-label={config.label}>
      <div className="student-course-toolbar">
        <Input
          type="search"
          icon={Search}
          aria-label={`Search ${config.label}`}
          placeholder={`Search ${config.label}`}
          value={query}
          onChange={(event) => updateFilter("q", event.target.value)}
        />
        {config.statuses && (
          <Select aria-label="Filter by status" value={status} onChange={(event) => updateFilter("status", event.target.value)}>
            <option value="">All statuses</option>
            {config.statuses.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Select>
        )}
      </div>

      {downloadError && !material && (
        <ErrorBanner message={downloadError.message} onRetry={() => download(downloadError.item)} />
      )}
      {!loaded && <LoadingSpinner message={`Loading ${config.label}…`} />}
      {failed.length > 0 && (
        <ErrorBanner message={`Unable to load ${failed.join(", ")}.`} onRetry={retryActivities} />
      )}
      {loaded && failed.length === 0 && items.length === 0 && (
        <EmptyState
          title={hasFilters ? `No matching ${config.label}` : `No ${config.label} yet`}
          actionLabel={hasFilters ? "Clear filters" : undefined}
          onAction={() => setParams({}, { replace: true })}
        />
      )}
      {items.length > 0 && (
        <CourseActivityList
          key={JSON.stringify([search, status])}
          items={items}
          expanded={hasFilters}
          weekAnchors={view === "content"}
          singular={config.singular}
          plural={config.plural}
        >
          {(item) => (
            <ActivityRow
              key={courseActivityId(item)}
              item={item}
              courseId={courseId}
              preview={(item) => { setDownloadError(null); setMaterial(item); }}
              download={download}
              downloading={downloading}
            />
          )}
        </CourseActivityList>
      )}

      {material && (
        <StudentMaterialDialog
          material={material}
          title={getMaterialTitle(material.title)}
          onClose={() => setMaterial(null)}
          onDownload={() => download(material)}
          downloading={downloading === material._id}
          downloadError={downloadError?.item._id === material._id ? downloadError.message : ""}
        />
      )}
    </section>
  );
}
