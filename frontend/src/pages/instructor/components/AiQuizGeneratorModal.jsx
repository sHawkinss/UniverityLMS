import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  FileText,
  RefreshCw,
  Sparkles,
  Trash2,
} from "lucide-react";
import { api } from "../../../services/api";
import { getMaterialTitle } from "../../../utils/materialWeeks";
import { Badge } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import { EmptyState } from "../../../components/ui/EmptyState";
import { ErrorBanner } from "../../../components/ui/ErrorBanner";
import { Input } from "../../../components/ui/Input";
import { LoadingSpinner } from "../../../components/ui/LoadingSpinner";
import { Modal } from "../../../components/ui/Modal";
import { Select } from "../../../components/ui/Select";
import { Textarea } from "../../../components/ui/Textarea";
import "./aiQuizGenerator.css";

const DIFFICULTY_OPTIONS = [
  { value: "easy", label: "Easy" },
  { value: "medium", label: "Medium" },
  { value: "hard", label: "Hard" },
  { value: "mixed", label: "Mixed" },
];

const LANGUAGE_OPTIONS = [
  { value: "en", label: "English" },
  { value: "vi", label: "Vietnamese" },
];

const DIFFICULTY_BADGE_MAP = {
  easy: { variant: "ACTIVE", label: "Easy" },
  medium: { variant: "IN_PROGRESS", label: "Medium" },
  hard: { variant: "OVERDUE", label: "Hard" },
};

const INELIGIBLE_STATUS_LABELS = {
  pending: "Queued for indexing",
  processing: "Indexing in progress",
  failed: "Indexing failed",
  unsupported: "Unsupported format",
  outdated: "Needs re-indexing",
  not_indexed: "Not indexed",
};

