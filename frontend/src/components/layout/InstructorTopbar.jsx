import { NavLink } from "react-router-dom";
import { MessagesSquare } from "lucide-react";
import { PortalTopbar } from "./Topbar";
import { roleRoutes } from "../../services/http";

export function InstructorTopbar() {
  return (
    <PortalTopbar
      home={roleRoutes.Instructor}
      navigationLabel="Teaching modules"
      accountLabel="Instructor"
      tools={(
        <NavLink className="portal-header-tool" to="/instructor/messages" aria-label="Messages" title="Messages">
          <MessagesSquare size={19} aria-hidden="true" />
        </NavLink>
      )}
    >
      <NavLink to={roleRoutes.Instructor}>Dashboard</NavLink>
    </PortalTopbar>
  );
}
