import mongoose from "mongoose";
import { authError } from "../config/auth.js";
import Course from "../models/Course.js";
import Enrollment from "../models/Enrollment.js";
import LearningMaterial from "../models/LearningMaterial.js";
import MaterialAiIndex from "../models/MaterialAiIndex.js";
import User from "../models/User.js";
import { aiServiceClient } from "./aiServiceClient.js";

const MAX_QUESTION_CHARS = 4000;
const MAX_ACTIVE_VERSIONS = 100;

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

export async function getAuthorizedCourseRagScope(courseId) {
  const materials = await LearningMaterial.find({ courseId })
    .select("_id title fileName type +storageKey fileUrl uploadedAt")
    .sort({ uploadedAt: -1, _id: -1 })
    .lean();

  if (materials.length === 0) {
    return {
      totalMaterialCount: 0,
      indexedMaterialCount: 0,
      pendingMaterialCount: 0,
      failedMaterialCount: 0,
      authorizedItems: [],
      byMaterialId: new Map(),
      byMaterialAndVersion: new Map(),
    };
  }

  const materialIds = materials.map((m) => m._id);
  const indexDocs = await MaterialAiIndex.find({
    courseId,
    materialId: { $in: materialIds },
  }).lean();

  const indexByMaterialId = new Map(indexDocs.map((doc) => [String(doc.materialId), doc]));

  let pendingMaterialCount = 0;
  let failedMaterialCount = 0;
  const authorizedItems = [];
  const byMaterialId = new Map();
  const byMaterialAndVersion = new Map();

  for (const material of materials) {
    const idStr = String(material._id);
    const indexDoc = indexByMaterialId.get(idStr);
    if (!indexDoc || indexDoc.isDeleted) continue;

    if (["pending", "processing"].includes(indexDoc.ingestionStatus)) {
      pendingMaterialCount += 1;
      continue;
    }

    if (indexDoc.ingestionStatus === "failed") {
      failedMaterialCount += 1;
      continue;
    }

    const isReady =
      indexDoc.availableForRag === true &&
      indexDoc.ingestionStatus === "ready" &&
      ["none", "completed"].includes(indexDoc.cleanupStatus) &&
      typeof indexDoc.activeIndexVersion === "string" &&
      indexDoc.activeIndexVersion.trim().length > 0 &&
      Number.isInteger(indexDoc.activeTotalChunks) &&
      indexDoc.activeTotalChunks > 0 &&
      typeof material.storageKey === "string" &&
      material.storageKey.length > 0 &&
      indexDoc.activeStorageKey === material.storageKey;

    if (!isReady) continue;

    if (authorizedItems.length >= MAX_ACTIVE_VERSIONS) {
      break;
    }

    const item = {
      materialId: idStr,
      indexVersion: indexDoc.activeIndexVersion,
      totalChunks: indexDoc.activeTotalChunks,
      title: material.title,
      fileName: material.fileName || indexDoc.fileName || material.title,
      fileType: indexDoc.fileType || null,
    };

    authorizedItems.push(item);
    byMaterialId.set(idStr, item);
    byMaterialAndVersion.set(`${idStr}:${item.indexVersion}`, item);
  }

  return {
    totalMaterialCount: materials.length,
    indexedMaterialCount: authorizedItems.length,
    pendingMaterialCount,
    failedMaterialCount,
    authorizedItems,
    byMaterialId,
    byMaterialAndVersion,
  };
}

async function requireStudentCourseAccess(studentId, courseId, { requireActive = false } = {}) {
  if (!mongoose.isObjectIdOrHexString(courseId)) {
    throw authError(400, "INVALID_COURSE_ID", "Invalid course ID format.");
  }

  const [enrollment, course] = await Promise.all([
    Enrollment.findOne({ studentId, courseId }).lean(),
    Course.findById(courseId).select("courseCode courseName isActive").lean(),
  ]);

  if (!enrollment) {
    throw authError(403, "COURSE_FORBIDDEN", "You do not have permission to access this course.");
  }

  if (!course) {
    throw authError(404, "COURSE_NOT_FOUND", "Course not found.");
  }

  if (requireActive && course.isActive === false) {
    throw authError(403, "COURSE_INACTIVE", "This course is currently inactive and unavailable for AI queries.");
  }

  return course;
}