function formatLocatorText(citation) {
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

function formatGenerationError(error) {
  if (!error) return "Unable to generate quiz questions. Please try again.";
  if (error.code === "AI_SERVICE_TIMEOUT" || error.status === 504) {
    return (
      error.data?.message ||
      "Quiz generation timed out. Try requesting fewer questions or retry in a moment."
    );
  }
  if (error.code === "RATE_LIMITED" || error.status === 429) {
    return (
      error.data?.message ||
      "Too many generation requests. Please wait a few minutes before retrying."
    );
  }
  if (error.status === 409) {
    return (
      error.data?.message ||
      error.message ||
      "Course materials changed or are not ready for generation. Refresh materials and try again."
    );
  }
  if (error.status === 403) {
    return (
      error.data?.message ||
      error.message ||
      "You do not have permission to generate questions for this course."
    );
  }
  if (error.status >= 500 || error.code === "AI_SERVICE_UNAVAILABLE") {
    return (
      error.data?.message ||
      "The AI quiz generator is temporarily unavailable. Please try again later."
    );
  }
  return error.data?.message || error.message || "Unable to complete quiz generation.";
}

export function AiQuizGeneratorModal({
  isOpen,
  onClose,
  courseId,
  courseName,
  onAddQuestions,
}) {
  const [view, setView] = useState("configure");

  // Material scope state
  const [materialsLoading, setMaterialsLoading] = useState(false);
  const [materialsError, setMaterialsError] = useState("");
  const [materialScope, setMaterialScope] = useState(null);
  const [selectedMaterialIds, setSelectedMaterialIds] = useState([]);

  // Configuration form state
  const [numQuestions, setNumQuestions] = useState("5");
  const [difficulty, setDifficulty] = useState("medium");
  const [language, setLanguage] = useState("en");
  const [topic, setTopic] = useState("");
  const [configErrors, setConfigErrors] = useState({});

  // Generation request state
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState("");
  const [draftResult, setDraftResult] = useState(null);
  const [draftQuestions, setDraftQuestions] = useState([]);
  const [draftErrors, setDraftErrors] = useState({});

  const materialAbortRef = useRef(null);
  const generateAbortRef = useRef(null);

  const loadMaterials = useCallback(async () => {
    materialAbortRef.current?.abort();
    const controller = new AbortController();
    materialAbortRef.current = controller;

    setMaterialsLoading(true);
    setMaterialsError("");
    try {
      const response = await api.getInstructorQuizAiMaterials(courseId, {
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      const scopeData = response?.data ?? null;
      setMaterialScope(scopeData);
      const eligibleIds = (scopeData?.eligibleMaterials ?? []).map((item) => item.materialId);
      setSelectedMaterialIds((prev) => {
        const stillValid = prev.filter((id) => eligibleIds.includes(id));
        if (stillValid.length > 0) return stillValid;
        return eligibleIds.length === 1 ? [eligibleIds[0]] : eligibleIds;
      });
    } catch (error) {
      if (controller.signal.aborted || error?.name === "AbortError") return;
      setMaterialsError(formatGenerationError(error));
    } finally {
      if (!controller.signal.aborted) {
        setMaterialsLoading(false);
      }
    }
  }, [courseId]);

  useEffect(() => {
    if (!isOpen) {
      materialAbortRef.current?.abort();
      generateAbortRef.current?.abort();
      return undefined;
    }
    setView("configure");
    setConfigErrors({});
    setGenerateError("");
    setDraftErrors({});
    void loadMaterials();

    return () => {
      materialAbortRef.current?.abort();
      generateAbortRef.current?.abort();
    };
  }, [isOpen, loadMaterials]);

  const eligibleMaterials = useMemo(
    () => materialScope?.eligibleMaterials ?? [],
    [materialScope]
  );
  const ineligibleMaterials = useMemo(
    () => materialScope?.ineligibleMaterials ?? [],
    [materialScope]
  );

  const toggleMaterial = (materialId) => {
    setSelectedMaterialIds((prev) =>
      prev.includes(materialId)
        ? prev.filter((id) => id !== materialId)
        : [...prev, materialId]
    );
    if (configErrors.materialIds) {
      setConfigErrors((prev) => ({ ...prev, materialIds: "" }));
    }
  };

  const selectAllMaterials = () => {
    setSelectedMaterialIds(eligibleMaterials.map((item) => item.materialId));
    if (configErrors.materialIds) {
      setConfigErrors((prev) => ({ ...prev, materialIds: "" }));
    }
  };

  const clearMaterialSelection = () => {
    setSelectedMaterialIds([]);
  };

  const validateConfiguration = () => {
    const errors = {};
    if (selectedMaterialIds.length === 0) {
      errors.materialIds = "Select at least one indexed course material.";
    }
    const parsedCount = Number(numQuestions);
    if (!Number.isInteger(parsedCount) || parsedCount < 1 || parsedCount > 20) {
      errors.numQuestions = "Enter a whole number between 1 and 20.";
    }
    if (topic.trim().length > 500) {
      errors.topic = "Topic must be at most 500 characters.";
    }
    setConfigErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleGenerate = async () => {
    if (generating) return;
    setGenerateError("");
    if (!validateConfiguration()) return;

    generateAbortRef.current?.abort();
    const controller = new AbortController();
    generateAbortRef.current = controller;

    setGenerating(true);
    try {
      const response = await api.generateInstructorQuizWithAi(
        courseId,
        {
          materialIds: selectedMaterialIds,
          numQuestions: Number(numQuestions),
          difficulty,
          topic: topic.trim() || null,
          language,
        },
        { signal: controller.signal }
      );
      if (controller.signal.aborted) return;

      const data = response?.data ?? {};
      const mappedDrafts = (data.questions ?? []).map((item, idx) => ({
        draftId: item.draftId || `ai-draft-${idx + 1}`,
        selected: true,
        type: "single_choice",
        prompt: item.prompt ?? "",
        points: item.points ?? 2,
        correctOptionId: item.correctOptionId ?? "A",
        explanation: item.explanation ?? "",
        difficulty: item.difficulty ?? "medium",
        options: (item.options ?? []).map((opt) => ({
          id: opt.id,
          text: opt.text ?? "",
        })),
        citations: item.citations ?? [],
      }));

      setDraftResult(data);
      setDraftQuestions(mappedDrafts);
      setDraftErrors({});
      setView("preview");
    } catch (error) {
      if (controller.signal.aborted || error?.name === "AbortError") return;
      setGenerateError(formatGenerationError(error));
      if (error.status === 409) {
        void loadMaterials();
      }
    } finally {
      if (!controller.signal.aborted) {
        setGenerating(false);
      }
    }
  };

  const handleCancelGeneration = () => {
    generateAbortRef.current?.abort();
    setGenerating(false);
  };

  const updateDraftField = (draftId, field, value) => {
    setDraftQuestions((prev) =>
      prev.map((item) => (item.draftId === draftId ? { ...item, [field]: value } : item))
    );
    setDraftErrors((prev) => {
      if (!prev[draftId]) return prev;
      const next = { ...prev };
      delete next[draftId];
      return next;
    });
  };

  const updateDraftOption = (draftId, optionId, text) => {
    setDraftQuestions((prev) =>
      prev.map((item) => {
        if (item.draftId !== draftId) return item;
        return {
          ...item,
          options: item.options.map((opt) =>
            opt.id === optionId ? { ...opt, text } : opt
          ),
        };
      })
    );
    setDraftErrors((prev) => {
      if (!prev[draftId]) return prev;
      const next = { ...prev };
      delete next[draftId];
      return next;
    });
  };

  const removeDraftQuestion = (draftId) => {
    setDraftQuestions((prev) => prev.filter((item) => item.draftId !== draftId));
    setDraftErrors((prev) => {
      if (!prev[draftId]) return prev;
      const next = { ...prev };
      delete next[draftId];
      return next;
    });
  };

  const selectedDrafts = useMemo(
    () => draftQuestions.filter((item) => item.selected),
    [draftQuestions]
  );

  const toggleAllDrafts = (checked) => {
    setDraftQuestions((prev) => prev.map((item) => ({ ...item, selected: checked })));
  };

  const handleAddSelected = () => {
    if (selectedDrafts.length === 0) return;

    const validationErrors = {};
    for (const item of selectedDrafts) {
      if (!item.prompt.trim()) {
        validationErrors[item.draftId] = "Question prompt cannot be empty.";
      } else if (item.options.length < 2 || item.options.some((opt) => !opt.text.trim())) {
        validationErrors[item.draftId] = "Fill in all answer options before adding.";
      } else if (!item.options.some((opt) => opt.id === item.correctOptionId)) {
        validationErrors[item.draftId] = "Select one correct answer option.";
      } else if (!Number.isFinite(Number(item.points)) || Number(item.points) <= 0) {
        validationErrors[item.draftId] = "Points must be greater than zero.";
      }
    }

    if (Object.keys(validationErrors).length > 0) {
      setDraftErrors(validationErrors);
      return;
    }

    onAddQuestions(
      selectedDrafts.map((item) => ({
        type: "single_choice",
        prompt: item.prompt.trim(),
        points: Number(item.points),
        correctOptionId: item.correctOptionId,
        explanation: item.explanation.trim(),
        options: item.options.map((opt) => ({
          id: opt.id,
          text: opt.text.trim(),
        })),
      }))
    );
    onClose();
  };

  const handleModalClose = () => {
    generateAbortRef.current?.abort();
    materialAbortRef.current?.abort();
    setGenerating(false);
    onClose();
  };

  const canGenerate =
    !materialsLoading &&
    !generating &&
    materialScope?.courseAvailable !== false &&
    eligibleMaterials.length > 0;

  const footer =
    view === "configure" ? (
      <div className="ai-quiz-footer-row">
        <div className="ai-quiz-footer-actions">
          <Button
            type="button"
            variant="secondary"
            size="md"
            onClick={handleModalClose}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            size="md"
            icon={Sparkles}
            loading={generating}
            disabled={!canGenerate}
            onClick={handleGenerate}
          >
            Generate Questions
          </Button>
        </div>
      </div>
    ) : (
      <div className="ai-quiz-footer-row">
        <Button
          type="button"
          variant="outline"
          size="md"
          icon={ArrowLeft}
          disabled={generating}
          onClick={() => {
            setGenerateError("");
            setView("configure");
          }}
        >
          Back to Settings
        </Button>

        <div className="ai-quiz-footer-actions">
          <Button
            type="button"
            variant="secondary"
            size="md"
            disabled={generating}
            onClick={handleModalClose}
          >
            Cancel
          </Button>
          {draftQuestions.length > 0 && (
            <Button
              type="button"
              variant="primary"
              size="md"
              disabled={selectedDrafts.length === 0 || generating}
              onClick={handleAddSelected}
            >
              Add Selected Questions ({selectedDrafts.length})
            </Button>
          )}
        </div>
      </div>
    );

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleModalClose}
      title={
        view === "configure"
          ? "Generate Quiz Questions with AI"
          : "Review Generated Quiz Questions"
      }
      maxWidth="840px"
      footer={footer}
    >
      {view === "configure" ? (
        <div className="ai-quiz-modal-stack">
          <p className="ai-quiz-modal-intro">
            Generate grounded single-choice draft questions from indexed materials in{" "}
            <strong>{courseName || "this course"}</strong>. Questions are never saved or
            published automatically.
          </p>

          {generateError && (
            <ErrorBanner message={generateError} onRetry={handleGenerate} />
          )}

          {generating ? (
            <div className="ai-quiz-generating-box" role="status" aria-live="polite">
              <LoadingSpinner message="Generating grounded questions from selected course materials..." />
              <p className="ai-quiz-generating-hint">
                Retrieving course excerpts, drafting multiple-choice items, and validating
                answers and source citations. This may take up to a minute for larger sets.
              </p>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleCancelGeneration}
              >
                Cancel Generation
              </Button>
            </div>
          ) : (
            <>
              <section className="ai-quiz-section" aria-label="Course materials selection">
                <div className="ai-quiz-section-head">
                  <h3 className="ai-quiz-section-title">
                    Source Materials ({selectedMaterialIds.length} of {eligibleMaterials.length}{" "}
                    selected)
                  </h3>
                  <div className="ai-quiz-section-actions">
                    {eligibleMaterials.length > 0 && (
                      <>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={selectAllMaterials}
                        >
                          Select All
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={clearMaterialSelection}
                        >
                          Clear
                        </Button>
                      </>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      icon={RefreshCw}
                      disabled={materialsLoading}
                      onClick={loadMaterials}
                    >
                      Refresh
                    </Button>
                  </div>
                </div>

                {materialsLoading ? (
                  <LoadingSpinner message="Loading indexed course materials..." />
                ) : materialsError ? (
                  <ErrorBanner message={materialsError} onRetry={loadMaterials} />
                ) : materialScope?.courseAvailable === false ? (
                  <div className="ai-quiz-notice ai-quiz-notice--warning" role="alert">
                    <AlertCircle size={16} aria-hidden="true" />
                    <span>
                      This course is inactive. Activate the course before generating AI quiz
                      questions.
                    </span>
                  </div>
                ) : eligibleMaterials.length === 0 ? (
                  <EmptyState
                    icon={BookOpen}
                    title={
                      materialScope?.pendingMaterialCount > 0
                        ? "Course materials are still indexing"
                        : "No indexed materials available yet"
                    }
                    description={
                      materialScope?.pendingMaterialCount > 0
                        ? `${materialScope.pendingMaterialCount} material(s) are currently being indexed for AI search. Wait a moment and click Refresh.`
                        : "Upload a PDF, DOCX, or PPTX material in the Materials tab and wait until indexing completes before generating quiz questions."
                    }
                  />
                ) : (
                  <div className="ai-quiz-material-list" role="group" aria-label="Indexed course materials">
                    {eligibleMaterials.map((material) => {
                      const isSelected = selectedMaterialIds.includes(material.materialId);
                      const displayTitle = getMaterialTitle(material.title);
                      return (
                        <label
                          key={material.materialId}
                          className={`ai-quiz-material-row ${isSelected ? "is-selected" : ""}`}
                        >
                          <input
                            type="checkbox"
                            className="ai-quiz-material-checkbox"
                            checked={isSelected}
                            onChange={() => toggleMaterial(material.materialId)}
                          />
                          <div className="ai-quiz-material-info">
                            <span className="ai-quiz-material-title">{displayTitle}</span>
                            <div className="ai-quiz-material-meta">
                              <span>{material.fileName}</span>
                              {material.fileType && (
                                <span className="ai-quiz-file-tag">{material.fileType}</span>
                              )}
                              <span>{material.totalChunks} indexed sections</span>
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                )}

                {configErrors.materialIds && (
                  <span className="lms-field-error" role="alert">
                    {configErrors.materialIds}
                  </span>
                )}

                {ineligibleMaterials.length > 0 && (
                  <details className="ai-quiz-ineligible-details">
                    <summary>
                      {ineligibleMaterials.length} course material(s) unavailable for AI
                      generation
                    </summary>
                    <ul className="ai-quiz-ineligible-list">
                      {ineligibleMaterials.map((item) => (
                        <li key={item.materialId} className="ai-quiz-ineligible-item">
                          <span>{getMaterialTitle(item.title)}</span>
                          <span>{INELIGIBLE_STATUS_LABELS[item.status] || "Unavailable"}</span>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </section>

              <section className="ai-quiz-section" aria-label="Quiz generation settings">
                <h3 className="ai-quiz-section-title">Generation Parameters</h3>

                <div className="ai-quiz-params-grid">
                  <Input
                    id="ai-quiz-num-questions"
                    label="Number of Questions *"
                    type="number"
                    min="1"
                    max="20"
                    step="1"
                    value={numQuestions}
                    error={configErrors.numQuestions}
                    helperText="Choose between 1 and 20"
                    onChange={(e) => {
                      setNumQuestions(e.target.value);
                      if (configErrors.numQuestions) {
                        setConfigErrors((prev) => ({ ...prev, numQuestions: "" }));
                      }
                    }}
                  />

                  <Select
                    id="ai-quiz-difficulty"
                    label="Difficulty *"
                    options={DIFFICULTY_OPTIONS}
                    value={difficulty}
                    onChange={(e) => setDifficulty(e.target.value)}
                  />

                  <Select
                    id="ai-quiz-language"
                    label="Language *"
                    options={LANGUAGE_OPTIONS}
                    value={language}
                    onChange={(e) => setLanguage(e.target.value)}
                  />
                </div>

                <Input
                  id="ai-quiz-topic"
                  label="Topic Focus (Optional)"
                  maxLength={500}
                  value={topic}
                  error={configErrors.topic}
                  helperText="Leave blank to sample questions evenly across the selected materials."
                  placeholder="e.g. Inheritance, polymorphism, and abstract classes"
                  onChange={(e) => {
                    setTopic(e.target.value);
                    if (configErrors.topic) {
                      setConfigErrors((prev) => ({ ...prev, topic: "" }));
                    }
                  }}
                />
              </section>
            </>
          )}
        </div>
      ) : (
        <div className="ai-quiz-modal-stack">
          {generateError && (
            <ErrorBanner message={generateError} onRetry={handleGenerate} />
          )}

          {draftResult?.status === "insufficient_context" || draftQuestions.length === 0 ? (
            <div className="ai-quiz-modal-stack">
              <div className="ai-quiz-notice ai-quiz-notice--warning" role="status">
                <AlertCircle size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
                <div>
                  <strong>Insufficient grounded context</strong>
                  <p style={{ margin: "4px 0 0" }}>
                    {draftResult?.explanation ||
                      "No valid grounded questions could be generated from the selected materials. Try broadening the topic, selecting additional indexed materials, or reducing the number of questions."}
                  </p>
                </div>
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setView("configure")}
                >
                  Adjust Settings
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  icon={RefreshCw}
                  loading={generating}
                  onClick={handleGenerate}
                >
                  Try Again
                </Button>
              </div>
            </div>
          ) : (
            <>
              {draftResult?.status === "partial" && (
                <div className="ai-quiz-notice ai-quiz-notice--warning" role="status">
                  <AlertCircle size={16} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
                  <span>
                    {draftResult.explanation ||
                      `Generated ${draftResult.generatedCount} of ${draftResult.requestedCount} requested questions from available source content.`}
                  </span>
                </div>
              )}

              <div className="ai-quiz-preview-bar">
                <div className="ai-quiz-preview-summary">
                  <strong>
                    {selectedDrafts.length} of {draftQuestions.length} selected
                  </strong>
                  <span>·</span>
                  <span>
                    Edit any question, option, answer key, or explanation before adding to the
                    Quiz Builder.
                  </span>
                </div>

                <div className="ai-quiz-section-actions">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => toggleAllDrafts(true)}
                  >
                    Select All
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => toggleAllDrafts(false)}
                  >
                    Deselect All
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    icon={RefreshCw}
                    loading={generating}
                    onClick={handleGenerate}
                  >
                    Regenerate
                  </Button>
                </div>
              </div>

              <div className="ai-quiz-draft-list">
                {draftQuestions.map((draft, index) => {
                  const diffMeta =
                    DIFFICULTY_BADGE_MAP[draft.difficulty] || DIFFICULTY_BADGE_MAP.medium;
                  const rowError = draftErrors[draft.draftId];

                  return (
                    <article
                      key={draft.draftId}
                      className={`ai-quiz-draft-item ${draft.selected ? "" : "is-unselected"}`}
                    >
                      <div className="ai-quiz-draft-head">
                        <label className="ai-quiz-draft-select">
                          <input
                            type="checkbox"
                            className="ai-quiz-material-checkbox"
                            checked={draft.selected}
                            aria-label={`Select generated question ${index + 1}`}
                            onChange={(e) =>
                              updateDraftField(draft.draftId, "selected", e.target.checked)
                            }
                          />
                          <span>Question {index + 1}</span>
                        </label>

                        <div className="ai-quiz-draft-meta">
                          <Badge
                            variant={diffMeta.variant}
                            label={diffMeta.label}
                            size="sm"
                          />
                          <label className="ai-quiz-points-inline">
                            <span>Points</span>
                            <input
                              type="number"
                              min="1"
                              step="any"
                              aria-label={`Points for generated question ${index + 1}`}
                              className="ai-quiz-points-input"
                              value={draft.points}
                              onChange={(e) =>
                                updateDraftField(draft.draftId, "points", e.target.value)
                              }
                            />
                          </label>
                          <Button
                            type="button"
                            variant="danger"
                            size="sm"
                            icon={Trash2}
                            aria-label={`Remove generated question ${index + 1}`}
                            onClick={() => removeDraftQuestion(draft.draftId)}
                          >
                            Remove
                          </Button>
                        </div>
                      </div>

                      {rowError && (
                        <span className="lms-field-error" role="alert">
                          {rowError}
                        </span>
                      )}

                      <Textarea
                        id={`ai-draft-prompt-${draft.draftId}`}
                        label="Question Prompt"
                        rows={2}
                        maxLength={2000}
                        value={draft.prompt}
                        onChange={(e) =>
                          updateDraftField(draft.draftId, "prompt", e.target.value)
                        }
                      />

                      <div className="lms-field" style={{ gap: "6px" }}>
                        <span className="lms-field-label">
                          Answer Options (select the correct answer)
                        </span>
                        <div className="ai-quiz-option-grid">
                          {draft.options.map((opt) => {
                            const isCorrect = draft.correctOptionId === opt.id;
                            return (
                              <div
                                key={opt.id}
                                className={`ai-quiz-option-row ${isCorrect ? "is-correct" : ""}`}
                              >
                                <input
                                  type="radio"
                                  className="ai-quiz-option-radio"
                                  name={`ai-correct-${draft.draftId}`}
                                  aria-label={`Mark option ${opt.id} as correct for generated question ${index + 1}`}
                                  checked={isCorrect}
                                  onChange={() =>
                                    updateDraftField(draft.draftId, "correctOptionId", opt.id)
                                  }
                                />
                                <span className="ai-quiz-option-id">{opt.id}.</span>
                                <input
                                  type="text"
                                  className="ai-quiz-option-input"
                                  aria-label={`Generated question ${index + 1} option ${opt.id}`}
                                  maxLength={1000}
                                  value={opt.text}
                                  onChange={(e) =>
                                    updateDraftOption(draft.draftId, opt.id, e.target.value)
                                  }
                                />
                                {isCorrect && (
                                  <span className="ai-quiz-correct-pill">
                                    <CheckCircle2 size={13} aria-hidden="true" />
                                    Correct
                                  </span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      <Textarea
                        id={`ai-draft-explanation-${draft.draftId}`}
                        label="Explanation"
                        rows={2}
                        maxLength={2000}
                        value={draft.explanation}
                        onChange={(e) =>
                          updateDraftField(draft.draftId, "explanation", e.target.value)
                        }
                      />

                      {draft.citations.length > 0 && (
                        <div className="ai-quiz-citations">
                          <span className="ai-quiz-citations-label">
                            <FileText size={13} aria-hidden="true" />
                            Source Citations
                          </span>
                          <div className="ai-quiz-citation-chips">
                            {draft.citations.map((citation, cIdx) => (
                              <span
                                key={`${citation.sourceId}-${cIdx}`}
                                className="ai-quiz-citation-chip"
                              >
                                <span className="ai-quiz-citation-id">
                                  [{citation.sourceId}]
                                </span>
                                <span>
                                  {getMaterialTitle(
                                    citation.materialTitle || citation.fileName
                                  )}
                                </span>
                                <span>·</span>
                                <span>{formatLocatorText(citation)}</span>
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}
    </Modal>
  );
}
