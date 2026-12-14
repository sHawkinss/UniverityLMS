import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { BookOpen, FileText, RefreshCw, Send, Sparkles } from "lucide-react";
import { api } from "../../services/api";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { LoadingSpinner } from "../../components/ui/LoadingSpinner";
import { Textarea } from "../../components/ui/Textarea";
import { getMaterialTitle } from "../../utils/materialWeeks";
import "./courseAssistant.css";

const MAX_QUESTION_CHARS = 4000;

function formatCitationLocatorText(citation) {
  if (Array.isArray(citation.locators) && citation.locators.length > 0) {
    return citation.locators.map((loc) => loc.label).join(", ");
  }
  if (!Array.isArray(citation.sourceSpans) || citation.sourceSpans.length === 0) {
    return "Source excerpt";
  }
  const seen = new Set();
  const labels = [];
  for (const span of citation.sourceSpans) {
    const unit =
      span.locatorType === "page"
        ? "Page"
        : span.locatorType === "slide"
          ? "Slide"
          : span.locatorType === "block"
            ? "Block"
            : "Section";
    const label = `${unit} ${span.locatorNumber}`;
    if (!seen.has(label)) {
      seen.add(label);
      labels.push(label);
    }
  }
  return labels.join(", ");
}

function formatAssistantError(error) {
  if (!error) return "Something went wrong. Please try again.";
  if (error.status === 403) {
    return error.message || "You do not have permission to use the AI assistant for this course.";
  }
  if (error.status === 409) {
    return error.data?.message || error.message || "Course materials changed while generating this answer. Please try again.";
  }
  if (error.status >= 500 || error.code === "AI_SERVICE_UNAVAILABLE") {
    return error.data?.message || "The AI course assistant is temporarily unavailable. Please try again.";
  }
  return error.message || "Unable to complete your request. Please try again.";
}

