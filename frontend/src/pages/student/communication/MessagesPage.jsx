import { useMemo } from "react";
import { api } from "../../../services/api";
import { MessagesWorkspace } from "../../../features/communication/MessagesWorkspace";

export const MessagesPage = () => {
  const apiMethods = useMemo(
    () => ({
      getConversations: api.getConversations,
      getMessagesWithUser: api.getMessagesWithUser,
      sendMessage: api.sendMessage,
      getRecipients: api.getRecipients,
    }),
    []
  );

  return (
    <div className="portal-messages-page">
      <MessagesWorkspace
        basePath="/student/messages"
        title="Messages"
        emptySelectionDescription="Choose a conversation from the inbox."
        showEmptyThreadAction={false}
        recipientLabel="Select Instructor:"
        recipientPlaceholder="Choose an instructor"
        emptyRecipientsMessage="No instructors are available for your active courses."
        helperText=""
        apiMethods={apiMethods}
      />
    </div>
  );
};