export async function getStudentCourseAssistantStatus({ studentId, courseId }) {
  const course = await requireStudentCourseAccess(studentId, courseId, { requireActive: false });
  if (course.isActive === false) {
    const totalMaterialCount = await LearningMaterial.countDocuments({ courseId });
    return {
      courseAvailable: false,
      totalMaterialCount,
      indexedMaterialCount: 0,
      pendingMaterialCount: 0,
      failedMaterialCount: 0,
      indexedMaterials: [],
    };
  }

  const scope = await getAuthorizedCourseRagScope(course._id);
  return {
    courseAvailable: true,
    totalMaterialCount: scope.totalMaterialCount,
    indexedMaterialCount: scope.indexedMaterialCount,
    pendingMaterialCount: scope.pendingMaterialCount,
    failedMaterialCount: scope.failedMaterialCount,
    indexedMaterials: scope.authorizedItems.map(({ materialId, title, fileName, fileType }) => ({
      materialId,
      title,
      fileName,
      fileType,
    })),
  };
}

export async function askStudentCourseAssistant({ studentId, courseId, question, client = aiServiceClient }) {
  if (typeof question !== "string" || !question.trim()) {
    throw authError(400, "INVALID_QUESTION", "Enter a question about your course materials.");
  }
  const trimmedQuestion = question.trim();
  if (trimmedQuestion.length > MAX_QUESTION_CHARS) {
    throw authError(400, "QUESTION_TOO_LONG", `Questions must be at most ${MAX_QUESTION_CHARS} characters.`);
  }

  const course = await requireStudentCourseAccess(studentId, courseId, { requireActive: true });
  const initialScope = await getAuthorizedCourseRagScope(course._id);

  if (initialScope.authorizedItems.length === 0) {
    return {
      status: "no_indexed_materials",
      answer: null,
      reason: "no_indexed_materials",
      claims: [],
      citations: [],
      indexedMaterialCount: 0,
      pendingMaterialCount: initialScope.pendingMaterialCount,
      retrievalStrategy: null,
    };
  }

  const ragResult = await client.askCourseRag({
    question: trimmedQuestion,
    courseId: String(course._id),
    activeVersions: initialScope.authorizedItems,
  });

  // Revalidate student account, enrollment, course availability, and cited material versions
  // in case permissions or course materials changed while the AI response was being generated.
  const [user, enrollment, activeCourse, latestScope] = await Promise.all([
    User.findById(studentId).select("isActive role").lean(),
    Enrollment.findOne({ studentId, courseId: course._id }).lean(),
    Course.findOne({ _id: course._id, isActive: { $ne: false } }).select("_id").lean(),
    getAuthorizedCourseRagScope(course._id),
  ]);

  if (!user || !user.isActive || user.role !== "Student" || !enrollment || !activeCourse) {
    throw authError(403, "ACCESS_REVOKED", "Your access to this course is no longer active.");
  }

  for (const citation of ragResult.citations) {
    const key = `${citation.material_id}:${citation.index_version}`;
    if (!latestScope.byMaterialAndVersion.has(key)) {
      throw authError(
        409,
        "MATERIALS_UPDATED",
        "Course materials were updated while generating this answer. Please try asking again."
      );
    }
  }

  const citations = ragResult.citations.map((citation) => {
    const materialInfo = latestScope.byMaterialId.get(String(citation.material_id));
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
  });

  const claims = (ragResult.claims || []).map((claim) => ({
    text: claim.text,
    sourceIds: claim.source_ids,
  }));

  return {
    status: ragResult.status,
    answer: ragResult.answer ?? null,
    reason: ragResult.reason ?? null,
    claims,
    citations,
    indexedMaterialCount: latestScope.indexedMaterialCount,
    pendingMaterialCount: latestScope.pendingMaterialCount,
    retrievalStrategy: ragResult.retrieval_strategy || "dense",
  };
}
