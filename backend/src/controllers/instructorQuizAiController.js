import { createHash } from "node:crypto";
import { authError } from "../config/auth.js";
import AuthRateLimit from "../models/AuthRateLimit.js";
import { AiServiceError } from "../services/aiServiceClient.js";
import {
  generateInstructorQuizDraft,
  getInstructorCourseQuizMaterials,
} from "../services/instructorQuizAiService.js";

const DEFAULT_RATE_LIMIT_MAX = 20;
const DEFAULT_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function quizGenerateRateLimit(req, res, next) {
  const limit = parsePositiveInt(process.env.AI_QUIZ_RATE_LIMIT_MAX, DEFAULT_RATE_LIMIT_MAX);
  const windowMs = parsePositiveInt(
    process.env.AI_QUIZ_RATE_LIMIT_WINDOW_MS,
    DEFAULT_RATE_LIMIT_WINDOW_MS
  );
  const key = String(req.user?._id || req.ip || "unknown");
  const bucket = Math.floor(Date.now() / windowMs);
  const _id = createHash("sha256")
    .update(`instructor-quiz-generate:${key}:${bucket}`)
    .digest("hex");
  const expiresAt = new Date((bucket + 1) * windowMs);

  Promise.resolve()
    .then(async () => {
      let entry;
      try {
        entry = await AuthRateLimit.findOneAndUpdate(
          { _id },
          { $inc: { count: 1 }, $setOnInsert: { expiresAt } },
          { upsert: true, returnDocument: "after" }
        );
      } catch (error) {
        if (error.code !== 11000) throw error;
        entry = await AuthRateLimit.findOneAndUpdate(
          { _id },
          { $inc: { count: 1 } },
          { returnDocument: "after" }
        );
      }

      if (entry.count > limit) {
        res.set(
          "Retry-After",
          String(Math.max(1, Math.ceil((expiresAt.getTime() - Date.now()) / 1000)))
        );
        return next(
          authError(
            429,
            "RATE_LIMITED",
            "Too many quiz generation requests. Please wait a few minutes and try again."
          )
        );
      }
      return next();
    })
    .catch(next);
}

function mapAiServiceHttpError(error) {
  if (error.code === "AI_SERVICE_TIMEOUT") {
    return {
      statusCode: 504,
      code: "AI_SERVICE_TIMEOUT",
      message: "AI quiz generation timed out. Try generating fewer questions or retry shortly.",
    };
  }
  if (
    error.statusCode === 503 ||
    error.code === "AI_SERVICE_UNAVAILABLE" ||
    error.code === "AI_SERVICE_NOT_CONFIGURED" ||
    error.code === "AI_SERVICE_AUTH_FAILED"
  ) {
    return {
      statusCode: 503,
      code: "AI_SERVICE_UNAVAILABLE",
      message: "The AI quiz generator is temporarily unavailable. Please try again later.",
    };
  }
  if (error.statusCode === 422) {
    return {
      statusCode: 422,
      code: "AI_QUIZ_INVALID_REQUEST",
      message: "Quiz generation parameters could not be processed. Please review your selections.",
    };
  }
  return {
    statusCode: 502,
    code: "AI_PROCESSING_FAILED",
    message: "Unable to generate quiz questions right now. Please try again.",
  };
}

export async function getCourseQuizAiMaterials(req, res) {
  const data = await getInstructorCourseQuizMaterials({
    instructorId: req.user._id,
    courseId: req.params.courseId,
  });

  res.status(200).json({
    status: "success",
    data,
  });
}

export async function generateCourseQuizDraft(req, res) {
  try {
    // Whitelist only instructor configuration fields; active index versions are
    // always resolved server-side from MongoDB.
    const body = req.body ?? {};
    const data = await generateInstructorQuizDraft({
      instructorId: req.user._id,
      courseId: req.params.courseId,
      materialIds: body.materialIds,
      numQuestions: body.numQuestions,
      difficulty: body.difficulty,
      topic: body.topic,
      language: body.language,
    });

    res.status(200).json({
      status: "success",
      data,
    });
  } catch (error) {
    if (error instanceof AiServiceError) {
      const mapped = mapAiServiceHttpError(error);
      return res.status(mapped.statusCode).json({
        status: "error",
        code: mapped.code,
        message: mapped.message,
      });
    }
    throw error;
  }
}
