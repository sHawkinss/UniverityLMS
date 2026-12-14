import { openAsBlob } from "node:fs";
import path from "node:path";

const SUPPORTED_EXTENSIONS = new Set([".pdf", ".docx", ".pptx"]);
const DEFAULT_CONTROL_TIMEOUT_MS = 30_000;
const DEFAULT_RAG_TIMEOUT_MS = 90_000;
const DEFAULT_QUIZ_TIMEOUT_MS = 180_000;
const DEFAULT_INGESTION_TIMEOUT_MS = 300_000;
const MAX_AI_FILENAME_LENGTH = 180;
const WINDOWS_RESERVED_BASENAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export class AiServiceError extends Error {
  constructor(
    message,
    {
      code = "AI_SERVICE_ERROR",
      statusCode = 502,
      upstreamStatus = null,
      retryable = false,
      retryAfterSeconds = null,
      detail = null,
    } = {}
  ) {
    super(message);
    this.name = "AiServiceError";
    this.code = code;
    this.statusCode = statusCode;
    this.upstreamStatus = upstreamStatus;
    this.retryable = retryable;
    this.retryAfterSeconds = retryAfterSeconds;
    this.detail = detail;
  }
}

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function getAiServiceConfig(env = process.env) {
  const rawUrl = typeof env.AI_SERVICE_URL === "string" ? env.AI_SERVICE_URL.trim() : "";
  const apiKey = typeof env.AI_INTERNAL_API_KEY === "string" ? env.AI_INTERNAL_API_KEY.trim() : "";

  if (!rawUrl || !apiKey) {
    return null;
  }

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new AiServiceError("AI Service URL configuration is invalid.", {
      code: "AI_SERVICE_MISCONFIGURED",
      statusCode: 503,
      retryable: false,
    });
  }

  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new AiServiceError("AI Service URL protocol must be HTTP or HTTPS.", {
      code: "AI_SERVICE_MISCONFIGURED",
      statusCode: 503,
      retryable: false,
    });
  }

  return {
    baseUrl: parsed.toString().replace(/\/+$/, ""),
    apiKey,
    timeouts: {
      controlMs: parsePositiveInt(env.AI_CONTROL_TIMEOUT_MS, DEFAULT_CONTROL_TIMEOUT_MS),
      ragMs: parsePositiveInt(env.AI_RAG_TIMEOUT_MS, DEFAULT_RAG_TIMEOUT_MS),
      quizMs: parsePositiveInt(env.AI_QUIZ_TIMEOUT_MS, DEFAULT_QUIZ_TIMEOUT_MS),
      ingestionMs: parsePositiveInt(env.AI_INGESTION_TIMEOUT_MS, DEFAULT_INGESTION_TIMEOUT_MS),
    },
  };
}

export function isAiServiceConfigured(env = process.env) {
  try {
    return Boolean(getAiServiceConfig(env));
  } catch {
    return false;
  }
}

export function sanitizeIngestionFilename(rawFilename, fallbackExtension = ".pdf") {
  const extFromName = path.extname(String(rawFilename || "")).toLowerCase();
  const ext = SUPPORTED_EXTENSIONS.has(extFromName)
    ? extFromName
    : SUPPORTED_EXTENSIONS.has(fallbackExtension)
      ? fallbackExtension
      : ".pdf";

  let base = path.basename(String(rawFilename || "material"), extFromName || undefined);
  base = base
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, "_")
    .replace(/[. ]+$/g, "")
    .trim();

  if (!base || WINDOWS_RESERVED_BASENAMES.test(base)) {
    base = "material";
  }

  const maxBaseLength = Math.max(1, MAX_AI_FILENAME_LENGTH - ext.length);
  const chars = Array.from(base).slice(0, maxBaseLength).join("").replace(/[. ]+$/g, "").trim();
  return `${chars || "material"}${ext}`;
}

