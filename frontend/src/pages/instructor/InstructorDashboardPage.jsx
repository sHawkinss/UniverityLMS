import { useState, useEffect, useCallback } from "react";
import { api } from "../../services/api";
import { LoadingSpinner } from "../../components/ui/LoadingSpinner";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { InstructorCourseCatalog } from "./InstructorCourseCatalog";

export const InstructorDashboardPage = () => {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const fetchDashboard = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await api.getInstructorDashboard();
      if (res.status === "success") {
        setData(res.data);
      }
    } catch (err) {
      setError(err.message || "Failed to load instructor dashboard.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchDashboard();
  }, [fetchDashboard]);

  const { instructor = {}, stats = {} } = data ?? {};
  const metrics = [
    ["Active Courses", stats.assignedCourses],
    ["Enrolled Students", stats.uniqueStudents],
    ["Awaiting Grading", stats.pendingGrading],
    ["Open Quizzes", stats.activeQuizzes],
  ];

  return (
    <div className="lms-page">
      <div className="lms-page-header">
        <div className="lms-page-header-left">
          <h1>Welcome back, {instructor.fullName || "Instructor"}</h1>
        </div>
      </div>

      {loading ? (
        <LoadingSpinner message="Loading dashboard summary..." />
      ) : error ? (
        <ErrorBanner message={error} onRetry={fetchDashboard} />
      ) : (
        <div className="lms-metric-strip">
          {metrics.map(([label, count]) => (
            <div className="lms-metric-cell" key={label}>
              <span className="lms-metric-label">{label}</span>
              <span className="lms-metric-value">{count ?? 0}</span>
            </div>
          ))}
        </div>
      )}

      <InstructorCourseCatalog />
    </div>
  );
};
