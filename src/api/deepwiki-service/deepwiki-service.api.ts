import { getAccessToken } from "#/api/hosted-session";
import type {
  DeepWikiChatCompletionRequest,
  DeepWikiWikiCacheData,
  DeepWikiWikiTaskRequest,
  DeepWikiWikiTaskStatus,
  DeepWikiWikiTaskSubmitResult,
} from "./deepwiki-service.types";

/**
 * HTTP client for the vendored DeepWiki-Open backend
 * (`vendor/deepwiki-open/api/`), run as its own local process — the same
 * "external sibling Python service reached over HTTP" pattern this app
 * already uses for the agent-server and automation backends. Unlike those,
 * DeepWiki isn't proxied through the backend-registry/cloud-proxy layer: it's
 * a standalone local companion process the user runs themselves (see
 * `docs/deepwiki-video-kt-integration.md` for how to start it), so this
 * client talks to it directly at a configurable base URL.
 */
const DEEPWIKI_SERVICE_URL =
  (import.meta.env.VITE_DEEPWIKI_SERVICE_URL as string | undefined) ??
  "http://localhost:8001";

/**
 * Opens what the service has stored about a repository, like the `token` in a
 * request body (`vendor/deepwiki-open/api/repo_access.py`). A header, because
 * an address ends up in logs.
 */
const REPOSITORY_TOKEN_HEADER = "x-repository-token";

/** No byte of a chat answer for this long means the model stopped answering.
 * Covers the wait for the first byte too (DeepWiki may search the index
 * before it starts writing). */
export const CHAT_IDLE_TIMEOUT_MS = 2 * 60 * 1000;
/** Longest any single chat answer may take, even one still trickling in. */
export const CHAT_TOTAL_TIMEOUT_MS = 8 * 60 * 1000;
const repositoryHeaders = (repositoryToken?: string): HeadersInit =>
  repositoryToken ? { [REPOSITORY_TOKEN_HEADER]: repositoryToken } : {};

class DeepWikiServiceError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
    this.name = "DeepWikiServiceError";
  }
}

/**
 * Every call carries the signed-in person's Supabase token: the service costs
 * money and holds private repositories (`vendor/deepwiki-open/api/sign_in.py`).
 * It is not the `token` in a request body, which opens the repository. With
 * nobody signed in the call goes out bare, for a local service that allows it.
 */
async function send(path: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers);
  headers.set("content-type", "application/json");
  const token = await getAccessToken().catch(() => null);
  if (token) headers.set("authorization", `Bearer ${token}`);
  const response = await fetch(`${DEEPWIKI_SERVICE_URL}${path}`, {
    ...init,
    headers,
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new DeepWikiServiceError(
      `DeepWiki request to ${path} failed: ${response.status} ${text}`,
      response.status,
    );
  }
  return response;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  return (await send(path, init)).json() as Promise<T>;
}

/** Reads `event:` / `data:` blocks as they arrive. */
async function* readServerEvents(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<{ event: string; data: string }> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true });
    const blocks = buffer.split("\n\n");
    buffer = blocks.pop() ?? "";
    for (const block of blocks) {
      const field = (name: string) =>
        block
          .split("\n")
          .filter((line) => line.startsWith(`${name}:`))
          .map((line) => line.slice(name.length + 1).trimStart())
          .join("\n");
      yield { event: field("event"), data: field("data") };
    }
  }
}

class DeepWikiService {
  /** Submit a repo for index + wiki generation. Get-or-create — safe to call
   * repeatedly for the same repo/commit; DeepWiki joins an active task or
   * returns the cached result instead of duplicating work. */
  static async submitWikiTask(
    request_: DeepWikiWikiTaskRequest,
  ): Promise<DeepWikiWikiTaskSubmitResult> {
    return request<DeepWikiWikiTaskSubmitResult>("/wiki/tasks", {
      method: "POST",
      body: JSON.stringify(request_),
    });
  }

  static async getWikiTask(
    taskId: string,
    repositoryToken?: string,
  ): Promise<DeepWikiWikiTaskStatus> {
    return request<DeepWikiWikiTaskStatus>(
      `/wiki/tasks/${encodeURIComponent(taskId)}`,
      { headers: repositoryHeaders(repositoryToken) },
    );
  }

