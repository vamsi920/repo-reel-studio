#!/usr/bin/env node
/**
 * Neo AgentOps Control Tower — collector + governance API.
 *
 * OpenHands agent-server remains the agent runtime and is not modified by this
 * process. AgentOps supplies the observability vocabulary (vendored under
 * `vendor/agentops/semconv/`, MIT). This sidecar is the Neo control layer:
 * it tails the runtime, records runs/spans/audit, evaluates budget and autonomy
 * policy, and exposes the approvals queue and the run controls the UI drives.
 *
 * It is mounted behind the same ingress as the agent-server and the automation
 * backend, at `/api/agentops`, and authenticates with the same
 * `X-Session-API-Key` header they use.
 *
 * Usage:
 *   node scripts/agentops-server.mjs
 *
 * Env:
 *   AGENTOPS_PORT              Port to listen on (default 18002)
 *   AGENT_SERVER_URL           agent-server base URL (default http://127.0.0.1:18000)
 *   SUPABASE_URL                )  Both set → the real Postgres store
 *   SUPABASE_SERVICE_ROLE_KEY   )  (scripts/agentops/supabase-store.mjs) is used.
 *                                  Either unset → falls back to the local
 *                                  JSONL store (scripts/agentops/store.mjs),
 *                                  so the feature still works with zero
 *                                  external setup.
 *   AGENTOPS_STORE_DIR         JSONL store directory, only used by the local
 *                              fallback (default ~/.neodevex/agentops)
 *   LOCAL_BACKEND_API_KEY      Overrides the auto-discovered session API key
 *                              (falls back to the same persisted key file the
 *                              dev launchers already generate and use)
 *   AGENTOPS_CORS_ORIGINS      Comma-separated browser origins allowed to call
 *                              this collector cross-origin (default: the
 *                              production frontend + localhost dev origins —
 *                              see scripts/agentops/cors.mjs)
 */

import { createServer } from "node:http";
import process from "node:process";
import { pathToFileURL } from "node:url";

import { AgentServerClient } from "./agentops/agent-server-client.mjs";
import { Collector } from "./agentops/collector.mjs";
import { AgentOpsStore, DEFAULT_STORE_DIR } from "./agentops/store.mjs";
import {
  SupabaseAgentOpsStore,
  isSupabaseConfigured,
} from "./agentops/supabase-store.mjs";
import {
  applyBudgetApproval,
  buildWorkspaceBudget,
  resolveApprovedHeadroomUsd,
  summarize,
} from "./agentops/policy.mjs";
import {
  RunControlError,
  controlRun,
  resumeAfterApproval,
} from "./agentops/run-control.mjs";
import { applyCorsHeaders, parseAllowedOrigins } from "./agentops/cors.mjs";
import {
  RoutingAnnotationError,
  parseRoutingAnnotation,
  routingAuditRecord,
} from "./agentops/routing-annotation.mjs";

const PORT = Number(process.env.AGENTOPS_PORT || 18002);
const AGENT_SERVER_URL = (
  process.env.AGENT_SERVER_URL || "http://127.0.0.1:18000"
).replace(/\/+$/, "");
const BASE_PATH = "/api/agentops";
const ALLOWED_CORS_ORIGINS = parseAllowedOrigins(
  process.env.AGENTOPS_CORS_ORIGINS,
);

/**
 * The session key this sidecar both presents to the agent-server and requires
 * from its own callers — the same key and the same `X-Session-API-Key` header
 * the agent-server and automation backend use.
 *
 * `LOCAL_BACKEND_API_KEY` is how every launcher passes it (the dev stacks set
 * it when spawning this process; the Docker entrypoint exports the effective
 * key). Only when it is absent — someone running this file by hand — do we
 * reach for the dev launcher's persisted key file, and that import is dynamic
 * so the Docker image does not have to ship `dev-safe.mjs` and its dev-only
 * dependencies.
 */
