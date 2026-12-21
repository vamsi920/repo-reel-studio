import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useChatAttachmentUpload } from "#/hooks/chat/use-chat-attachment-upload";
import { I18nKey } from "#/i18n/declaration";
import translations from "#/i18n/translation.json";
import { useConversationStore } from "#/stores/conversation-store";

const displayErrorToast = vi.hoisted(() => vi.fn());
const processing = vi.hoisted(() => ({
  processFiles: vi.fn(),
  processImages: vi.fn(),
}));

vi.mock("#/utils/custom-toast-handlers", () => ({ displayErrorToast }));
vi.mock("#/utils/file-processing", () => processing);
// A German user: what they read must come from the translations.
vi.mock("react-i18next", () => {
  const t = (key: string, values: Record<string, unknown> = {}) =>
    (translations as unknown as Record<string, { de: string }>)[key].de.replace(
      /{{(\w+)}}/g,
      (_, name: string) => String(values[name]),
    );
  return { useTranslation: () => ({ t }) };
});

const MB = 1024 * 1024;
const fileOf = (name: string, size: number) => {
  const file = new File(["x"], name, { type: "text/plain" });
  Object.defineProperty(file, "size", { value: size });
  return file;
};
const german = (key: I18nKey, values: Record<string, string> = {}) =>
  Object.entries(values).reduce(
    (text, [name, value]) => text.replace(`{{${name}}}`, value),
    (translations as unknown as Record<string, { de: string }>)[key].de,
  );

describe("useChatAttachmentUpload", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useConversationStore.setState({ images: [], files: [] });
    processing.processFiles.mockResolvedValue({ successful: [], failed: [] });
    processing.processImages.mockResolvedValue({ successful: [], failed: [] });
  });

  it.each([
    {
      problem: "a file that is too large",
      files: [fileOf("a.txt", 4 * MB)],
      arrange: () => {},
      message: () =>
        german(I18nKey.CHAT_INTERFACE$ATTACHMENT_FILES_TOO_LARGE, {
          limit: "3",
          files: "a.txt",
        }),
    },
    {
      problem: "files that are too large together",
      files: [fileOf("a.txt", 2 * MB), fileOf("b.txt", 2 * MB)],
      arrange: () => {},
      message: () =>
        german(I18nKey.CHAT_INTERFACE$ATTACHMENT_TOTAL_TOO_LARGE, {
          total: "4.0",
          limit: "3",
        }),
    },
    {
      problem: "a file that cannot be read",
      files: [fileOf("a.txt", 1)],
      arrange: () =>
        processing.processFiles.mockResolvedValue({
          successful: [],
          failed: [
            { file: fileOf("a.txt", 1), error: new Error("Failed to read") },
          ],
        }),
      message: () =>
        german(I18nKey.CHAT_INTERFACE$ATTACHMENT_READ_FAILED, {
          name: "a.txt",
        }),
    },
    {
      problem: "an unexpected failure",
      files: [fileOf("a.txt", 1)],
      arrange: () => processing.processFiles.mockRejectedValue(new Error("x")),
      message: () => german(I18nKey.CHAT_INTERFACE$ATTACHMENT_UNEXPECTED_ERROR),
    },
  ])("explains $problem in the user's language", async (scenario) => {
    scenario.arrange();
    const { result } = renderHook(() => useChatAttachmentUpload());

    await act(() => result.current.handleUpload(scenario.files));

    expect(displayErrorToast.mock.calls).toEqual([[scenario.message()]]);
  });
});
