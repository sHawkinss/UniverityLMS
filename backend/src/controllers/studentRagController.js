import { AiServiceError } from "../services/aiServiceClient.js";
import {
  askStudentCourseAssistant,
  getStudentCourseAssistantStatus,
} from "../services/courseRagService.js";

function mapAiServiceHttpError(error) {
  if (error.code === "AI_SERVICE_TIMEOUT") {
    return {
      statusCode: 504,
      code: "AI_SERVICE_TIMEOUT",
      message: "The AI course assistant took too long to respond. Please try again.",
    };
  }
  if (error.statusCode === 503 || error.code === "AI_SERVICE_UNAVAILABLE" || error.code === "AI_SERVICE_NOT_CONFIGURED" || error.code === "AI_SERVICE_AUTH_FAILED") {
    return {
      statusCode: 503,
      code: "AI_SERVICE_UNAVAILABLE",
      message: "The AI course assistant is temporarily unavailable. Please try again later.",
    };
  }
  return {
    statusCode: 502,
    code: "AI_PROCESSING_FAILED",
    message: "Unable to generate a grounded answer right now. Please try again.",
  };
}

export async function getCourseAssistantStatus(req, res) {
  const data = await getStudentCourseAssistantStatus({
    studentId: req.user._id,
    courseId: req.params.courseId,
  });

  res.status(200).json({
    status: "success",
    data,
  });
}

export async function askCourseAssistant(req, res) {
  try {
    // Only trust courseId from the verified route/enrollment and the student's question text.
    const question = req.body?.question;
    const data = await askStudentCourseAssistant({
      studentId: req.user._id,
      courseId: req.params.courseId,
      question,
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
