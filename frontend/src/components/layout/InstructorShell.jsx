import { InstructorTopbar } from "./InstructorTopbar";
import { PortalShell } from "./PortalShell";
import "../../pages/instructor/instructor.css";

export const InstructorShell = () => <PortalShell portal="instructor" header={<InstructorTopbar />} />;
