import { useEffect, useState } from "react";
import { Search, Send } from "lucide-react";
import { Modal } from "../../components/ui/Modal";
import { Input } from "../../components/ui/Input";
import { Select } from "../../components/ui/Select";
import { Textarea } from "../../components/ui/Textarea";
import { Button } from "../../components/ui/Button";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { LoadingSpinner } from "../../components/ui/LoadingSpinner";
import { MAX_MESSAGE_LENGTH } from "./MessageComposer";

export const NewMessageModal = ({
  isOpen,
  showCloseButton,
  showRecipientSearch,
  onClose,
  fetchRecipients,
  onSendMessage,
  recipientLabel = "Select Recipient",
  recipientPlaceholder = "-- Choose a Recipient --",
  emptyRecipientsMessage = "No eligible recipients are available.",
  helperText = "Messages will be delivered to the recipient's LMS inbox.",
}) => {
  const [recipients, setRecipients] = useState([]);
  const [loadingRecipients, setLoadingRecipients] = useState(false);
  const [recipientId, setRecipientId] = useState("");
  const [recipientQuery, setRecipientQuery] = useState("");
  const [content, setContent] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setError("");
    setLoadingRecipients(true);
    setRecipientQuery("");

    fetchRecipients()
      .then((res) => {
        if (cancelled) return;
        const list = res?.data || [];
        setRecipients(list);
        setRecipientId((prev) => {
          if (prev && list.some((r) => String(r._id) === String(prev))) return prev;
          return list.length > 0 ? list[0]._id : "";
        });
      })
      .catch((err) => {
        if (!cancelled) {
          setRecipients([]);
          setError(err.message || "Failed to load eligible recipients.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingRecipients(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, fetchRecipients]);

  const searchTerm = recipientQuery.trim().toLowerCase();
  const visibleRecipients = searchTerm
    ? recipients.filter(({ fullName, email, courses }) => (
        fullName?.toLowerCase().includes(searchTerm) ||
        email?.toLowerCase().includes(searchTerm) ||
        courses?.some((course) => course.toLowerCase().includes(searchTerm))
      ))
    : recipients;
  const selectedRecipientId = visibleRecipients.some(({ _id }) => String(_id) === String(recipientId))
    ? recipientId
    : "";

  const handleClose = () => {
    if (sending) return;
    setError("");
    setContent("");
    onClose();
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (sending || loadingRecipients) return;
    setError("");

    if (!selectedRecipientId) {
      setError("Please select a recipient.");
      return;
    }

    const trimmed = content.trim();
    if (!trimmed) {
      setError("Message content cannot be empty.");
      return;
    }

    if (trimmed.length > MAX_MESSAGE_LENGTH) {
      setError(`Message content cannot exceed ${MAX_MESSAGE_LENGTH} characters.`);
      return;
    }

    setSending(true);
    try {
      await onSendMessage({ recipientId: selectedRecipientId, content: trimmed });
      setContent("");
      setError("");
    } catch (err) {
      setError(err.message || "Failed to send message.");
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      showCloseButton={showCloseButton}
      onClose={handleClose}
      title="Compose New Message"
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={handleClose} disabled={sending}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            icon={Send}
            loading={sending}
            disabled={sending || loadingRecipients || visibleRecipients.length === 0 || (showRecipientSearch && !selectedRecipientId)}
            onClick={handleSubmit}
          >
            Send Message
          </Button>
        </>
      }
    >
      <form onSubmit={handleSubmit} className="lms-form-stack">
        {error && <ErrorBanner message={error} />}

        {loadingRecipients ? (
          <LoadingSpinner message="Loading eligible recipients..." />
        ) : recipients.length === 0 ? (
          <div className="lms-info-box">{emptyRecipientsMessage}</div>
        ) : (
          <>
            {showRecipientSearch && (
              <Input
                id="new-message-recipient-search"
                type="search"
                label="Search students"
                placeholder="Name, email, or course"
                icon={Search}
                autoFocus
                value={recipientQuery}
                onChange={(e) => setRecipientQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.preventDefault();
                }}
              />
            )}

            {visibleRecipients.length === 0 ? (
              <p className="lms-field-helper" role="status">No students match your search.</p>
            ) : (
              <Select
                id="new-message-recipient"
                label={recipientLabel}
                value={selectedRecipientId}
                onChange={(e) => setRecipientId(e.target.value)}
              >
                <option value="">{recipientPlaceholder}</option>
                {visibleRecipients.map((r) => (
                  <option key={r._id} value={r._id}>
                    {r.fullName} ({r.courses && r.courses.length > 0 ? r.courses.join(", ") : r.email})
                  </option>
                ))}
              </Select>
            )}

            <Textarea
              id="new-message-content"
              label="Message Content"
              rows={4}
              placeholder="Write your message..."
              value={content}
              onChange={(e) => setContent(e.target.value)}
              helperText={`${helperText} (${content.trim().length}/${MAX_MESSAGE_LENGTH} characters)`}
            />
          </>
        )}
      </form>
    </Modal>
  );
};