async function resolveSessionApiKey() {
  if (process.env.LOCAL_BACKEND_API_KEY)
    return process.env.LOCAL_BACKEND_API_KEY;
  try {
    const { getOrCreatePersistedApiKeyFile } = await import("./dev-safe.mjs");
    return getOrCreatePersistedApiKeyFile();
  } catch (error) {
    console.warn(
      `[agentops] No LOCAL_BACKEND_API_KEY and no persisted key (${error.message}). ` +
        "Starting unauthenticated — the agent-server will reject reads if it " +
        "requires a session key.",
    );
    return null;
  }
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(payload),
    // Governance data is per-request truth; a cached Live Runs table is a lie.
    "cache-control": "no-store",
  });
  res.end(payload);
}

/** A malformed request body: the caller's fault, never the server's. */
function badRequestError(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      // Policies are the only writable payload and they are tiny; anything
      // larger is a bug or an attack, not a legitimate request.
      if (size > 1_000_000) {
        reject(badRequestError("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf-8");
      if (!raw) return resolve(null);
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(badRequestError("Body is not valid JSON"));
      }
    });
    req.on("error", reject);
  });
}

/** Budget rollup for one workspace: used / remaining / projected. */

function createStore() {
  if (isSupabaseConfigured()) {
    console.log("[agentops] store: Supabase (real, durable Postgres)");
    return new SupabaseAgentOpsStore();
  }
  console.log(
    "[agentops] store: local JSONL fallback (set SUPABASE_URL + " +
      "SUPABASE_SERVICE_ROLE_KEY to use the real database instead)",
  );
  return new AgentOpsStore();
}

/**
 * Everything a request needs once CORS/OPTIONS has already been handled by
 * the caller (a preflight carries no key, so that check must run first):
 * health, auth, dispatch to the router, and mapping a thrown error to a
 * status code. Split out from `main()` so it is testable without booting a
 * real HTTP server or the collector's background poll loop.
 */
export function createRequestHandler({
  store,
  client,
  collector,
  storeKind,
  apiKey,
}) {
  const routes = createRouter({ store, client, collector, storeKind });

  return async function handleRequest(req, res) {
    let url;
    try {
      url = new URL(req.url ?? "/", "http://localhost");
    } catch {
      // "//" and the like; a rejection here would end the process.
      sendJson(res, 400, { error: "Invalid request URL" });
      return;
    }
    const path = url.pathname.startsWith(BASE_PATH)
      ? url.pathname.slice(BASE_PATH.length) || "/"
      : url.pathname;

    // Liveness is unauthenticated so the UI can distinguish "collector not
    // running" from "collector rejected me" without holding a key.
    if (path === "/health") {
      sendJson(res, 200, {
        status: "ok",
        store: storeKind,
        storeDir: storeKind === "jsonl" ? DEFAULT_STORE_DIR : null,
        agentServerUrl: AGENT_SERVER_URL,
        collector: collector.health(),
      });
      return;
    }

    const provided = req.headers["x-session-api-key"];
    if (apiKey && provided !== apiKey) {
      sendJson(res, 401, { error: "Invalid or missing X-Session-API-Key" });
      return;
    }

    try {
      const handled = await routes(req, res, path, url);
      if (!handled) sendJson(res, 404, { error: `No route for ${path}` });
    } catch (error) {
      // A malformed request body (see readBody's `badRequestError`) is the
      // caller's fault, not the server's — only default to 500 when the
      // thrown error didn't already say otherwise.
      const status = typeof error.status === "number" ? error.status : 500;
      if (status >= 500) {
        console.error(
          `[agentops] ${req.method} ${path} failed:`,
          error.message,
        );
      }
      sendJson(res, status, { error: error.message });
    }
  };
}

