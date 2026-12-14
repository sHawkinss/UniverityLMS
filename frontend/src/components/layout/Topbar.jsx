import { useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { ChevronDown, MessagesSquare, Search, UserRound } from "lucide-react";
import { useAuth } from "../../app/AuthContext";
import { ChangePasswordDialog } from "../../features/auth/AuthenticationPage";
import { StudentNotifications } from "../../pages/student/communication/StudentNotifications";

export const PortalTopbar = ({ home, navigationLabel, accountLabel, tools, children }) => {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const account = useRef(null);
  const accountSummary = useRef(null);
  const [passwordDialogOpen, setPasswordDialogOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const displayName = user?.fullName?.trim() || accountLabel;

  useEffect(() => {
    account.current.open = false;
  }, [pathname]);

  useEffect(() => {
    const disclosure = account.current;
    function dismiss(event) {
      if (!disclosure.contains(event.target)) disclosure.open = false;
    }

    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, []);

  function openPasswordDialog() {
    account.current.open = false;
    accountSummary.current.focus();
    setPasswordDialogOpen(true);
  }

  async function signOut() {
    if (loggingOut) return;
    setLoggingOut(true);
    setLogoutError("");
    try {
      await logout();
      navigate("/login");
    } catch (error) {
      setLogoutError(error.message || "Unable to sign out. Please try again.");
      setLoggingOut(false);
    }
  }

  return (
    <>
      <header className="portal-header">
        <div className="portal-header-inner">
          <Link to={home} className="portal-brand">
            <img className="portal-brand-logo" src="/logoUTE.webp" alt="HCM-UTE" width="82" height="82" />
            <span>University LMS</span>
          </Link>

          <nav className="portal-primary-nav" aria-label={navigationLabel}>
            {children}
          </nav>

          <div className="portal-header-tools">
            {tools}
            <details
              className="portal-account"
              ref={account}
              onKeyDown={(event) => {
                if (event.key === "Escape" && event.currentTarget.open) {
                  event.currentTarget.open = false;
                  accountSummary.current.focus();
                }
              }}
            >
              <summary ref={accountSummary} aria-label={`Account options for ${displayName}`}>
                <UserRound size={18} aria-hidden="true" />
                <span>{displayName}</span>
                <ChevronDown size={15} aria-hidden="true" />
              </summary>
              <div className="portal-account-panel">
                {user?.email && <span>{user.email}</span>}
                <button type="button" aria-haspopup="dialog" onClick={openPasswordDialog}>Change password</button>
                <button type="button" disabled={loggingOut} onClick={signOut}>
                  {loggingOut ? "Signing out…" : "Log out"}
                </button>
              </div>
            </details>
          </div>
        </div>
        {logoutError && <p role="alert" className="portal-logout-error">{logoutError}</p>}
      </header>
      {passwordDialogOpen && <ChangePasswordDialog onDismiss={() => setPasswordDialogOpen(false)} />}
    </>
  );
};

export const Topbar = () => (
  <PortalTopbar
    home="/student/courses"
    navigationLabel="Student navigation"
    accountLabel="Student Account"
    tools={(
      <>
        <StudentNotifications />
        <NavLink className="portal-header-tool" to="/student/messages" aria-label="Messages" title="Messages">
          <MessagesSquare size={19} aria-hidden="true" />
        </NavLink>
        <Link className="portal-header-tool" to="/student/search" aria-label="Search coursework" title="Search coursework">
          <Search size={19} aria-hidden="true" />
        </Link>
      </>
    )}
  >
    <NavLink to="/student/courses">My Courses</NavLink>
    <NavLink to="/student/dashboard">Dashboard</NavLink>
  </PortalTopbar>
);