  /**
   * Streams task progress via Server-Sent Events until a terminal
   * `completed`/`failed` status. Returns an unsubscribe function. Read with
   * `fetch` because an `EventSource` cannot carry the sign-in.
   */
  static streamWikiTask(
    taskId: string,
    handlers: {
      onProgress: (status: DeepWikiWikiTaskStatus) => void;
      onDone: (status: DeepWikiWikiTaskStatus) => void;
      onError: (status: DeepWikiWikiTaskStatus | Error) => void;
    },
    repositoryToken?: string,
  ): () => void {
    const controller = new AbortController();
    const disconnected = () =>
      handlers.onError(new Error("DeepWiki progress stream disconnected"));

    const read = async () => {
      const { body } = await send(
        `/wiki/tasks/${encodeURIComponent(taskId)}/stream`,
        {
          signal: controller.signal,
          headers: repositoryHeaders(repositoryToken),
        },
      );
      if (!body) throw new Error("no stream");
      for await (const { event, data } of readServerEvents(body)) {
        if (controller.signal.aborted) return;
        if (event === "progress") handlers.onProgress(JSON.parse(data));
        else if (event === "done") {
          handlers.onDone(JSON.parse(data));
          return;
        } else if (event === "error") {
          handlers.onError(JSON.parse(data));
          return;
        }
      }
      if (!controller.signal.aborted) disconnected();
    };
    read()
      .catch(() => {
        if (!controller.signal.aborted) disconnected();
      })
      // Ends the request when the last event has been read.
      .finally(() => controller.abort());

    return () => controller.abort();
  }

  static async getWikiCache(
    owner: string,
    repo: string,
    repoType: string,
    language = "en",
    commitSha?: string,
    repositoryToken?: string,
  ): Promise<DeepWikiWikiCacheData | null> {
    const query = new URLSearchParams({
      owner,
      repo,
      repo_type: repoType,
      language,
      ...(commitSha ? { commit_sha: commitSha } : {}),
    });
    return request<DeepWikiWikiCacheData | null>(`/api/wiki_cache?${query}`, {
      headers: repositoryHeaders(repositoryToken),
    });
  }

  /** One-off, non-streamed chat completion against an already-indexed repo —
   * reuses the same DeepWiki/Claude config Knowledge generation already
   * uses, no new API-key handling. Requires the repo to already be indexed
   * (real for any repo Knowledge has been generated for); throws
   * `DeepWikiServiceError` with status 425 otherwise. */
  static async chatCompletion(
    request_: DeepWikiChatCompletionRequest,
  ): Promise<string> {
    // A model call that stops answering (an upstream stream that stalls
    // behind the proxy, a dropped connection the browser never notices) used
    // to hang its caller forever: Watch KT sat on "writing chapter N" and a
    // finished Knowledge generation never reached the page because a diagram
    // repair was still waiting. The answer streams in as it is written, so
    // silence -- not a slow answer -- is the signal; the total cap only
    // bounds a stream that trickles forever.
    const controller = new AbortController();
    let timedOut = false;
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    const armIdle = () => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, CHAT_IDLE_TIMEOUT_MS);
    };
    const totalTimer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, CHAT_TOTAL_TIMEOUT_MS);
    armIdle();
    try {
      const response = await send("/chat/completions/stream", {
        method: "POST",
        body: JSON.stringify(request_),
        signal: controller.signal,
      });
      // The body is plain concatenated text chunks (research.py's
      // respond_stream), not SSE `data:` framing: join them as they come.
      if (!response.body) return await response.text();
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let text = "";
      for (;;) {
        armIdle();
        const { done, value } = await reader.read();
        if (done) break;
        text += decoder.decode(value, { stream: true });
      }
      return text + decoder.decode();
    } catch (error) {
      if (timedOut) {
        throw new DeepWikiServiceError(
          "DeepWiki request to /chat/completions/stream timed out: the model stopped answering",
          504,
        );
      }
      throw error;
    } finally {
      clearTimeout(idleTimer);
      clearTimeout(totalTimer);
    }
  }
}

export default DeepWikiService;
export { DeepWikiServiceError };
