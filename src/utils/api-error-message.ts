import axios from "axios";

/**
 * Extract the parsed response body from a failed API call.
 *
 * Handles both transports the app uses: local agent-server calls that
 * throw an `AxiosError` (body under `error.response.data`) and cloud
 * calls through the shared TypeScript client that throw an `HttpError`
 * (parsed body directly under `error.response`).
 */
export function getApiErrorBody(error: unknown): unknown {
  if (axios.isAxiosError(error)) return error.response?.data;
  if (error instanceof Error && "response" in error) {
    return (error as { response?: unknown }).response;
  }
  return undefined;
}

/**
 * Pydantic puts "Value error, " in front of every message a validator raises.
 * That is a Python class name, not part of the reason.
 */
export function stripValidationPrefix(message: string): string {
  return message.replace(/(^|; )Value error, /g, "$1");
}

/**
 * Pull the server-provided reason out of a parsed error body. Reads the
 * `message` / `detail` / `error` fields (FastAPI's default validation shape
 * is `{"detail": "..."}`), so callers never surface the raw JSON blob.
 */
export function getApiErrorBodyMessage(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const { message, detail, error } = body as {
    message?: unknown;
    detail?: unknown;
    error?: unknown;
  };
  if (typeof message === "string" && message)
    return stripValidationPrefix(message);
  if (typeof detail === "string" && detail)
    return stripValidationPrefix(detail);
  const validationMessage = getValidationDetailMessage(detail);
  if (validationMessage) return stripValidationPrefix(validationMessage);
  if (typeof error === "string" && error) return stripValidationPrefix(error);
  return null;
}

/**
 * FastAPI answers request-validation failures (422) with
 * `{"detail": [{"loc": [...], "msg": "...", ...}]}`. Join the `msg`s so the
 * user reads the reason, not the serialized array.
 */
function getValidationDetailMessage(detail: unknown): string | null {
  if (!Array.isArray(detail)) return null;
  const messages = detail
    .map((entry) =>
      entry && typeof entry === "object"
        ? (entry as { msg?: unknown }).msg
        : undefined,
    )
    .filter((msg): msg is string => typeof msg === "string" && msg.length > 0);
  return messages.length > 0 ? messages.join("; ") : null;
}

/**
 * Whether a failed call actually reached the server and got an HTTP status
 * back — an SDK `HttpError` (numeric `status` on the error) or an
 * `AxiosError` with a `response`. Such errors are, by definition, not
 * network / CORS failures, whatever their body text happens to say.
 */
export function hasHttpResponseStatus(error: unknown): boolean {
  return getHttpResponseStatus(error) !== undefined;
}

/**
 * The HTTP status the server answered with, or `undefined` when the call
 * never got a response (network / CORS failure, non-HTTP error).
 */
export function getHttpResponseStatus(error: unknown): number | undefined {
  const status = axios.isAxiosError(error)
    ? error.response?.status
    : error instanceof Error
      ? (error as { status?: unknown }).status
      : undefined;
  // Some clients report a failed connection as status 0; only a real
  // response status counts.
  return typeof status === "number" && status > 0 ? status : undefined;
}

/**
 * Whether the server answered with a client error that retrying the same
 * request cannot fix. 408 (timeout) and 429 (rate limit) are the two 4xx
 * codes that are transient by definition, so they stay retryable.
 */
export function isNonRetryableClientError(error: unknown): boolean {
  const status = getHttpResponseStatus(error);
  return (
    status !== undefined &&
    status >= 400 &&
    status < 500 &&
    status !== 408 &&
    status !== 429
  );
}

const HTTP_WRAPPER = /^HTTP request failed \((\d{3})[^)]*\):\s*([\s\S]*)$/;

/**
 * The server's own reason inside the typescript client's message, which reads
 * `HTTP request failed (409 Conflict): {"detail":"..."}`. Many callers pass on
 * `error.message`, so people saw that line as it is. Returns `undefined` for
 * any other text and `null` when the server gave no readable reason.
 */
export function unwrapHttpErrorMessage(
  message: string,
): string | null | undefined {
  const match = HTTP_WRAPPER.exec(message);
  if (!match) return undefined;
  try {
    const body: unknown = JSON.parse(match[2]);
    // A long string body is a proxy's HTML page, not a reason.
    if (typeof body === "string")
      return body && body.length <= 300 && !body.startsWith("<") ? body : null;
    return getApiErrorBodyMessage(body);
  } catch {
    return null;
  }
}

/**
 * Extract a human-readable message from a failed API call. Prefers the
 * server-provided `message`/`detail` fields, then the `Error` message,
 * then `fallback`.
 */
export function getApiErrorMessage(error: unknown, fallback: string): string {
  const bodyMessage = getApiErrorBodyMessage(getApiErrorBody(error));
  if (bodyMessage) return bodyMessage;

  if (error instanceof Error && error.message) return error.message;
  return fallback;
}
