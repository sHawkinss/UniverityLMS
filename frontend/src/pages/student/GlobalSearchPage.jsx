import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Search } from "lucide-react";
import { api } from "../../services/api";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Input } from "../../components/ui/Input";
import { LoadingSpinner } from "../../components/ui/LoadingSpinner";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { studentCoursePath } from "./studentCoursePath";

const categories = [
  { id: "all", label: "All results" },
  { id: "materials", label: "Materials" },
  { id: "assignments", label: "Assignments" },
];

function CourseworkResult({ item, category }) {
  const isMaterial = category === "materials";
  const to = isMaterial
    ? `${studentCoursePath(item.courseId?._id)}?${new URLSearchParams({ q: item.title })}`
    : `/student/assignments/${item._id}`;

  return (
    <li className="lms-feed-row">
      <div className="student-coursework-result">
        <div className="student-coursework-result-meta">
          {item.courseId?.courseCode && <span>{item.courseId.courseCode}</span>}
          {isMaterial && item.type && <Badge variant={item.type} size="sm" showDot={false} />}
          {!isMaterial && item.dueDate && (
            <time dateTime={item.dueDate}>
              Due {new Date(item.dueDate).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}
            </time>
          )}
        </div>
        <Link className="student-coursework-result-title" to={to}>{item.title}</Link>
        {item.description && <p className="lms-clamp-2">{item.description}</p>}
      </div>
    </li>
  );
}

export const GlobalSearchPage = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const query = searchParams.get("q")?.trim() ?? "";
  const category = categories.find(({ id }) => id === searchParams.get("category"))?.id ?? "all";
  const [previousQuery, setPreviousQuery] = useState(query);
  const [keyword, setKeyword] = useState(query);
  const [result, setResult] = useState(null);
  const [retry, setRetry] = useState(0);
  const searchInput = useRef(null);

  if (previousQuery !== query) {
    setPreviousQuery(query);
    setKeyword(query);
  }

  useEffect(() => {
    if (!query) return;
    let current = true;

    api.search({ q: query, category: "all" })
      .then(({ data }) => {
        if (current) setResult({ query, retry, data });
      })
      .catch((error) => {
        if (current) setResult({ query, retry, error });
      });

    return () => { current = false; };
  }, [query, retry]);

  const currentResult = result?.query === query && result?.retry === retry ? result : null;
  const loading = Boolean(query) && !currentResult;
  const materials = currentResult?.data?.materials ?? [];
  const assignments = currentResult?.data?.assignments ?? [];
  const counts = { all: materials.length + assignments.length, materials: materials.length, assignments: assignments.length };
  const sections = [
    { id: "materials", title: "Materials", items: materials },
    { id: "assignments", title: "Assignments", items: assignments },
  ];

  function submitSearch(event) {
    event.preventDefault();
    const value = keyword.trim();
    if (!value) return;
    if (value === query) setRetry((current) => current + 1);
    else setSearchParams({ q: value, category });
  }

  function clearSearch() {
    setKeyword("");
    setResult(null);
    setSearchParams({}, { replace: true });
    searchInput.current?.focus();
  }

  return (
    <div className="student-coursework-page">
      <header className="student-page-heading">
        <h1>Search coursework</h1>
      </header>

      <div className="student-coursework-panel">
        <form onSubmit={submitSearch} className="student-course-toolbar student-coursework-form">
          <div className="student-coursework-query">
            <Input
              ref={searchInput}
              type="search"
              icon={Search}
              aria-label="Search materials and assignments"
              placeholder="Search materials and assignments"
              spellCheck={false}
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
            />
            <Button type="submit" variant="primary" loading={loading} disabled={!keyword.trim()}>
              Search
            </Button>
          </div>
          {(query || keyword) && (
            <Button type="button" variant="outline" onClick={clearSearch}>Clear search</Button>
          )}
        </form>

        {!query && <p className="student-coursework-note">Enter a keyword to find materials and assignments across your courses.</p>}
        {loading && <LoadingSpinner message="Searching coursework…" />}
        {currentResult?.error && (
          <ErrorBanner
            message={currentResult.error.message || "Search failed. Please try again."}
            onRetry={() => setRetry((current) => current + 1)}
          />
        )}
        {currentResult?.data && (
          <>
            {counts.all > 0 && (
              <div className="student-coursework-categories" role="group" aria-label="Result type">
                {categories.map(({ id, label }) => (
                  <button
                    key={id}
                    type="button"
                    className={category === id ? "lms-pill-tab active" : "lms-pill-tab"}
                    aria-pressed={category === id}
                    onClick={() => setSearchParams({ q: query, category: id })}
                  >
                    {label} ({counts[id]})
                  </button>
                ))}
              </div>
            )}

            {counts[category] === 0 ? (
              <p className="student-coursework-note" role="status">No matching results.</p>
            ) : (
              <div className="lms-section student-coursework-results">
                {sections.map(({ id, title, items }) => (
                  (category === "all" || category === id) && items.length > 0 && (
                    <section className="lms-section" key={id}>
                      <h2>{title} ({items.length})</h2>
                      <ul className="lms-panel lms-feed-list">
                        {items.map((item) => <CourseworkResult key={item._id} item={item} category={id} />)}
                      </ul>
                    </section>
                  )
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
