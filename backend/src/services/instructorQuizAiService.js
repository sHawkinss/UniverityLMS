import mongoose from "mongoose";
import { authError } from "../config/auth.js";
import Course from "../models/Course.js";
import LearningMaterial from "../models/LearningMaterial.js";
import MaterialAiIndex from "../models/MaterialAiIndex.js";
import User from "../models/User.js";
import { requireAssignedCourse } from "../controllers/instructorCourseController.js";
import { aiServiceClient } from "./aiServiceClient.js";
import { getAuthorizedCourseRagScope } from "./courseRagService.js";

export const MIN_QUIZ_QUESTIONS = 1;
export const MAX_QUIZ_QUESTIONS = 20;
export const MAX_SELECTED_MATERIALS = 50;
export const MAX_TOPIC_CHARS = 500;
export const DEFAULT_QUESTION_POINTS = 2;

const ALLOWED_DIFFICULTIES = new Set(["easy", "medium", "hard", "mixed"]);
const ALLOWED_LANGUAGES = new Set(["en", "vi"]);
const COURSE_FIELDS = "courseCode courseName isActive";

function formatLocatorLabel(locatorType, locatorNumber) {
  const unit =
    locatorType === "page"
      ? "Page"
      : locatorType === "slide"
        ? "Slide"
        : locatorType === "block"
          ? "Block"
          : "Section";
  return `${unit} ${locatorNumber}`;
}

function formatSourceLocators(sourceSpans = []) {
  const seen = new Set();
  const locators = [];

  for (const span of sourceSpans) {
    if (!span || typeof span.locator_type !== "string" || !Number.isInteger(span.locator_number)) {
      continue;
    }
    const key = `${span.locator_type}:${span.locator_number}`;
    if (seen.has(key)) continue;
    seen.add(key);
    locators.push({
      type: span.locator_type,
      number: span.locator_number,
      label: formatLocatorLabel(span.locator_type, span.locator_number),
    });
  }

  return locators;
}

function formatCitation(citation, scope) {
  const materialInfo = scope.byMaterialId.get(String(citation.material_id));
  const sourceSpans = (citation.source_spans || []).map((span) => ({
    locatorType: span.locator_type,
    locatorNumber: span.locator_number,
    start: span.start,
    end: span.end,
  }));

  return {
    sourceId: citation.source_id,
    materialId: String(citation.material_id),
    materialTitle: materialInfo?.title || citation.source_name,
    fileName: materialInfo?.fileName || citation.source_name,
    fileType: citation.file_type,
    indexVersion: citation.index_version,
    chunkIndex: citation.chunk_index,
    locators: formatSourceLocators(citation.source_spans),
    sourceSpans,
  };
}

function validateGenerationInput({ materialIds, numQuestions, difficulty, topic, language }) {
  if (!Array.isArray(materialIds) || materialIds.length === 0) {
    throw authError(400, "INVALID_MATERIAL_IDS", "Select at least one indexed course material.");
  }
  if (materialIds.length > MAX_SELECTED_MATERIALS) {
    throw authError(
      400,
      "TOO_MANY_MATERIALS",
      `You can select at most ${MAX_SELECTED_MATERIALS} course materials at once.`
    );
  }

  const uniqueMaterialIds = [];
  const seenIds = new Set();
  for (const rawId of materialIds) {
    if (typeof rawId !== "string" || !rawId.trim() || !mongoose.isObjectIdOrHexString(rawId.trim())) {
      throw authError(400, "INVALID_MATERIAL_IDS", "All selected material IDs must be valid identifiers.");
    }
    const normalizedId = rawId.trim();
    if (!seenIds.has(normalizedId)) {
      seenIds.add(normalizedId);
      uniqueMaterialIds.push(normalizedId);
    }
  }

  if (
    typeof numQuestions !== "number" ||
    !Number.isInteger(numQuestions) ||
    numQuestions < MIN_QUIZ_QUESTIONS ||
    numQuestions > MAX_QUIZ_QUESTIONS
  ) {
    throw authError(
      400,
      "INVALID_NUM_QUESTIONS",
      `Number of questions must be a whole number between ${MIN_QUIZ_QUESTIONS} and ${MAX_QUIZ_QUESTIONS}.`
    );
  }

  const normalizedDifficulty =
    typeof difficulty === "string" ? difficulty.trim().toLowerCase() : "";
  if (!ALLOWED_DIFFICULTIES.has(normalizedDifficulty)) {
    throw authError(
      400,
      "INVALID_DIFFICULTY",
      "Difficulty must be one of: Easy, Medium, Hard, or Mixed."
    );
  }

  const normalizedLanguage =
    language === undefined || language === null
      ? "en"
      : typeof language === "string"
        ? language.trim().toLowerCase()
        : "";
  if (!ALLOWED_LANGUAGES.has(normalizedLanguage)) {
    throw authError(
      400,
      "INVALID_LANGUAGE",
      "Language must be either English (en) or Vietnamese (vi)."
    );
  }

  let normalizedTopic = null;
  if (topic !== undefined && topic !== null) {
    if (typeof topic !== "string") {
      throw authError(400, "INVALID_TOPIC", "Topic must be a text string.");
    }
    const trimmed = topic.trim();
    if (trimmed.length > MAX_TOPIC_CHARS) {
      throw authError(
        400,
        "TOPIC_TOO_LONG",
        `Topic must be at most ${MAX_TOPIC_CHARS} characters.`
      );
    }
    normalizedTopic = trimmed.length > 0 ? trimmed : null;
  }

  return {
    materialIds: uniqueMaterialIds,
    numQuestions,
    difficulty: normalizedDifficulty,
    topic: normalizedTopic,
    language: normalizedLanguage,
  };
}