function parseRetryAfterSeconds(headerValue) {
  if (!headerValue) return null;
  const seconds = Number.parseInt(String(headerValue).trim(), 10);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

function assertNonEmptyString(value, fieldName) {
  if (typeof value !== "string" || !value.trim() || value !== value.trim()) {
    throw new AiServiceError(`Invalid AI Service response: missing ${fieldName}.`, {
      code: "AI_INVALID_RESPONSE",
      statusCode: 502,
      retryable: false,
    });
  }
}

function assertNonNegativeInt(value, fieldName) {
  if (!Number.isInteger(value) || value < 0) {
    throw new AiServiceError(`Invalid AI Service response: invalid ${fieldName}.`, {
      code: "AI_INVALID_RESPONSE",
      statusCode: 502,
      retryable: false,
    });
  }
}

async function parseResponseBody(response) {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function buildUpstreamError(status, body, retryAfterHeader) {
  const detail =
    body && typeof body === "object" && typeof body.detail === "string"
      ? body.detail
      : typeof body === "string"
        ? body.slice(0, 240)
        : null;
  const retryAfterSeconds = parseRetryAfterSeconds(retryAfterHeader);

  if (status === 401 || status === 403) {
    return new AiServiceError("AI Service internal authentication failed.", {
      code: "AI_SERVICE_AUTH_FAILED",
      statusCode: 503,
      upstreamStatus: status,
      retryable: false,
      detail,
    });
  }

  if (status === 409) {
    return new AiServiceError("Material version is already indexed in AI Service.", {
      code: "AI_VERSION_ALREADY_INDEXED",
      statusCode: 409,
      upstreamStatus: status,
      retryable: false,
      detail,
    });
  }

  if (status === 413) {
    return new AiServiceError("Document exceeds AI Service upload size limit.", {
      code: "AI_DOCUMENT_TOO_LARGE",
      statusCode: 413,
      upstreamStatus: status,
      retryable: false,
      detail,
    });
  }

  if (status === 415) {
    return new AiServiceError("Document type is not supported by AI Service.", {
      code: "AI_UNSUPPORTED_DOCUMENT",
      statusCode: 415,
      upstreamStatus: status,
      retryable: false,
      detail,
    });
  }

  if (status === 422 || status === 400) {
    return new AiServiceError(detail || "AI Service rejected the request payload.", {
      code: "AI_DOCUMENT_REJECTED",
      statusCode: 422,
      upstreamStatus: status,
      retryable: false,
      detail,
    });
  }

  if (status === 503 || status === 429) {
    return new AiServiceError("AI Service is currently busy or temporarily unavailable.", {
      code: "AI_SERVICE_UNAVAILABLE",
      statusCode: 503,
      upstreamStatus: status,
      retryable: true,
      retryAfterSeconds,
      detail,
    });
  }

  if (status >= 500) {
    return new AiServiceError("AI Service encountered an internal processing error.", {
      code: "AI_PROCESSING_FAILED",
      statusCode: 502,
      upstreamStatus: status,
      retryable: true,
      retryAfterSeconds,
      detail,
    });
  }

  return new AiServiceError("AI Service returned an unexpected response.", {
    code: "AI_SERVICE_ERROR",
    statusCode: 502,
    upstreamStatus: status,
    retryable: false,
    detail,
  });
}

function validateIngestionResponse(data, expected) {
  if (!data || typeof data !== "object") {
    throw new AiServiceError("Invalid AI Service ingestion response.", {
      code: "AI_INVALID_RESPONSE",
      statusCode: 502,
    });
  }
  if (
    String(data.course_id) !== String(expected.courseId) ||
    String(data.material_id) !== String(expected.materialId) ||
    String(data.index_version) !== String(expected.indexVersion)
  ) {
    throw new AiServiceError("AI Service ingestion response identifiers do not match request.", {
      code: "AI_INVALID_RESPONSE",
      statusCode: 502,
    });
  }
  assertNonEmptyString(data.source_name, "source_name");
  if (!["pdf", "docx", "pptx"].includes(data.file_type)) {
    throw new AiServiceError("Invalid AI Service response: unsupported file_type.", {
      code: "AI_INVALID_RESPONSE",
      statusCode: 502,
    });
  }
  assertNonNegativeInt(data.total_units, "total_units");
  assertNonNegativeInt(data.total_chunks, "total_chunks");
  assertNonNegativeInt(data.stored_chunks, "stored_chunks");
  if (data.stored_chunks <= 0 || data.stored_chunks !== data.total_chunks) {
    throw new AiServiceError("AI Service reported incomplete chunk storage.", {
      code: "AI_INCOMPLETE_INGESTION",
      statusCode: 502,
      retryable: true,
    });
  }
  return data;
}

function validateVersionStatusResponse(data, expected) {
  if (!data || typeof data !== "object") {
    throw new AiServiceError("Invalid AI Service status response.", {
      code: "AI_INVALID_RESPONSE",
      statusCode: 502,
    });
  }
  if (
    String(data.course_id) !== String(expected.courseId) ||
    String(data.material_id) !== String(expected.materialId) ||
    String(data.index_version) !== String(expected.indexVersion)
  ) {
    throw new AiServiceError("AI Service status response identifiers do not match request.", {
      code: "AI_INVALID_RESPONSE",
      statusCode: 502,
    });
  }
  assertNonNegativeInt(data.stored_chunks, "stored_chunks");
  if (typeof data.has_points !== "boolean") {
    throw new AiServiceError("Invalid AI Service status response: missing has_points.", {
      code: "AI_INVALID_RESPONSE",
      statusCode: 502,
    });
  }
  return data;
}

function validateDeletionResponse(data, expected) {
  if (!data || typeof data !== "object") {
    throw new AiServiceError("Invalid AI Service deletion response.", {
      code: "AI_INVALID_RESPONSE",
      statusCode: 502,
    });
  }
  if (
    String(data.course_id) !== String(expected.courseId) ||
    String(data.material_id) !== String(expected.materialId) ||
    (expected.indexVersion !== undefined &&
      expected.indexVersion !== null &&
      String(data.index_version) !== String(expected.indexVersion))
  ) {
    throw new AiServiceError("AI Service deletion response identifiers do not match request.", {
      code: "AI_INVALID_RESPONSE",
      statusCode: 502,
    });
  }
  assertNonNegativeInt(data.deleted_chunks, "deleted_chunks");
  return data;
}

function validateRagResponse(data, expectedCourseId, authorizedPairs) {
  if (!data || typeof data !== "object") {
    throw new AiServiceError("Invalid AI Service RAG response.", {
      code: "AI_INVALID_RESPONSE",
      statusCode: 502,
    });
  }
  if (!["answered", "insufficient_context"].includes(data.status)) {
    throw new AiServiceError("Invalid AI Service RAG status.", {
      code: "AI_INVALID_RESPONSE",
      statusCode: 502,
    });
  }
  if (!Array.isArray(data.claims) || !Array.isArray(data.citations)) {
    throw new AiServiceError("Invalid AI Service RAG claims or citations.", {
      code: "AI_INVALID_RESPONSE",
      statusCode: 502,
    });
  }

  if (data.status === "answered") {
    if (typeof data.answer !== "string" || !data.answer.trim()) {
      throw new AiServiceError("AI Service returned an empty answer.", {
        code: "AI_INVALID_RESPONSE",
        statusCode: 502,
      });
    }
    if (data.claims.length === 0 || data.citations.length === 0) {
      throw new AiServiceError("AI Service returned an answered status without citations.", {
        code: "AI_INVALID_RESPONSE",
        statusCode: 502,
      });
    }
  } else if (data.answer !== null && data.answer !== undefined) {
    throw new AiServiceError("AI Service returned unexpected answer text for insufficient context.", {
      code: "AI_INVALID_RESPONSE",
      statusCode: 502,
    });
  }

  for (const citation of data.citations) {
    if (
      !citation ||
      typeof citation !== "object" ||
      String(citation.course_id) !== String(expectedCourseId) ||
      !Array.isArray(citation.source_spans)
    ) {
      throw new AiServiceError("AI Service citation failed scope validation.", {
        code: "AI_SCOPE_VIOLATION",
        statusCode: 502,
      });
    }
    const key = `${citation.material_id}:${citation.index_version}`;
    if (!authorizedPairs.has(key)) {
      throw new AiServiceError("AI Service citation referenced an unauthorized material version.", {
        code: "AI_SCOPE_VIOLATION",
        statusCode: 502,
      });
    }
  }

  return data;
}

function validateQuizCitationScope(citation, expectedCourseId, authorizedPairs) {
  if (
    !citation ||
    typeof citation !== "object" ||
    String(citation.course_id) !== String(expectedCourseId) ||
    !Array.isArray(citation.source_spans) ||
    citation.source_spans.length === 0
  ) {
    throw new AiServiceError("AI Service quiz citation failed scope validation.", {
      code: "AI_SCOPE_VIOLATION",
      statusCode: 502,
    });
  }
  const key = `${citation.material_id}:${citation.index_version}`;
  if (!authorizedPairs.has(key)) {
    throw new AiServiceError("AI Service quiz citation referenced an unauthorized material version.", {
      code: "AI_SCOPE_VIOLATION",
      statusCode: 502,
    });
  }
}

function validateQuizGenerationResponse(data, expectedCourseId, authorizedPairs) {
  if (!data || typeof data !== "object") {
    throw new AiServiceError("Invalid AI Service quiz generation response.", {
      code: "AI_INVALID_RESPONSE",
      statusCode: 502,
    });
  }
  if (!["generated", "partial", "insufficient_context"].includes(data.status)) {
    throw new AiServiceError("Invalid AI Service quiz generation status.", {
      code: "AI_INVALID_RESPONSE",
      statusCode: 502,
    });
  }
  if (!Array.isArray(data.questions) || !Array.isArray(data.citations)) {
    throw new AiServiceError("Invalid AI Service quiz questions or citations.", {
      code: "AI_INVALID_RESPONSE",
      statusCode: 502,
    });
  }

  if (data.status === "insufficient_context" && data.questions.length > 0) {
    throw new AiServiceError("AI Service returned questions for insufficient context.", {
      code: "AI_INVALID_RESPONSE",
      statusCode: 502,
    });
  }

  if ((data.status === "generated" || data.status === "partial") && data.questions.length === 0) {
    throw new AiServiceError("AI Service returned no questions for a generated status.", {
      code: "AI_INVALID_RESPONSE",
      statusCode: 502,
    });
  }

  for (const question of data.questions) {
    if (
      !question ||
      typeof question !== "object" ||
      typeof question.question !== "string" ||
      !question.question.trim() ||
      typeof question.explanation !== "string" ||
      !question.explanation.trim() ||
      !["easy", "medium", "hard"].includes(question.difficulty) ||
      !Array.isArray(question.options) ||
      question.options.length !== 4 ||
      !Array.isArray(question.source_ids) ||
      question.source_ids.length === 0 ||
      !Array.isArray(question.citations) ||
      question.citations.length === 0
    ) {
      throw new AiServiceError("AI Service returned a malformed generated quiz question.", {
        code: "AI_INVALID_RESPONSE",
        statusCode: 502,
      });
    }

    const optionIds = new Set();
    for (const option of question.options) {
      if (
        !option ||
        typeof option.id !== "string" ||
        !option.id.trim() ||
        optionIds.has(option.id) ||
        typeof option.text !== "string" ||
        !option.text.trim()
      ) {
        throw new AiServiceError("AI Service returned invalid quiz answer options.", {
          code: "AI_INVALID_RESPONSE",
          statusCode: 502,
        });
      }
      optionIds.add(option.id);
    }

    if (typeof question.correct_option_id !== "string" || !optionIds.has(question.correct_option_id)) {
      throw new AiServiceError("AI Service returned an invalid correct answer option.", {
        code: "AI_INVALID_RESPONSE",
        statusCode: 502,
      });
    }

    for (const citation of question.citations) {
      validateQuizCitationScope(citation, expectedCourseId, authorizedPairs);
    }
  }

  for (const citation of data.citations) {
    validateQuizCitationScope(citation, expectedCourseId, authorizedPairs);
  }

  return data;
}

export function createAiServiceClient({ configProvider = () => getAiServiceConfig(), fetchImpl = globalThis.fetch } = {}) {
  async function sendRequest(pathname, { method = "GET", headers = {}, body, timeoutMs, authenticated = true } = {}) {
    const config = configProvider();
    if (!config) {
      throw new AiServiceError("AI Service integration is not configured.", {
        code: "AI_SERVICE_NOT_CONFIGURED",
        statusCode: 503,
        retryable: true,
      });
    }

    const effectiveTimeout = timeoutMs ?? config.timeouts.controlMs;
    const url = `${config.baseUrl}${pathname}`;
    const requestHeaders = {
      ...(authenticated ? { "X-Internal-API-Key": config.apiKey } : {}),
      ...headers,
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), effectiveTimeout);

    let response;
    try {
      response = await fetchImpl(url, {
        method,
        headers: requestHeaders,
        body,
        signal: controller.signal,
      });
    } catch (error) {
      if (error?.name === "AbortError" || controller.signal.aborted) {
        throw new AiServiceError("AI Service request timed out.", {
          code: "AI_SERVICE_TIMEOUT",
          statusCode: 504,
          retryable: true,
          detail: error?.message || "Request timed out",
        });
      }
      throw new AiServiceError("AI Service is unreachable.", {
        code: "AI_SERVICE_UNAVAILABLE",
        statusCode: 503,
        retryable: true,
        detail: error?.message || "Connection failed",
      });
    } finally {
      clearTimeout(timer);
    }

    const parsedBody = await parseResponseBody(response);
    if (!response.ok) {
      throw buildUpstreamError(response.status, parsedBody, response.headers?.get?.("retry-after"));
    }
    return parsedBody;
  }

  return {
    isConfigured() {
      try {
        return Boolean(configProvider());
      } catch {
        return false;
      }
    },

    async checkHealth() {
      const config = configProvider();
      const data = await sendRequest("/health", {
        method: "GET",
        authenticated: false,
        timeoutMs: config?.timeouts.controlMs ?? DEFAULT_CONTROL_TIMEOUT_MS,
      });
      if (!data || data.status !== "ok") {
        throw new AiServiceError("AI Service health check returned an invalid payload.", {
          code: "AI_INVALID_RESPONSE",
          statusCode: 503,
          retryable: true,
        });
      }
      return data;
    },

    async ingestDocument({ filePath, filename, mimeType, courseId, materialId, indexVersion }) {
      const config = configProvider();
      if (!config) {
        throw new AiServiceError("AI Service integration is not configured.", {
          code: "AI_SERVICE_NOT_CONFIGURED",
          statusCode: 503,
          retryable: true,
        });
      }

      const fallbackExt = path.extname(String(filePath || "")).toLowerCase();
      const safeName = sanitizeIngestionFilename(filename, fallbackExt);
      const blob = await openAsBlob(filePath, mimeType ? { type: mimeType } : undefined);
      const formData = new FormData();
      formData.append("file", blob, safeName);
      formData.append("course_id", String(courseId));
      formData.append("material_id", String(materialId));
      formData.append("index_version", String(indexVersion));

      const data = await sendRequest("/internal/ingestion", {
        method: "POST",
        body: formData,
        timeoutMs: config.timeouts.ingestionMs,
      });

      return validateIngestionResponse(data, { courseId, materialId, indexVersion });
    },

    async getMaterialVersionStatus({ courseId, materialId, indexVersion }) {
      const encodedCourse = encodeURIComponent(String(courseId));
      const encodedMaterial = encodeURIComponent(String(materialId));
      const encodedVersion = encodeURIComponent(String(indexVersion));
      const data = await sendRequest(
        `/internal/materials/${encodedCourse}/${encodedMaterial}/versions/${encodedVersion}`,
        { method: "GET" }
      );
      return validateVersionStatusResponse(data, { courseId, materialId, indexVersion });
    },

    async deleteMaterialVersion({ courseId, materialId, indexVersion, timeoutMs }) {
      const encodedCourse = encodeURIComponent(String(courseId));
      const encodedMaterial = encodeURIComponent(String(materialId));
      const encodedVersion = encodeURIComponent(String(indexVersion));
      const data = await sendRequest(
        `/internal/materials/${encodedCourse}/${encodedMaterial}/versions/${encodedVersion}`,
        { method: "DELETE", timeoutMs }
      );
      return validateDeletionResponse(data, { courseId, materialId, indexVersion });
    },

    async deleteMaterial({ courseId, materialId, timeoutMs }) {
      const encodedCourse = encodeURIComponent(String(courseId));
      const encodedMaterial = encodeURIComponent(String(materialId));
      const data = await sendRequest(
        `/internal/materials/${encodedCourse}/${encodedMaterial}`,
        { method: "DELETE", timeoutMs }
      );
      return validateDeletionResponse(data, { courseId, materialId });
    },

    async askCourseRag({ question, courseId, activeVersions, topK, maxContextTokens }) {
      const config = configProvider();
      if (!config) {
        throw new AiServiceError("AI Service integration is not configured.", {
          code: "AI_SERVICE_NOT_CONFIGURED",
          statusCode: 503,
          retryable: true,
        });
      }

      const normalizedVersions = activeVersions.map((v) => ({
        material_id: String(v.materialId ?? v.material_id),
        index_version: String(v.indexVersion ?? v.index_version),
        total_chunks: Number(v.totalChunks ?? v.total_chunks),
      }));

      const payload = {
        question: String(question).trim(),
        course_id: String(courseId),
        active_versions: normalizedVersions,
        ...(topK !== undefined ? { top_k: topK } : {}),
        ...(maxContextTokens !== undefined ? { max_context_tokens: maxContextTokens } : {}),
      };

      const authorizedPairs = new Set(
        normalizedVersions.map((v) => `${v.material_id}:${v.index_version}`)
      );

      const data = await sendRequest("/internal/rag/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        timeoutMs: config.timeouts.ragMs,
      });

      return validateRagResponse(data, courseId, authorizedPairs);
    },

    async generateQuizDraft({
      courseId,
      activeVersions,
      selectedMaterialIds,
      numQuestions,
      difficulty,
      topic = null,
      language = "en",
      maxContextTokens,
    }) {
      const config = configProvider();
      if (!config) {
        throw new AiServiceError("AI Service integration is not configured.", {
          code: "AI_SERVICE_NOT_CONFIGURED",
          statusCode: 503,
          retryable: true,
        });
      }

      const normalizedVersions = activeVersions.map((v) => ({
        material_id: String(v.materialId ?? v.material_id),
        index_version: String(v.indexVersion ?? v.index_version),
        total_chunks: Number(v.totalChunks ?? v.total_chunks),
      }));

      const normalizedSelectedIds = selectedMaterialIds.map((id) => String(id));

      const payload = {
        course_id: String(courseId),
        active_versions: normalizedVersions,
        selected_material_ids: normalizedSelectedIds,
        num_questions: Number(numQuestions),
        difficulty: String(difficulty),
        topic: typeof topic === "string" && topic.trim() ? topic.trim() : null,
        language: String(language),
        ...(maxContextTokens !== undefined ? { max_context_tokens: maxContextTokens } : {}),
      };

      const selectedSet = new Set(normalizedSelectedIds);
      const authorizedPairs = new Set(
        normalizedVersions
          .filter((v) => selectedSet.has(v.material_id))
          .map((v) => `${v.material_id}:${v.index_version}`)
      );

      const data = await sendRequest("/internal/quiz/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        timeoutMs: config.timeouts.quizMs,
      });

      return validateQuizGenerationResponse(data, courseId, authorizedPairs);
    },
  };
}

export const aiServiceClient = createAiServiceClient();
