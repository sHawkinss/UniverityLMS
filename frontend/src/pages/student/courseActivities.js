import { createContext } from "react";
import { api } from "../../services/api";

export const CourseActivitiesContext = createContext(null);
export const CourseOutlinePreferencesContext = createContext(null);

export const courseActivitySources = {
  materials: (courseId) => api.getMaterials(courseId),
  assignments: (courseId) => api.getAssignments({ courseId }),
  quizzes: (courseId) => api.getQuizzes({ courseId }),
};

export { courseActivityId } from "../../utils/courseActivityAnchors";
