import { describe, expect, it } from "vitest";
import { I18nKey } from "#/i18n/declaration";
import {
  getAcpErrorHeaderKey,
  getAuthRecoveryPath,
  getRecoveryLabelKey,
} from "#/utils/acp-error-codes";

describe("acp-error-codes", () => {
  it("maps the auth code to the auth header key", () => {
    expect(getAcpErrorHeaderKey("ACPAuthRequired")).toBe(
      I18nKey.ERROR$ACP_AUTH_REQUIRED_TITLE,
    );
  });

  it("maps other ACP codes to the generic agent-error header", () => {
    for (const code of [
      "ACPSpawnError",
      "ACPInitError",
      "ACPPromptError",
      "UsagePolicyRefusal",
    ]) {
      expect(getAcpErrorHeaderKey(code)).toBe(
        I18nKey.CHAT_INTERFACE$AGENT_ERROR_MESSAGE,
      );
    }
  });

  it("maps rate-limit and unavailability codes to their own headers", () => {
    expect(getAcpErrorHeaderKey("LLMRateLimitError")).toBe(
      I18nKey.ERROR$LLM_RATE_LIMITED_TITLE,
    );
    expect(getAcpErrorHeaderKey("LLMServiceUnavailableError")).toBe(
      I18nKey.ERROR$LLM_UNAVAILABLE_TITLE,
    );
    expect(getAcpErrorHeaderKey("LLMTimeoutError")).toBe(
      I18nKey.ERROR$LLM_UNAVAILABLE_TITLE,
    );
  });

  it("maps other litellm-originated codes to the generic agent-error header", () => {
    for (const code of ["LLMBadRequestError", "LLMContextWindowExceedError"]) {
      expect(getAcpErrorHeaderKey(code)).toBe(
        I18nKey.CHAT_INTERFACE$AGENT_ERROR_MESSAGE,
      );
    }
  });

  it("leads each refused credential to the page that fixes it", () => {
    expect(getAuthRecoveryPath("LLMAuthenticationError")).toBe("/settings/llm");
    expect(getAuthRecoveryPath("ACPAuthRequired")).toBe("/settings/agents");
    expect(getAuthRecoveryPath("LLMRateLimitError")).toBeNull();
    expect(getAuthRecoveryPath(null)).toBeNull();
  });

  it("returns null for unknown, empty, or missing codes", () => {
    expect(getAcpErrorHeaderKey(null)).toBeNull();
    expect(getAcpErrorHeaderKey(undefined)).toBeNull();
    expect(getAcpErrorHeaderKey("")).toBeNull();
    expect(getAcpErrorHeaderKey("RequestError")).toBeNull();
  });
  it("sends a tool that does not answer to the MCP page", () => {
    for (const code of ["NeoToolUnavailable", "McpError"]) {
      expect(getAcpErrorHeaderKey(code)).toBe(
        I18nKey.ERROR$TOOL_UNAVAILABLE_TITLE,
      );
      expect(getAuthRecoveryPath(code)).toBe("/mcp");
      expect(getRecoveryLabelKey(code)).toBe(I18nKey.ERROR$TOOL_OPEN_MCP);
    }
  });
});
