import { useId, useRef } from "react";
import { Download, ExternalLink } from "lucide-react";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import Dialog from "../../components/ui/Dialog";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { externalMaterialUrl } from "../../utils/materialDownloads";

export function StudentMaterialDialog({ material, title = material.title, onClose, onDownload, downloading, downloadError }) {
  const external = Boolean(externalMaterialUrl(material.fileUrl));
  const titleId = useId();
  const closeButton = useRef(null);

  return (
    <Dialog aria-labelledby={titleId} onDismiss={onClose} initialFocusRef={closeButton} className="dialog student-material-dialog">
      <header className="dialog-header">
        <h2 id={titleId}>{title}</h2>
      </header>
      <div className="dialog-body lms-form-stack student-material-preview">
        <div className="student-course-heading-meta">
          <Badge variant={material.type} size="sm" showDot={false} />
          {material.uploadedAt && (
            <time dateTime={material.uploadedAt}>
              {new Date(material.uploadedAt).toLocaleDateString("en-GB", { dateStyle: "medium" })}
            </time>
          )}
        </div>
        {material.description && <p>{material.description}</p>}
        {downloadError && <ErrorBanner message={downloadError} />}
      </div>
      <footer className="dialog-actions">
        <Button ref={closeButton} variant="secondary" size="sm" onClick={onClose}>Close</Button>
        <Button
          variant="primary"
          size="sm"
          icon={external ? ExternalLink : Download}
          loading={downloading}
          onClick={onDownload}
        >
          {external ? "Open link" : "Download material"}
        </Button>
      </footer>
    </Dialog>
  );
}