export async function getInstructorCourseQuizMaterials({ instructorId, courseId }) {
  const course = await requireAssignedCourse(courseId, instructorId, COURSE_FIELDS);
  const courseAvailable = course.isActive !== false;

  const [materials, scope] = await Promise.all([
    LearningMaterial.find({ courseId: course._id })
      .select("_id title fileName type +storageKey uploadedAt")
      .sort({ uploadedAt: -1, _id: -1 })
      .lean(),
    courseAvailable ? getAuthorizedCourseRagScope(course._id) : Promise.resolve(null),
  ]);

  if (!courseAvailable) {
    return {
      courseAvailable: false,
      totalMaterialCount: materials.length,
      indexedMaterialCount: 0,
      pendingMaterialCount: 0,
      failedMaterialCount: 0,
      eligibleMaterials: [],
      ineligibleMaterials: [],
    };
  }

  const materialIds = materials.map((m) => m._id);
  const indexDocs = materialIds.length
    ? await MaterialAiIndex.find({ courseId: course._id, materialId: { $in: materialIds } })
        .select("materialId fileType ingestionStatus isDeleted availableForRag activeTotalChunks activeStorageKey")
        .lean()
    : [];
  const indexByMaterialId = new Map(indexDocs.map((doc) => [String(doc.materialId), doc]));

  const eligibleMaterials = scope.authorizedItems.map((item) => {
    const materialDoc = materials.find((m) => String(m._id) === item.materialId);
    return {
      materialId: item.materialId,
      title: item.title,
      fileName: item.fileName,
      fileType: item.fileType,
      totalChunks: item.totalChunks,
      uploadedAt: materialDoc?.uploadedAt ?? null,
    };
  });

  const ineligibleMaterials = [];
  for (const material of materials) {
    const idStr = String(material._id);
    if (scope.byMaterialId.has(idStr)) continue;

    const indexDoc = indexByMaterialId.get(idStr);
    let status = "not_indexed";
    if (!material.storageKey) {
      status = "unsupported";
    } else if (!indexDoc || indexDoc.isDeleted) {
      status = "not_indexed";
    } else if (["pending", "processing"].includes(indexDoc.ingestionStatus)) {
      status = indexDoc.ingestionStatus;
    } else if (indexDoc.ingestionStatus === "failed") {
      status = "failed";
    } else if (indexDoc.ingestionStatus === "unsupported") {
      status = "unsupported";
    } else if (indexDoc.activeStorageKey !== material.storageKey) {
      status = "outdated";
    }

    ineligibleMaterials.push({
      materialId: idStr,
      title: material.title,
      fileName: material.fileName || material.title,
      status,
      uploadedAt: material.uploadedAt ?? null,
    });
  }

  return {
    courseAvailable: true,
    totalMaterialCount: scope.totalMaterialCount,
    indexedMaterialCount: scope.indexedMaterialCount,
    pendingMaterialCount: scope.pendingMaterialCount,
    failedMaterialCount: scope.failedMaterialCount,
    eligibleMaterials,
    ineligibleMaterials,
  };
}

