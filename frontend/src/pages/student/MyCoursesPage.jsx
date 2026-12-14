import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigationType, useSearchParams } from "react-router-dom";
import { Search } from "lucide-react";
import { api } from "../../services/api";
import { CourseCard } from "../../components/ui/CourseCard";
import { Button } from "../../components/ui/Button";
import { Input } from "../../components/ui/Input";
import { LoadingSpinner } from "../../components/ui/LoadingSpinner";
import { ErrorBanner } from "../../components/ui/ErrorBanner";

export const MyCoursesPage = () => {
  const [params, setParams] = useSearchParams();
  const { key: locationKey } = useLocation();
  const navigationType = useNavigationType();
  const [previousLocationKey, setPreviousLocationKey] = useState(locationKey);
  const [queryDraft, setQueryDraft] = useState(null);
  const [result, setResult] = useState(null);
  const [retry, setRetry] = useState(0);
  const searchInput = useRef(null);

  if (previousLocationKey !== locationKey) {
    setPreviousLocationKey(locationKey);
    if (navigationType !== "REPLACE") setQueryDraft(null);
  }

  const query = queryDraft ?? params.get("q") ?? "";
  const search = query.trim();
  const hasQuery = Boolean(query);

  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => {
      api.getCourses({ q: search })
        .then(({ data }) => {
          if (current) setResult({ search, retry, courses: data });
        })
        .catch((error) => {
          if (current) setResult({ search, retry, error });
        });
    }, search ? 180 : 0);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [search, retry]);

  const loaded = result?.search === search && result?.retry === retry;
  const courses = loaded ? result.courses : [];

  function updateSearch(nextQuery) {
    const next = new URLSearchParams(params);
    if (nextQuery) next.set("q", nextQuery);
    else next.delete("q");
    next.delete("status");
    setParams(next, { replace: true });
  }

  return (
    <div className="student-courses-page">
      <header className="student-page-heading">
        <h1>My Courses</h1>
      </header>

      <div className="student-course-catalog">
        <div className="student-course-toolbar">
          <Input
            ref={searchInput}
            type="search"
            icon={Search}
            aria-label="Search courses"
            placeholder="Search by course name or code"
            value={query}
            onChange={(event) => {
              const value = event.target.value;
              setQueryDraft(value);
              updateSearch(value);
            }}
          />
          {hasQuery && (
            <Button
              variant="outline"
              onClick={() => {
                setQueryDraft("");
                updateSearch("");
                searchInput.current?.focus();
              }}
            >
              Clear search
            </Button>
          )}
        </div>

        {!loaded ? (
          <LoadingSpinner message="Loading courses…" />
        ) : result.error ? (
          <ErrorBanner message={result.error.message || "Unable to load courses."} onRetry={() => setRetry(retry + 1)} />
        ) : courses.length === 0 ? (
          <p className="student-course-empty" role="status">
            {hasQuery ? "No matching courses" : "No enrolled courses"}
          </p>
        ) : (
          <ul className="portal-course-grid">
            {courses.map((course) => (
              <li key={course._id}>
                <CourseCard
                  to={`/student/courses/${course._id}`}
                  title={course.courseName}
                  code={course.courseCode}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};
