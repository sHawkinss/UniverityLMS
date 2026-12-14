import { PortalShell } from "./PortalShell";
import { Topbar } from "./Topbar";
import "../../pages/student/student.css";

export const AppShell = () => <PortalShell portal="student" header={<Topbar />} />;
