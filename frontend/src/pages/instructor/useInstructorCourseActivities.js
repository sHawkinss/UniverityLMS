import { useEffect, useState } from "react";
import { api } from "../../services/api";

const sources = {
  materials: (params, options) => api.getInstructorMaterials(params, options),
  assignments: (params, options) => api.getInstructorAssignments(params, options),
  quizzes: (params, options) => api.getInstructorQuizzes(params, options),
};

export function useInstructorCourseActivities(courseId, revision) {
  const [result, setResult] = useState(null);
  const [retry, setRetry] = useState(0);
  const requestKey = JSON.stringify([courseId, revision, retry]);
  const results = result?.requestKey === requestKey ? result.sources : {};

  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };

    function save(activityType, response) {
      if (controller.signal.aborted) return;
      setResult((previous) => ({
        requestKey,
        sources: {
          ...(previous?.requestKey === requestKey ? previous.sources : {}),
          [activityType]: response,
        },
      }));
    }

    for (const [activityType, load] of Object.entries(sources)) {
      Promise.resolve().then(() => load({ courseId }, options))
        .then(({ data }) => save(activityType, { items: data.map((item) => ({ ...item, activityType })) }))
        .catch((error) => save(activityType, { error }));
    }
    return () => controller.abort();
  }, [courseId, requestKey]);

  return {
    results,
    loaded: Object.keys(sources).every((type) => results[type]),
    retry: () => setRetry((current) => current + 1),
  };
}
