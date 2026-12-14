import { useState, useEffect, useCallback, useRef } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { Plus } from "lucide-react";
import { useAuth } from "../../app/AuthContext";
import { Button } from "../../components/ui/Button";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { MessagesInbox } from "./MessagesInbox";
import { MessageThread } from "./MessageThread";
import { NewMessageModal } from "./NewMessageModal";
import { MAX_MESSAGE_LENGTH } from "./MessageComposer";

export const MessagesWorkspace = ({
  basePath,
  title,
  emptySelectionDescription,
  showEmptyThreadAction = true,
  showRecipientCourses = false,
  showRecipientSearch = false,
  showComposeCloseButton,
  recipientLabel,
  recipientPlaceholder,
  emptyRecipientsMessage,
  helperText,
  apiMethods,
}) => {
  const { user } = useAuth();
  const { userId } = useParams();
  const navigate = useNavigate();

  const selectedUserId = userId || "";

  const [conversations, setConversations] = useState([]);
  const [coursesByRecipient, setCoursesByRecipient] = useState(() => new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [searchQuery, setSearchQuery] = useState("");

  const [thread, setThread] = useState(null);
  const activeThread = thread?.userId === selectedUserId ? thread.data : null;
  const [threadLoading, setThreadLoading] = useState(false);
  const [threadError, setThreadError] = useState("");

  const [messageText, setMessageText] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");

  const [showNewModal, setShowNewModal] = useState(false);
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth <= 820 : false
  );

  const threadRequestSeq = useRef(0);
  const sendRequestSeq = useRef(0);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(max-width: 820px)");
    const sync = () => setIsMobile(media.matches);
    sync();
    media.addEventListener?.("change", sync);
    return () => media.removeEventListener?.("change", sync);
  }, []);

  const fetchConversations = useCallback(async () => {
    try {
      const res = await apiMethods.getConversations();
      if (res.status === "success") {
        setConversations(res.data || []);
        setError("");
      }
    } catch (err) {
      setError(err.message || "Failed to load conversations.");
    } finally {
      setLoading(false);
    }
  }, [apiMethods]);

  const fetchThread = useCallback(
    async (targetId) => {
      if (!targetId) {
        setThread(null);
        setThreadError("");
        setThreadLoading(false);
        return;
      }

      const requestSeq = ++threadRequestSeq.current;
      setThreadLoading(true);
      setThreadError("");
      setSendError("");

      try {
        const res = await apiMethods.getMessagesWithUser(targetId);
        if (requestSeq !== threadRequestSeq.current) return;

        if (res.status === "success") {
          setThread({ userId: targetId, data: res.data });
          setConversations((prev) =>
            prev.map((c) =>
              String(c.user?._id) === String(targetId) ? { ...c, unreadCount: 0 } : c
            )
          );
        }
      } catch (err) {
        if (requestSeq !== threadRequestSeq.current) return;
        setThread(null);
        setThreadError(err.message || "Failed to load messages.");
      } finally {
        if (requestSeq === threadRequestSeq.current) {
          setThreadLoading(false);
        }
      }
    },
    [apiMethods]
  );

  useEffect(() => {
    fetchConversations();
  }, [fetchConversations]);

  useEffect(() => {
    if (!showRecipientCourses) return;
    const controller = new AbortController();

    apiMethods.getRecipients({ signal: controller.signal })
      .then(({ data = [] }) => {
        if (controller.signal.aborted) return;
        setCoursesByRecipient(new Map(data.map(({ _id, courses }) => [String(_id), courses])));
      })
      .catch(() => {
        // Inbox and thread requests provide their own loading and error states.
      });

    return () => controller.abort();
  }, [apiMethods, showRecipientCourses]);

  useEffect(() => {
    setMessageText("");
    setSending(false);
    setSendError("");
    if (selectedUserId) {
      setThread(null);
      fetchThread(selectedUserId);
    } else {
      setThread(null);
      setThreadError("");
      setThreadLoading(false);
    }
    return () => {
      threadRequestSeq.current += 1;
      sendRequestSeq.current += 1;
    };
  }, [selectedUserId, fetchThread]);

  const handleSelectConversation = (contactId) => {
    setSendError("");
    navigate(`${basePath}/${contactId}`);
  };

  const handleBackToInbox = () => {
    setThread(null);
    setThreadError("");
    setSendError("");
    navigate(basePath);
  };

  const handleSendMessage = async (e) => {
    if (e) e.preventDefault();
    if (!selectedUserId || sending) return;

    const trimmed = messageText.trim();
    if (!trimmed) {
      setSendError("Message content cannot be empty.");
      return;
    }

    if (trimmed.length > MAX_MESSAGE_LENGTH) {
      setSendError(`Message content cannot exceed ${MAX_MESSAGE_LENGTH} characters.`);
      return;
    }

    const requestSeq = ++sendRequestSeq.current;
    setSending(true);
    setSendError("");

    try {
      const targetId = selectedUserId;
      const res = await apiMethods.sendMessage({
        recipientId: targetId,
        content: trimmed,
      });

      if (requestSeq === sendRequestSeq.current && res.status === "success") {
        setMessageText("");
        await Promise.all([fetchThread(targetId), fetchConversations()]);
      }
    } catch (err) {
      if (requestSeq === sendRequestSeq.current) setSendError(err.message || "Failed to send message.");
    } finally {
      if (requestSeq === sendRequestSeq.current) setSending(false);
    }
  };

  const handleCreateNewConversation = async ({ recipientId, content }) => {
    const res = await apiMethods.sendMessage({ recipientId, content });
    if (res.status === "success") {
      setShowNewModal(false);
      navigate(`${basePath}/${recipientId}`);
      await fetchConversations();
    }
  };

  const searchTerm = searchQuery.trim().toLowerCase();
  const filteredConversations = searchTerm
    ? conversations.filter(({ user, lastMessage }) => (
        user?.fullName?.toLowerCase().includes(searchTerm) ||
        user?.email?.toLowerCase().includes(searchTerm) ||
        lastMessage?.content?.toLowerCase().includes(searchTerm) ||
        coursesByRecipient.get(String(user?._id))?.some((course) => course.toLowerCase().includes(searchTerm))
      ))
    : conversations;

  return (
    <div className="lms-page">
      <div className="lms-page-header">
        <div className="lms-page-header-left">
          <h1>{title}</h1>
        </div>

        <Button
          variant="primary"
          size="sm"
          icon={Plus}
          onClick={() => setShowNewModal(true)}
        >
          New Message
        </Button>
      </div>

      {error && <ErrorBanner message={error} onRetry={fetchConversations} />}

      <div className="lms-chat-shell">
        <MessagesInbox
          conversations={filteredConversations}
          coursesByRecipient={coursesByRecipient}
          showRecipientCourses={showRecipientCourses}
          loading={loading}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          selectedUserId={selectedUserId}
          onSelectConversation={handleSelectConversation}
          isMobileHidden={isMobile && Boolean(selectedUserId)}
        />

        <MessageThread
          selectedUserId={selectedUserId}
          activeThread={activeThread}
          recipientCourses={showRecipientCourses ? activeThread?.recipient?.courses : undefined}
          currentUserId={user?._id}
          threadLoading={threadLoading}
          threadError={threadError}
          onRetryThread={() => fetchThread(selectedUserId)}
          onBackToInbox={handleBackToInbox}
          onOpenNewModal={showEmptyThreadAction ? () => setShowNewModal(true) : undefined}
          messageText={messageText}
          onMessageTextChange={(val) => {
            setMessageText(val);
            if (sendError) setSendError("");
          }}
          onSendMessage={handleSendMessage}
          sending={sending}
          sendError={sendError}
          emptySelectionDescription={emptySelectionDescription}
          isMobileHidden={isMobile && !selectedUserId}
        />
      </div>

      <NewMessageModal
        isOpen={showNewModal}
        showCloseButton={showComposeCloseButton}
        showRecipientSearch={showRecipientSearch}
        onClose={() => setShowNewModal(false)}
        fetchRecipients={apiMethods.getRecipients}
        onSendMessage={handleCreateNewConversation}
        recipientLabel={recipientLabel}
        recipientPlaceholder={recipientPlaceholder}
        emptyRecipientsMessage={emptyRecipientsMessage}
        helperText={helperText}
      />
    </div>
  );
};
