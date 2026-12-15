import type { ActionEvent, ObservationEvent } from "#/types/agent-server/core";
import type { CanvasUIObservation } from "#/types/agent-server/core/base/observation";
import { REDACTED, redactSecrets } from "#/lib/rag/text";

/** The SDK names a client tool's action `ClientAction_<tool name>`. */
const CLIENT_ACTION_PREFIX = "ClientAction_";

const SECRET_KEY =
  /token|secret|password|passwd|api[_-]?key|private[_-]?key|credential|bearer|authorization/i;
/** scheme://user:password@host */
const URL_PASSWORD = /(\b[a-z][a-z\d+.-]*:\/\/[^\s:/@]*:)[^\s/@]+(?=@)/gi;

export const isClientToolAction = (event: ActionEvent): boolean =>
  String(event.action.kind).startsWith(CLIENT_ACTION_PREFIX);

const fieldsOf = (event: ActionEvent): Record<string, unknown> =>
  event.action as unknown as Record<string, unknown>;

/** "test_control: record_finding", or the tool name alone. */
export const getClientToolTitle = (
  toolName: string,
  action?: ActionEvent,
): string => {
  const command = action ? fieldsOf(action).command : undefined;
  return typeof command === "string" && command.trim()
    ? `${toolName}: ${command.trim()}`
    : toolName;
};

function withoutSecrets(value: unknown, key = ""): unknown {
  if (typeof value === "string") {
    return SECRET_KEY.test(key) && value
      ? REDACTED
      : redactSecrets(value).text.replace(URL_PASSWORD, `$1${REDACTED}`);
  }
  if (Array.isArray(value)) return value.map((v) => withoutSecrets(v, key));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, withoutSecrets(v, k)]),
    );
  }
  return value;
}

/**
 * What the agent sent with the command as a JSON block, without the event
 * envelope and with anything that looks like a credential removed. Null when
 * the command carries nothing.
 */
export const getClientToolPayload = (event: ActionEvent): string | null => {
  const { kind, command, payload, rationale, ...rest } = fieldsOf(event);
  const sent = payload === undefined ? rest : payload;
  if (
    !sent ||
    (typeof sent === "object" &&
      Object.values(sent).every((v) => v === null || v === undefined))
  ) {
    return null;
  }
  return `\`\`\`json\n${JSON.stringify(withoutSecrets(sent), null, 2)}\n\`\`\``;
};

export const getClientToolObservationText = (
  event: ObservationEvent<CanvasUIObservation>,
): string => {
  const text = event.observation.content
    .map((c) => (c.type === "text" ? c.text : ""))
    .filter(Boolean)
    .join("\n");
  return event.observation.is_error ? `**Error:**\n${text}` : text;
};
