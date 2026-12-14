import { useId } from "react";
import { Link } from "react-router-dom";
import { CourseCardBanner } from "./CourseCardBanner";
import "./courseCard.css";

export function CourseCard({ to, title, code, status, children }) {
  const id = useId();
  const titleId = `${id}-title`;
  const metaId = `${id}-meta`;

  return (
    <Link className="portal-course-card" to={to} aria-labelledby={titleId} aria-describedby={metaId}>
      <CourseCardBanner />
      <div className="portal-course-card-body">
        <h2 id={titleId} className="portal-course-card-title">{title}</h2>
        <div id={metaId} className="portal-course-card-meta">
          <span>{code}</span>
          {status}
        </div>
        {children}
      </div>
    </Link>
  );
}
