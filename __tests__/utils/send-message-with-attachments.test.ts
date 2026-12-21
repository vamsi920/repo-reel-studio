import { beforeEach, describe, expect, it, vi } from "vitest";
import { uploadFilesToConversation } from "#/api/conversation-file-upload.api";
import AgentServerConversationService from "#/api/conversation-service/agent-server-conversation-service.api";
import { displayErrorToast } from "#/utils/custom-toast-handlers";
import { sendMessageWithAttachments } from "#/utils/send-message-with-attachments";

vi.mock("#/api/conversation-file-upload.api", () => ({
  resolveConversationRuntime: vi.fn(async () => null),
  uploadFilesToConversation: vi.fn(),
}));
vi.mock(
  "#/api/conversation-service/agent-server-conversation-service.api",
  () => ({ default: { sendMessage: vi.fn(async () => undefined) } }),
);
vi.mock("#/utils/custom-toast-handlers", () => ({
  displayErrorToast: vi.fn(),
}));

/** Shows which translation was asked for, and with what. */
const t = ((key: string, values?: object) =>
  values ? `${key} ${JSON.stringify(values)}` : key) as never;

describe("sendMessageWithAttachments", () => {
  beforeEach(() => vi.clearAllMocks());

  it("names the file that could not be uploaded, with the server's own reason", async () => {
    vi.mocked(uploadFilesToConversation).mockResolvedValue({
      uploaded_files: ["ok.txt"],
      skipped_files: [
        {
          name: "bad.txt",
          reason:
            'HTTP request failed (403 Forbidden): {"detail":"Read-only folder"}',
        },
      ],
    });

    await sendMessageWithAttachments({
      conversationId: "conv-1",
      content: "see attached",
      images: [],
      files: [new File(["x"], "ok.txt"), new File(["x"], "bad.txt")],
      imagesMarkedUploadAsFile: [],
      t,
    });

    expect(displayErrorToast).toHaveBeenCalledExactlyOnceWith(
      'CHAT_INTERFACE$ATTACHMENT_UPLOAD_FAILED {"name":"bad.txt","reason":"Read-only folder"}',
    );
    expect(AgentServerConversationService.sendMessage).toHaveBeenCalled();
  });
});
