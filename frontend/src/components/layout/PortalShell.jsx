import { Outlet } from "react-router-dom";
import "../../styles/academicPortal.css";

export const PortalShell = ({ portal, header }) => {
  const mainId = `${portal}-main`;

  return (
    <div className={`lms-workspace lms-portal-${portal} ${portal}-workspace portal-shell`}>
      <a className="skip-link" href={`#${mainId}`}>Skip to main content</a>
      {header}
      <main id={mainId} tabIndex={-1} className="lms-main portal-main">
        <div className="lms-main-inner">
          <Outlet />
        </div>
      </main>
      <footer className="portal-footer">
        <div className="portal-footer-inner">
          <div>
            <p className="portal-footer-label">University LMS</p>
            <p>Project on Software Engineering · Group 18</p>
          </div>
          <div className="portal-footer-supervisor">
            <p className="portal-footer-label">Project Supervisor</p>
            <p>Dr. Le Van Vinh</p>
          </div>
        </div>
        <p className="portal-footer-copyright">Copyright © 2026 University LMS</p>
      </footer>
    </div>
  );
};