export async function generateInstructorQuizDraft({
  instructorId,
  courseId,
  materialIds,
  numQuestions,
  difficulty,
  topic,
  language,
  client = aiServiceClient,
}) {
  // Step 1: Validate instructor inputs strictly (never trusting client version metadata).
  const validated = validateGenerationInput({
    materialIds,
    numQuestions,
    difficulty,
    topic,
    language,
  });

  // Step 2: Verify instructor course assignment and active availability.
  const course = await requireAssignedCourse(courseId, instructorId, COURSE_FIELDS);
  if (course.isActive === false) {
    throw authError(
      409,
      "COURSE_INACTIVE",
      "This course is inactive and unavailable for AI quiz generation."
    );
  }

  // Step 3: Verify every selected material belongs to this course and resolve active versions from MongoDB.
  const [courseMaterialDocs, initialScope] = await Promise.all([
    LearningMaterial.find({
      _id: { $in: validated.materialIds },
      courseId: course._id,
    })
      .select("_id")
      .lean(),
    getAuthorizedCourseRagScope(course._id),
  ]);

  const ownedMaterialIds = new Set(courseMaterialDocs.map((doc) => String(doc._id)));
  const missingFromCourse = validated.materialIds.filter((id) => !ownedMaterialIds.has(id));
  if (missingFromCourse.length > 0) {
    throw authError(
      400,
      "INVALID_MATERIAL_SELECTION",
      "One or more selected materials do not belong to this course or no longer exist."
    );
  }

  const selectedActiveVersions = [];
  const notReadyIds = [];

  for (const materialId of validated.materialIds) {
    const activeItem = initialScope.byMaterialId.get(materialId);
    if (!activeItem) {
      notReadyIds.push(materialId);
    } else {
      selectedActiveVersions.push(activeItem);
    }
  }

  if (notReadyIds.length > 0) {
    throw authError(
      409,
      "MATERIAL_NOT_INDEXED",
      "One or more selected materials are not ready for AI generation (pending, failed, unsupported, deleted, or outdated)."
    );
  }

  // Step 4: Call the internal Python AI Service quiz generation endpoint.
  const aiResult = await client.generateQuizDraft({
    courseId: String(course._id),
    activeVersions: selectedActiveVersions,
    selectedMaterialIds: validated.materialIds,
    numQuestions: validated.numQuestions,
    difficulty: validated.difficulty,
    topic: validated.topic,
    language: validated.language,
  });

  // Step 5: Revalidate instructor account, course assignment/status, and material versions after generation.
  const [user, activeCourse, latestScope] = await Promise.all([
    User.findById(instructorId).select("isActive role").lean(),
    Course.findOne({ _id: course._id, instructorId, isActive: { $ne: false } })
      .select("_id")
      .lean(),
    getAuthorizedCourseRagScope(course._id),
  ]);

  if (!user || !user.isActive || user.role !== "Instructor" || !activeCourse) {
    throw authError(
      403,
      "ACCESS_REVOKED",
      "Your instructor access to this course is no longer active."
    );
  }

  // Ensure every selected version used for generation is still active and unmodified.
  for (const usedVersion of selectedActiveVersions) {
    const key = `${usedVersion.materialId}:${usedVersion.indexVersion}`;
    if (!latestScope.byMaterialAndVersion.has(key)) {
      throw authError(
        409,
        "MATERIALS_UPDATED",
        "Selected course materials changed while generating questions. Please refresh materials and try again."
      );
    }
  }

  // Ensure every cited material version in top-level and per-question citations is still active.
  const allCitations = [
    ...(aiResult.citations || []),
    ...(aiResult.questions || []).flatMap((q) => q.citations || []),
  ];
  for (const citation of allCitations) {
    const key = `${citation.material_id}:${citation.index_version}`;
    if (!latestScope.byMaterialAndVersion.has(key)) {
      throw authError(
        409,
        "MATERIALS_UPDATED",
        "Cited course materials were updated during quiz generation. Please try generating again."
      );
    }
  }

  // Step 6: Map AI draft response to Quiz Builder compatible draft questions (never persisted).
  const draftQuestions = (aiResult.questions || []).map((q, index) => ({
    draftId: `ai-draft-${index + 1}`,
    type: "single_choice",
    prompt: q.question,
    options: (q.options || []).map((opt) => ({
      id: opt.id,
      text: opt.text,
    })),
    correctOptionId: q.correct_option_id,
    explanation: q.explanation,
    points: DEFAULT_QUESTION_POINTS,
    difficulty: q.difficulty,
    sourceIds: q.source_ids || [],
    citations: (q.citations || []).map((citation) => formatCitation(citation, latestScope)),
  }));

  const formattedCitations = (aiResult.citations || []).map((citation) =>
    formatCitation(citation, latestScope)
  );

  return {
    status: aiResult.status,
    requestedCount: aiResult.requested_count ?? validated.numQuestions,
    generatedCount: aiResult.generated_count ?? draftQuestions.length,
    questions: draftQuestions,
    citations: formattedCitations,
    reason: aiResult.reason ?? null,
    explanation: aiResult.explanation ?? null,
    retrievalMode: aiResult.retrieval_mode ?? null,
    retrievalStrategy: aiResult.retrieval_strategy ?? null,
    metrics: aiResult.metrics
      ? {
          totalTime: aiResult.metrics.total_time,
          contextTokens: aiResult.metrics.context_tokens,
          contextBudget: aiResult.metrics.context_budget,
          batchCount: aiResult.metrics.batch_count,
          retryCount: aiResult.metrics.retry_count,
          validQuestionCount: aiResult.metrics.valid_question_count,
          rejectedQuestionCount: aiResult.metrics.rejected_question_count,
          duplicateQuestionCount: aiResult.metrics.duplicate_question_count,
        }
      : null,
  };
}