async function main() {
  const apiKey = await resolveSessionApiKey();
  const store = createStore();
  const storeKind = isSupabaseConfigured() ? "supabase" : "jsonl";
  const client = new AgentServerClient({
    baseUrl: AGENT_SERVER_URL,
    sessionApiKey: apiKey,
  });
  const collector = new Collector({ client, store });

  const handleRequest = createRequestHandler({
    store,
    client,
    collector,
    storeKind,
    apiKey,
  });

  const server = createServer(async (req, res) => {
    applyCorsHeaders(res, req.headers.origin, ALLOWED_CORS_ORIGINS);
    if (req.method === "OPTIONS") {
      // Preflight only — the real request follows once the browser sees
      // these headers allow it. Nothing to authenticate or route yet.
      res.writeHead(204);
      res.end();
      return;
    }
    await handleRequest(req, res);
  });

  server.listen(PORT, () => {
    console.log(
      `[agentops] Control Tower listening on http://127.0.0.1:${PORT}${BASE_PATH}`,
    );
    console.log(`[agentops] agent-server: ${AGENT_SERVER_URL}`);
    console.log(`[agentops] store:        ${DEFAULT_STORE_DIR}`);
    collector.start();
  });

  const shutdown = () => {
    collector.stop();
    server.close(() => process.exit(0));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

/** A valid ISO time from a `since` query parameter, or undefined. */
function parseSince(value) {
  if (!value) return undefined;
  const time = Date.parse(value);
  return Number.isNaN(time) ? undefined : new Date(time).toISOString();
}

export function createRouter({ store, client, collector, storeKind }) {
  return async function route(req, res, path, url) {
    const method = req.method ?? "GET";
    const now = new Date().toISOString();

    if (method === "GET" && path === "/summary") {
      const [summaryRuns, summaryApprovals] = await Promise.all([
        store.listRuns({ limit: 10000 }),
        store.listApprovals({ state: "all" }),
      ]);
      sendJson(res, 200, {
        ...summarize(
          summaryRuns,
          summaryApprovals,
          now,
          parseSince(url.searchParams.get("since")),
        ),
        collector: collector.health(),
        // Which store is actually serving this data — the UI tells the user
        // when it's the JSONL fallback: that history lasts only as long as
        // this server's own disk does.
        store: storeKind,
      });
      return true;
    }

    if (method === "GET" && path === "/runs") {
      sendJson(res, 200, {
        runs: await store.listRuns({
          status: url.searchParams.get("status") ?? undefined,
          workspaceId: url.searchParams.get("workspace") ?? undefined,
          since: url.searchParams.get("since") ?? undefined,
          limit: Number(url.searchParams.get("limit") ?? 200),
        }),
      });
      return true;
    }

    const runSpansMatch = path.match(/^\/runs\/([^/]+)\/spans$/);
    if (method === "GET" && runSpansMatch) {
      const runId = decodeURIComponent(runSpansMatch[1]);
      if (!(await store.getRun(runId))) {
        sendJson(res, 404, { error: `Unknown run ${runId}` });
        return true;
      }
      sendJson(res, 200, { spans: await store.listSpans(runId) });
      return true;
    }

    // Model-routing decisions reported by the browser's Auto router. Audit
    // only: routing itself happens in the frontend via switch_llm.
    const runRoutingMatch = path.match(/^\/runs\/([^/]+)\/routing$/);
    if (method === "POST" && runRoutingMatch) {
      const runId = decodeURIComponent(runRoutingMatch[1]);
      const run = await store.getRun(runId);
      if (!run) {
        sendJson(res, 404, { error: `Unknown run ${runId}` });
        return true;
      }
      let annotation;
      try {
        annotation = parseRoutingAnnotation(await readBody(req));
      } catch (error) {
        if (!(error instanceof RoutingAnnotationError)) throw error;
        sendJson(res, 400, { error: error.message });
        return true;
      }
      await store.appendAudit(routingAuditRecord({ run, annotation, at: now }));
      sendJson(res, 200, { recorded: true });
      return true;
    }

    const runControlMatch = path.match(
      /^\/runs\/([^/]+)\/(pause|resume|cancel)$/,
    );
    if (method === "POST" && runControlMatch) {
      const runId = decodeURIComponent(runControlMatch[1]);
      const action = runControlMatch[2];
      // Forwards to the runtime only when the runtime will act on it, and
      // records the audit row only then — see scripts/agentops/run-control.mjs.
      try {
        sendJson(
          res,
          200,
          await controlRun({ client, store, runId, action, now }),
        );
      } catch (error) {
        if (!(error instanceof RunControlError)) throw error;
        sendJson(res, error.status, {
          error: error.message,
          runtimeStatus: error.runtimeStatus ?? null,
        });
      }
      return true;
    }

    const runMatch = path.match(/^\/runs\/([^/]+)$/);
    if (method === "GET" && runMatch) {
      const runId = decodeURIComponent(runMatch[1]);
      const run = await store.getRun(runId);
      if (!run) {
        sendJson(res, 404, { error: `Unknown run ${runId}` });
        return true;
      }
      const [runSpans, runAudit, runApprovals] = await Promise.all([
        store.listSpans(runId),
        store.listAudit({ runId }),
        store.listApprovals({ state: "all" }),
      ]);
      sendJson(res, 200, {
        run,
        spans: runSpans,
        audit: runAudit,
        approvals: runApprovals.filter((approval) => approval.runId === runId),
      });
      return true;
    }

    if (method === "GET" && path === "/approvals") {
      sendJson(res, 200, {
        approvals: await store.listApprovals({
          state: url.searchParams.get("state") ?? "pending",
        }),
      });
      return true;
    }

    const approvalMatch = path.match(
      /^\/approvals\/([^/]+)\/(approve|reject)$/,
    );
    if (method === "POST" && approvalMatch) {
      const approvalId = decodeURIComponent(approvalMatch[1]);
      const decision = approvalMatch[2];
      const approval = await store.getApproval(approvalId);
      if (!approval) {
        sendJson(res, 404, { error: `Unknown approval ${approvalId}` });
        return true;
      }
      if (approval.state !== "pending") {
        sendJson(res, 409, {
          error: `Approval ${approvalId} is already ${approval.state}`,
        });
        return true;
      }
      const body = await readBody(req).catch(() => null);
      const reason = typeof body?.reason === "string" ? body.reason : undefined;
      let resumeOutcome = null;

      let approvedBreaches = approval.breaches;

      if (approval.kind === "confirmation") {
        // The runtime is genuinely blocked on this; answering it is what
        // unblocks the agent.
        await client.respondToConfirmation(approval.runId, {
          accept: decision === "approve",
          reason,
        });
      } else if (approval.kind === "budget") {
        if (decision === "approve") {
          // Approving a budget breach raises the limit to cover the overspend
          // plus the operator-supplied headroom, then resumes the run.
          // Without a new limit the collector would halt it again on the
          // next tick. A single tick can breach more than one scope at once
          // (run, agent, workspace), so every breach on the approval gets
          // raised, not just the first. A "run" scope breach is raised only
          // for *this* run (stamped onto its own breach entry as
          // `raisedToUsd`, read back by the collector via
          // `runBudgetOverrideUsd`) rather than through shared policy —
          // `runBudgetUsd` is one workspace-wide setting, so writing to it
          // would silently raise the ceiling for every other run in the
          // workspace too.
          //
          // The UI never lets Approve be clicked without a positive headroom
          // (see `headroomIsValid` in approvals-queue.tsx), but this endpoint
          // is reachable by anything that can send a request, not only that
          // form. Trusting a missing/zero/negative value here would raise the
          // limit to exactly what's already spent, which `evaluateBudgets`
          // breaches on `>=` — the same run would halt again on the very next
          // tick. Validate/default it the same way the UI does before it
          // ever reaches policy.
          const headroom = resolveApprovedHeadroomUsd(
            body?.additionalBudgetUsd,
            (approval.breaches ?? [])[0] ?? null,
          );
          if (!headroom.ok) {
            sendJson(res, 400, { error: headroom.error });
            return true;
          }
          const additionalUsd = headroom.additionalUsd;
          approvedBreaches = (approval.breaches ?? []).map((breach) =>
            breach.scope === "run"
              ? { ...breach, raisedToUsd: breach.usedUsd + additionalUsd }
              : breach,
          );
          const policies = await store.getPolicies();
          await store.setPolicies(
            applyBudgetApproval(policies, approval, additionalUsd),
          );
          // The limit is raised either way; the run only restarts if the
          // runtime will actually take a `/run` (not on a stuck run).
          resumeOutcome = await resumeAfterApproval({
            client,
            runId: approval.runId,
          });
        }
        // Rejecting leaves the run halted — it is already interrupted.
      }

      await store.upsertApproval({
        ...approval,
        breaches: approvedBreaches,
        state: decision === "approve" ? "approved" : "rejected",
        decidedAt: now,
        decisionReason: reason ?? null,
      });

      await store.appendAudit({
        at: now,
        actor: "user",
        action:
          decision === "approve" ? "approval.granted" : "approval.rejected",
        summary:
          `${decision === "approve" ? "Approved" : "Rejected"}: ${approval.title}` +
          (resumeOutcome && !resumeOutcome.resumed
            ? ` (run not resumed: ${resumeOutcome.reason})`
            : ""),
        entityType: "approval",
        entityId: approval.id,
        workspaceId: approval.workspaceId,
        metadata: {
          runId: approval.runId,
          kind: approval.kind,
          reason: reason ?? null,
          ...(resumeOutcome
            ? {
                resumed: resumeOutcome.resumed,
                runtimeStatus: resumeOutcome.status,
              }
            : {}),
        },
      });

      sendJson(res, 200, {
        ok: true,
        approvalId,
        decision,
        ...(resumeOutcome ? { resumed: resumeOutcome.resumed } : {}),
      });
      return true;
    }

    if (method === "GET" && path === "/policies") {
      sendJson(res, 200, await store.getPolicies());
      return true;
    }

    if (method === "PUT" && path === "/policies") {
      const body = await readBody(req);
      if (!body || typeof body !== "object") {
        sendJson(res, 400, { error: "Expected a JSON policies object" });
        return true;
      }
      const saved = await store.setPolicies(body);
      await store.appendAudit({
        at: now,
        actor: "user",
        action: "policy.updated",
        summary: "Workspace/agent policies updated",
        entityType: "policy",
        entityId: "policies",
      });
      sendJson(res, 200, saved);
      return true;
    }

    if (method === "GET" && path === "/budgets") {
      const [runs, policies] = await Promise.all([
        store.listRuns({ limit: 10000 }),
        store.getPolicies(),
      ]);
      const workspaceIds = new Set(runs.map((run) => run.workspaceId));
      for (const id of Object.keys(policies.workspaces)) {
        workspaceIds.add(id);
      }
      // One run listing serves every workspace. Re-listing per workspace
      // was a full table read (up to 10k rows) per workspace on every poll
      // from every open Budgets tab.
      const budgets = await Promise.all(
        [...workspaceIds].map(async (workspaceId) =>
          buildWorkspaceBudget({
            workspaceId,
            policy: await store.getWorkspacePolicy(workspaceId),
            runs,
            now,
          }),
        ),
      );
      sendJson(res, 200, { budgets, agents: policies.agents });
      return true;
    }

    if (method === "GET" && path === "/audit") {
      sendJson(res, 200, {
        audit: await store.listAudit({
          entityId: url.searchParams.get("entity") ?? undefined,
          workspaceId: url.searchParams.get("workspace") ?? undefined,
          since: url.searchParams.get("since") ?? undefined,
          limit: Number(url.searchParams.get("limit") ?? 500),
        }),
      });
      return true;
    }

    return false;
  };
}

// Only run the server when this file is executed directly (`node
// scripts/agentops-server.mjs`), not when a test imports it for
// `createRouter`/`createRequestHandler` — matching the guard `dev-safe.mjs`
// and other launcher scripts in this repo already use.
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((error) => {
    console.error(`[agentops] failed to start: ${error.message}`);
    process.exitCode = 1;
  });
}
