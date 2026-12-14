import { FileType, FileVideoCamera, FolderClosed, Link2 } from "lucide-react";
import { externalMaterialUrl } from "../../utils/materialDownloads";

export function MaterialIcon({ material, size = 25 }) {
  const Icon = material.type === "Video" ? FileVideoCamera
    : externalMaterialUrl(material.fileUrl) ? Link2
    : material.type === "Attachment" || /\.pdf(?:[?#]|$)/i.test(material.fileName || material.fileUrl || "") ? FileType
    : FolderClosed;

  return <Icon className="lms-material-icon" size={size} strokeWidth={1.8} aria-hidden="true" />;
}