export function CourseAssistantPage() {
  const { courseId } = useParams();
  const [statusState, setStatusState] = useState({
    courseId: null,
    loading: true,
    error: null,
    data: null,
  });
  const [question, setQuestion] = useState("");
  const [validationError, setValidationError] = useState("");
  const [asking, setAsking] = useState(false);
  const [askError, setAskError] = useState(null);
  const [lastSubmittedQuestion, setLastSubmittedQuestion] = useState("");
  const [result, setResult] = useState(null);
  const [highlightedSourceId, setHighlightedSourceId] = useState(null);
  const askAbortRef = useRef(null);

  const loadStatus = useCallback(async (signal) => {
    setStatusState((prev) => ({
      courseId,
      loading: true,
      error: null,
      data: prev.courseId === courseId ? prev.data : null,
    }));
    try {
      const response = await api.getCourseAssistantStatus(courseId, { signal });
      if (!signal?.aborted) {
        setStatusState({
          courseId,
          loading: false,
          error: null,
          data: response.data,
        });
      }
    } catch (error) {
      if (signal?.aborted || error?.name === "AbortError") return;
      setStatusState({
        courseId,
        loading: false,
        error: formatAssistantError(error),
        data: null,
      });
    }
  }, [courseId]);

  useEffect(() => {
    const controller = new AbortController();
    setQuestion("");
    setValidationError("");
    setAsking(false);
    setAskError(null);
    setLastSubmittedQuestion("");
    setResult(null);
    setHighlightedSourceId(null);
    void loadStatus(controller.signal);

    return () => {
      controller.abort();
      askAbortRef.current?.abort();
    };
  }, [courseId, loadStatus]);

  async function submitQuestion(textToAsk) {
    const trimmed = String(textToAsk ?? "").trim();
    if (!trimmed) {
      setValidationError("Enter a question about your course materials.");
      return;
    }
    if (trimmed.length > MAX_QUESTION_CHARS) {
      setValidationError(`Questions must be at most ${MAX_QUESTION_CHARS} characters.`);
      return;
    }
    if (asking) return;

    askAbortRef.current?.abort();
    const controller = new AbortController();
    askAbortRef.current = controller;

    setValidationError("");
    setAskError(null);
    setAsking(true);
    setLastSubmittedQuestion(trimmed);
    setHighlightedSourceId(null);

    try {
      const response = await api.askCourseAssistant(courseId, trimmed, {
        signal: controller.signal,
      });
      if (!controller.signal.aborted) {
        setResult(response.data);
      }
    } catch (error) {
      if (controller.signal.aborted || error?.name === "AbortError") return;
      setAskError(error);
    } finally {
      if (!controller.signal.aborted) {
        setAsking(false);
      }
    }
  }

  function handleSubmit(event) {
    event.preventDefault();
    void submitQuestion(question);
  }

  function handleKeyDown(event) {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      void submitQuestion(question);
    }
  }

  function handleClear() {
    if (asking) return;
    setQuestion("");
    setValidationError("");
    setAskError(null);
    setResult(null);
    setHighlightedSourceId(null);
  }

  function focusCitation(sourceId) {
    setHighlightedSourceId(sourceId);
    const element = document.getElementById(`assistant-citation-${sourceId}`);
    if (element && typeof element.scrollIntoView === "function") {
      element.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }

  const assistantStatus = statusState.courseId === courseId ? statusState.data : null;
  const statusLoading = statusState.courseId !== courseId || statusState.loading;
  const statusError = statusState.courseId === courseId ? statusState.error : null;

  const indexedCount = assistantStatus?.indexedMaterialCount ?? 0;
  const pendingCount = assistantStatus?.pendingMaterialCount ?? 0;
  const courseAvailable = assistantStatus?.courseAvailable !== false;
  const indexedMaterials = assistantStatus?.indexedMaterials ?? [];
  const canAsk = Boolean(assistantStatus && courseAvailable && indexedCount > 0);

  return (
    <section className="lms-page course-assistant" aria-label="Course AI Assistant">
      <header className="course-assistant-header">
        <div className="course-assistant-heading">
          <h2>Course AI Assistant</h2>
          <p>
            Ask questions grounded in this course&apos;s indexed PDF, DOCX, and PPTX learning materials.
          </p>
        </div>

        {!statusLoading && !statusError && assistantStatus && (
          <div className="course-assistant-readiness">
            {!courseAvailable ? (
              <Badge variant="INACTIVE" size="sm" label="Course Inactive" showDot={false} />
            ) : indexedCount > 0 ? (
              <Badge
                variant="GRADED"
                size="sm"
                label={`${indexedCount} indexed ${indexedCount === 1 ? "material" : "materials"} ready`}
                showDot
              />
            ) : pendingCount > 0 ? (
              <Badge
                variant="PENDING"
                size="sm"
                label={`${pendingCount} ${pendingCount === 1 ? "material" : "materials"} indexing`}
                showDot
              />
            ) : (
              <Badge variant="DEFAULT" size="sm" label="No indexed materials" showDot={false} />
            )}

            <Button
              variant="outline"
              size="sm"
              icon={RefreshCw}
              disabled={asking}
              onClick={() => void loadStatus()}
            >
              Refresh status
            </Button>
          </div>
        )}
      </header>

      {statusLoading && !assistantStatus ? (
        <LoadingSpinner message="Checking indexed course materials…" />
      ) : statusError ? (
        <ErrorBanner message={statusError} onRetry={() => void loadStatus()} />
      ) : !courseAvailable ? (
        <EmptyState
          icon={BookOpen}
          title="Course assistant is unavailable"
          description="This course is currently inactive, so AI course questions are disabled."
        />
      ) : indexedCount === 0 ? (
        <EmptyState
          icon={Sparkles}
          title={pendingCount > 0 ? "Course materials are being indexed" : "No indexed course materials yet"}
          description={
            pendingCount > 0
              ? `${pendingCount} uploaded ${pendingCount === 1 ? "document is" : "documents are"} currently being processed for AI search. Check back in a moment.`
              : "Your instructor has not uploaded supported PDF, DOCX, or PPTX materials for AI assistance in this course yet."
          }
          actionLabel="Refresh status"
          onAction={() => void loadStatus()}
        />
      ) : (
        <>
          {indexedMaterials.length > 0 && (
            <details className="course-assistant-indexed-list">
              <summary>
                Searchable course materials ({indexedMaterials.length})
                {pendingCount > 0 ? ` — ${pendingCount} more indexing in progress` : ""}
              </summary>
              <ul>
                {indexedMaterials.map((item) => (
                  <li key={item.materialId}>
                    <FileText size={14} aria-hidden="true" />
                    <span>{getMaterialTitle(item.title)}</span>
                    {item.fileType && (
                      <span className="course-assistant-file-tag">{item.fileType}</span>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          )}

          <form className="course-assistant-form" onSubmit={handleSubmit} noValidate>
            <Textarea
              id="course-assistant-question"
              label="Your question"
              rows={3}
              maxLength={MAX_QUESTION_CHARS}
              placeholder="Ask a specific question about concepts, definitions, or examples from your course materials…"
              value={question}
              disabled={asking || !canAsk}
              error={validationError}
              onKeyDown={handleKeyDown}
              onChange={(event) => {
                setQuestion(event.target.value);
                if (validationError) setValidationError("");
              }}
            />

            <div className="course-assistant-form-footer">
              <p className="course-assistant-hint">
                Single-turn Q&amp;A grounded strictly in course materials ({question.length}/{MAX_QUESTION_CHARS} characters). Press Ctrl+Enter to submit.
              </p>

              <div className="course-assistant-actions">
                {(question || result || askError) && (
                  <Button variant="secondary" size="sm" onClick={handleClear} disabled={asking}>
                    Clear
                  </Button>
                )}
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  icon={Send}
                  loading={asking}
                  disabled={!canAsk}
                >
                  {asking ? "Generating answer…" : "Ask Assistant"}
                </Button>
              </div>
            </div>
          </form>

          {asking && (
            <div className="course-assistant-pending-panel" role="status" aria-live="polite">
              <LoadingSpinner message="Searching indexed course materials and generating grounded answer…" size={20} />
              <div className="course-assistant-skeleton-line course-assistant-skeleton-line--wide" />
              <div className="course-assistant-skeleton-line course-assistant-skeleton-line--mid" />
              <div className="course-assistant-skeleton-line course-assistant-skeleton-line--short" />
            </div>
          )}

          {askError && !asking && (
            <ErrorBanner
              message={formatAssistantError(askError)}
              onRetry={() => void submitQuestion(lastSubmittedQuestion || question)}
            />
          )}

          {result && !asking && !askError && (
            <div className="course-assistant-result" role="region" aria-label="Assistant response">
              {result.status === "no_indexed_materials" ? (
                <EmptyState
                  icon={BookOpen}
                  title="No indexed course materials available"
                  description="Course materials are not available for AI retrieval right now. Refresh status to check again."
                  actionLabel="Refresh status"
                  onAction={() => void loadStatus()}
                />
              ) : result.status === "insufficient_context" ? (
                <div className="course-assistant-insufficient">
                  <h3>Insufficient evidence in course materials</h3>
                  <p>
                    {result.reason === "empty_context"
                      ? "No relevant passages were found in the indexed materials for this course. Try rephrasing your question using terms from your lectures or slides."
                      : "The retrieved course excerpts did not contain enough information to answer this question reliably without guessing."}
                  </p>
                </div>
              ) : (
                <>
                  <div className="course-assistant-answer-section">
                    <h3 className="course-assistant-section-title">Grounded Answer</h3>
                    {Array.isArray(result.claims) && result.claims.length > 0 ? (
                      <div className="course-assistant-claims">
                        {result.claims.map((claim, index) => (
                          <p key={index} className="course-assistant-claim">
                            {claim.text}
                            {Array.isArray(claim.sourceIds) && claim.sourceIds.length > 0 && (
                              <span className="course-assistant-inline-markers">
                                {claim.sourceIds.map((sourceId) => (
                                  <button
                                    key={sourceId}
                                    type="button"
                                    className="course-assistant-source-chip"
                                    aria-label={`Jump to citation ${sourceId}`}
                                    onClick={() => focusCitation(sourceId)}
                                  >
                                    [{sourceId}]
                                  </button>
                                ))}
                              </span>
                            )}
                          </p>
                        ))}
                      </div>
                    ) : (
                      <p className="course-assistant-claim">{result.answer}</p>
                    )}
                  </div>

                  {Array.isArray(result.citations) && result.citations.length > 0 && (
                    <div className="course-assistant-citations">
                      <h3 className="course-assistant-section-title">
                        Sources &amp; Citations ({result.citations.length})
                      </h3>
                      <ol className="course-assistant-citation-list">
                        {result.citations.map((citation) => {
                          const isHighlighted = highlightedSourceId === citation.sourceId;
                          const displayTitle = getMaterialTitle(citation.materialTitle || citation.fileName);
                          const locatorText = formatCitationLocatorText(citation);
                          return (
                            <li
                              key={`${citation.sourceId}-${citation.materialId}-${citation.chunkIndex}`}
                              id={`assistant-citation-${citation.sourceId}`}
                              className={`course-assistant-citation-item${isHighlighted ? " is-highlighted" : ""}`}
                            >
                              <div className="course-assistant-citation-main">
                                <span className="course-assistant-citation-id">{citation.sourceId}</span>
                                <div className="course-assistant-citation-meta">
                                  <span className="course-assistant-citation-title">{displayTitle}</span>
                                  <div className="course-assistant-citation-locators">
                                    {citation.fileType && (
                                      <span className="course-assistant-file-tag">{citation.fileType}</span>
                                    )}
                                    <span>{locatorText}</span>
                                    {citation.fileName && citation.fileName !== displayTitle && (
                                      <span>({citation.fileName})</span>
                                    )}
                                  </div>
                                </div>
                              </div>

                              <Link
                                className="course-assistant-citation-link"
                                to={`/student/courses/${courseId}#course-activity-materials-${citation.materialId}`}
                              >
                                View material
                              </Link>
                            </li>
                          );
                        })}
                      </ol>
                    </div>
                  )}

                  <p className="course-assistant-meta-note">
                    Answers are generated solely from your enrolled course&apos;s indexed learning materials.
                  </p>
                </>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
