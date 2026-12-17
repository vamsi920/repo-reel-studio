import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DeepWikiService from "#/api/deepwiki-service/deepwiki-service.api";

const auth = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock("#/lib/data-platform/client", () => ({ supabase: { auth } }));

const send = vi.fn<typeof fetch>();
const person = (access_token: string, is_anonymous = false) => ({
  data: { session: { access_token, user: { is_anonymous } } },
});
const chat = {
  repo_url: "https://github.com/acme/api",
  type: "github" as const,
  token: "repo-token",
  messages: [{ role: "user" as const, content: "hi" }],
};
const sentHeaders = (call = 0) =>
  new Headers(send.mock.calls[call][1]?.headers);

beforeEach(() => {
  vi.stubGlobal("fetch", send);
  send.mockImplementation(async () => Response.json({}));
  auth.getSession.mockResolvedValue(person("person-token"));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const handlers = () => ({
  onProgress: vi.fn(),
  onDone: vi.fn(),
  onError: vi.fn(),
});

function eventStream(...chunks: string[]) {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream({
      start(controller) {
        chunks.forEach((chunk) => controller.enqueue(encoder.encode(chunk)));
        controller.close();
      },
    }),
  );
}

describe("DeepWikiService sign-in", () => {
  it.each([
    ["Ask, diagrams and scripts", () => DeepWikiService.chatCompletion(chat)],
    [
      "generation",
      () => DeepWikiService.submitWikiTask({ ...chat, owner: "a", repo: "b" }),
    ],
    ["task status", () => DeepWikiService.getWikiTask("t")],
    ["finished docs", () => DeepWikiService.getWikiCache("a", "b", "github")],
  ])("sends the person's token for %s", async (_name, call) => {
    await call();

    expect(sentHeaders().get("authorization")).toBe("Bearer person-token");
    expect(sentHeaders().get("content-type")).toBe("application/json");
  });

  it("keeps the repository's token in the body", async () => {
    await DeepWikiService.chatCompletion(chat);

    expect(JSON.parse(String(send.mock.calls[0][1]?.body)).token).toBe(
      "repo-token",
    );
  });

  it.each([
    [
      "finished docs",
      (token?: string) =>
        DeepWikiService.getWikiCache("a", "b", "github", "en", "c", token),
    ],
    [
      "task status",
      (token?: string) => DeepWikiService.getWikiTask("t", token),
    ],
    [
      "task progress",
      async (token?: string) => {
        DeepWikiService.streamWikiTask("t", handlers(), token);
        await vi.waitFor(() => expect(send).toHaveBeenCalled());
      },
    ],
  ])(
    "sends the repository's token in a header for %s, never in the address",
    async (_name, call) => {
      await call("repo-token");

      expect(sentHeaders().get("x-repository-token")).toBe("repo-token");
      expect(sentHeaders().get("authorization")).toBe("Bearer person-token");
      expect(String(send.mock.calls[0][0])).not.toContain("repo-token");

      send.mockClear();
      await call();
      expect(sentHeaders().has("x-repository-token")).toBe(false);
    },
  );

  it("asks for the session on every call, so a renewed one is used", async () => {
    await DeepWikiService.getWikiTask("t");
    auth.getSession.mockResolvedValue(person("renewed"));
    await DeepWikiService.getWikiTask("t");

    expect(sentHeaders(1).get("authorization")).toBe("Bearer renewed");
  });

  it("sends no header for a guest and reports the refusal", async () => {
    auth.getSession.mockResolvedValue(person("guest", true));
    send.mockResolvedValue(Response.json({ detail: "x" }, { status: 401 }));

    await expect(DeepWikiService.chatCompletion(chat)).rejects.toMatchObject({
      status: 401,
    });
    expect(sentHeaders().has("authorization")).toBe(false);
  });
});

describe("DeepWikiService.streamWikiTask", () => {
  it("signs the stream and reads events split across chunks", async () => {
    send.mockResolvedValue(
      eventStream(
        'event: progress\ndata: {"pages_',
        'done":1}\n\nevent: done\ndata: {"pages_done":2}\n\n',
      ),
    );
    const on = handlers();

    DeepWikiService.streamWikiTask("t", on);

    await vi.waitFor(() =>
      expect(on.onDone).toHaveBeenCalledWith({ pages_done: 2 }),
    );
    expect(on.onProgress).toHaveBeenCalledWith({ pages_done: 1 });
    expect(on.onError).not.toHaveBeenCalled();
    expect(sentHeaders().get("authorization")).toBe("Bearer person-token");
  });

  it("passes on a failed task", async () => {
    send.mockResolvedValue(
      eventStream('event: error\ndata: {"status":"failed"}\n\n'),
    );
    const on = handlers();

    DeepWikiService.streamWikiTask("t", on);

    await vi.waitFor(() =>
      expect(on.onError).toHaveBeenCalledWith({ status: "failed" }),
    );
    expect(on.onError).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["is refused", () => new Response("", { status: 401 })],
    [
      "ends early",
      () => eventStream('event: progress\ndata: {"pages_done":1}\n\n'),
    ],
  ])("reports a disconnect when the stream %s", async (_name, answer) => {
    send.mockResolvedValue(answer());
    const on = handlers();

    DeepWikiService.streamWikiTask("t", on);

    await vi.waitFor(() =>
      expect(on.onError).toHaveBeenCalledWith(expect.any(Error)),
    );
  });

  it("says nothing after unsubscribing", async () => {
    const on = handlers();
    send.mockResolvedValue(eventStream('event: done\ndata: {"a":1}\n\n'));

    DeepWikiService.streamWikiTask("t", on)();
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });

    expect(on.onDone).not.toHaveBeenCalled();
    expect(on.onError).not.toHaveBeenCalled();
  });
});
