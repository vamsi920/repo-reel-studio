import axios from "axios";
import { withDeliveryContract } from "#/lib/automation/delivery-contract";
import {
  clearPendingLocalTelemetryRevocation,
  getTelemetryConsent,
  getTelemetryDistinctId,
  getTelemetryDistinctIdForConsentSync,
  type TelemetryConsent,
} from "#/services/telemetry";
import type {
  Automation,
  AutomationRun,
  AutomationSpec,
  AutomationTrigger,
  AutomationsResponse,
  AutomationRunsResponse,
} from "#/types/automation";
import { AUTOMATION_CREATE_ENDPOINT } from "#/manifests/automation-setup";
import { downloadBlob } from "#/utils/utils";
import {
  getAutomationEndpoint,
  getAutomationIdEndpoint,
  getImportExportSpec,
} from "#/manifests/automation-interface";
import type {
  DeploymentCapabilities,
  SetupRequestBody,
  ValidateDraftResponse,
} from "#/manifests/types";
import type { Backend, ResolvedActiveBackend } from "../backend-registry/types";
import {
  signWebhookBody,
  WEBHOOK_LIST_LIMIT,
  WEBHOOK_TEST_PAYLOAD,
  webhookPath,
} from "#/utils/automation-webhook";
import {
  getActiveBackend,
  getEffectiveLocalBackend,
} from "../backend-registry/active-store";
import { NoBackendAvailableError } from "../agent-server-client-options";
import { signUserRequest } from "../hosted-session";
import { callCloudProxy } from "../cloud/proxy";
import {
  AGENT_CANVAS_CLIENT_HEADERS,
  OPENHANDS_TELEMETRY_DISTINCT_ID_HEADER,
} from "../client-source";

const AUTOMATION_BASE_PATH = "/api/automation";

/**
 * The real automation service nests an automation's target repository under
 * `preset_metadata.repos[]` rather than the top-level `repository`/`branch`
 * fields the `Automation` type (and every UI reading it) expects — only the
 * mock server populates those top-level fields directly. Without this, every
 * automation's repository is silently invisible in the UI even though it's
 * genuinely persisted server-side.
 */
interface AutomationPresetRepo {
  url: string;
  provider?: string;
  ref?: string;
}

interface RawAutomation extends Automation {
  preset_metadata?: { repos?: AutomationPresetRepo[] };
}

function normalizeAutomation(raw: RawAutomation): Automation {
  const { preset_metadata: presetMetadata, ...automation } = raw;
  const primaryRepo = presetMetadata?.repos?.[0];
  if (automation.repository || !primaryRepo) {
    return automation;
  }

  return {
    ...automation,
    repository: primaryRepo.url,
    branch: primaryRepo.ref ?? automation.branch,
  };
}

export interface CustomWebhook {
  id: string;
  org_id: string;
  name: string;
  source: string;
  webhook_url: string;
  event_key_expr: string;
  signature_header: string;
  enabled: boolean;
}

export interface AutomationHealthResponse {
  status: "ok" | "error";
  message?: string;
}

type AutomationSdkVersionResponse =
  | string
  | {
      sdk_version?: unknown;
      version?: unknown;
    };

// Local automation calls go to the automation sidecar that
// `scripts/dev-with-automation.mjs` mounts behind the local agent-server.
// Both backends use the same session API key and the same `X-Session-API-Key`
// header for consistency.
const localAutomationAxios = axios.create();

async function buildAutomationRequestHeaders(
  extraHeaders: Record<string, string> = {},
): Promise<Record<string, string>> {
  const telemetryDistinctId = await getTelemetryDistinctId();
  return {
    ...AGENT_CANVAS_CLIENT_HEADERS,
    ...(telemetryDistinctId
      ? { [OPENHANDS_TELEMETRY_DISTINCT_ID_HEADER]: telemetryDistinctId }
      : {}),
    ...extraHeaders,
  };
}

/**
 * Where local automation calls actually go.
 *
 * The registry stores one host per backend, and the local dev stacks do not all
 * put the automation service behind that host: `dev:minimal` registers the bare
 * agent-server (`:18000`), which has no `/api/automation` routes at all, while
 * the full stack fronts both services with an ingress. A host registered by one
 * stack survives in localStorage into the other, so every automation call 404s
 * against a service that is running perfectly well a port away — the page
 * reports the backend as unavailable and nothing can be created.
 *
 * Rather than make the user find and edit the backend entry, probe once: if the
 * registered host does not serve the automation mount but this app's own origin
 * does, use the origin. Both the ingress and the Vite dev proxy route it to the
 * automation service. The fallback is only ever this app's own origin, and only
 * after a probe proves it answers, so nothing is redirected somewhere unproven.
 * When neither answers the registered host is kept, so a genuine outage still
 * surfaces as itself rather than as an error against a different URL.
 */
/**
 * Keyed by host on purpose, mirroring `inFlightResolutions` below. A single
 * shared slot meant that resolving backend B's base URL overwrote whatever
 * had already been confirmed for backend A — so switching back to A (e.g. via
 * the "Manage Backends" UI) found the cache pointing at B's host, treated A as
 * never-resolved, and re-ran the full probe sequence (up to two sequential 5s
 * HTTP GETs) on the next automation call, every single time, even though A
 * had already been verified moments earlier.
 */
const resolvedBaseUrlForHost = new Map<string, string>();
/**
 * Keyed by host on purpose. A single shared promise meant that a call made for
 * one host while another host's probe was still in flight received the *other*
 * host's base URL — so a request built for backend B (carrying B's session key)
 * was sent to backend A.
 */
const inFlightResolutions = new Map<string, Promise<string>>();

function getAppOrigin(): string | null {
  if (typeof window === "undefined") return null;
  return window.location?.origin || null;
}

async function servesAutomationMount(baseURL: string): Promise<boolean> {
  const path = `${AUTOMATION_BASE_PATH}${getAutomationEndpoint("health")}`;
  try {
    // An explicit baseURL makes the interceptor pass this straight through,
    // so this cannot recurse back into resolution.
    const response = await localAutomationAxios.get<AutomationHealthResponse>(
      path,
      { baseURL, timeout: 5000 },
    );
    return response?.data?.status === "ok";
  } catch {
    return false;
  }
}

async function resolveAutomationBaseUrl(host: string): Promise<string> {
  const cached = resolvedBaseUrlForHost.get(host);
  if (cached !== undefined) {
    return cached;
  }
  const pending = inFlightResolutions.get(host);
  if (pending) return pending;

  const resolution = (async () => {
    const origin = getAppOrigin();
    let baseUrl = host;
    let verified: boolean;
    if (!origin || origin === host) {
      // No alternate origin to fall back to, so the host is the only
      // candidate and there is nothing left to verify.
      verified = true;
    } else if (await servesAutomationMount(host)) {
      verified = true;
    } else if (await servesAutomationMount(origin)) {
      baseUrl = origin;
      verified = true;
    } else {
      verified = false;
    }
    // Only cache a resolution once something actually answered. Caching the
    // "neither host nor origin served the mount" outcome forever would pin
    // callers to a dead host even after the real service finishes booting —
    // defeating `useAutomationHealth`'s poll-until-healthy retry.
    if (verified) {
      resolvedBaseUrlForHost.set(host, baseUrl);
    }
    return baseUrl;
  })();
  inFlightResolutions.set(host, resolution);

  try {
    return await resolution;
  } finally {
    inFlightResolutions.delete(host);
  }
}

/** Exposed for tests, which need each case to start from a clean resolution. */
export function __resetAutomationBaseUrlForTests(): void {
  resolvedBaseUrlForHost.clear();
  inFlightResolutions.clear();
}

localAutomationAxios.interceptors.request.use(async (config) => {
  const requestHeaders = await buildAutomationRequestHeaders();
  Object.entries(requestHeaders).forEach(([name, value]) => {
    config.headers.set(name, value);
  });

  // Import uses an explicit baseURL/header pair so its POST, PATCH, and
  // cleanup stay pinned to the backend selected when the mutation started.
  if (config.baseURL) {
    await signUserRequest(config);
    return config;
  }

  // Resolve the local backend on every call so it tracks the
  // currently-active local backend (and any host/key edits made via the
  // manage-backends UI), rather than freezing whatever value the
  // agent-server-config produced at module load time.
  // Using the backend registry (rather than the build-time VITE_SESSION_API_KEY
  // env var) ensures the published npm package picks up the runtime-injected
  // session key that scripts/static-server.mjs seeds into localStorage, fixing
  // the 401 errors reported in issue #829.
  const backend = getEffectiveLocalBackend();
  if (!backend) throw new NoBackendAvailableError();
  // eslint-disable-next-line no-param-reassign
  config.baseURL = await resolveAutomationBaseUrl(backend.host);

  const apiKey = backend.apiKey?.trim();
  if (apiKey) {
    config.headers.set("X-Session-API-Key", apiKey);
  }
  await signUserRequest(config);
  return config;
});

function normalizeAutomationSdkVersion(version: unknown): string | null {
  if (typeof version !== "string") return null;
  const trimmed = version.trim();
  return trimmed || null;
}

function getAutomationSdkVersionFromResponse(
  response: AutomationSdkVersionResponse,
): string | null {
  if (typeof response === "string") {
    return normalizeAutomationSdkVersion(response);
  }
  return (
    normalizeAutomationSdkVersion(response.sdk_version) ??
    normalizeAutomationSdkVersion(response.version)
  );
}

function buildPaginationQuery(limit: number, offset: number): string {
  const params = new URLSearchParams();
  params.set("limit", String(limit));
  params.set("offset", String(offset));
  return params.toString();
}

function buildImportedTrigger(spec: AutomationSpec): AutomationTrigger {
  if (spec.trigger.type === "event") {
    return {
      type: "event",
      source: spec.trigger.source,
      on: spec.trigger.on,
      ...(spec.trigger.filter && { filter: spec.trigger.filter }),
    };
  }

  return {
    type: "cron",
    schedule: spec.trigger.schedule,
    timezone: spec.timezone ?? spec.trigger.timezone ?? "UTC",
  };
}

function generatePendingImportEvent(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return `pending.${crypto.randomUUID()}`;
  }
  return `pending.${Date.now()}.${Math.random().toString(36).slice(2, 10)}`;
}

function buildCreateAutomationRequest(spec: AutomationSpec) {
  if (!spec.prompt) {
    throw new Error("An automation prompt is required for import.");
  }

  const { importDefaults } = getImportExportSpec();
  const repos = spec.repository
    ? [
        {
          url: spec.repository,
          ...(spec.branch && { ref: spec.branch }),
          ...(!spec.repository.includes("://") &&
            !spec.repository.startsWith("git@") && {
              provider: importDefaults.repoProvider,
            }),
        },
      ]
    : undefined;

  return {
    path: `${AUTOMATION_BASE_PATH}${getAutomationEndpoint(
      spec.plugins?.length ? "createPlugin" : "createPrompt",
    )}`,
    body: {
      name: spec.name,
      prompt: withDeliveryContract(spec.prompt),
      // Preset creation defaults to enabled. A unique event trigger keeps the
      // new record inert until the real trigger and disabled state are applied
      // together in the follow-up PATCH.
      trigger: {
        type: "event",
        source: importDefaults.placeholderEventSource,
        on: generatePendingImportEvent(),
      },
      ...(spec.model && { model: spec.model }),
      ...(repos && { repos }),
      ...(spec.plugins?.length && {
        plugins: spec.plugins.map((source) => ({ source })),
      }),
      ...(spec.timeout != null && { timeout: spec.timeout }),
    },
  };
}

/**
 * Pin a request to the backend selected when a multi-step mutation started.
 * The base URL still goes through the same mount resolution as every other
 * local call: an explicit `baseURL` makes the interceptor pass the request
 * straight through, so without this the import POST/PATCH/cleanup and the
 * webhook registration hit the raw registered host — and 404'd on a host that
 * lacks the automation mount even though everything else on the page had
 * already fallen back to this app's origin.
 */
async function buildPinnedLocalConfig(backend: Backend) {
  const apiKey = backend.apiKey.trim();
  return {
    baseURL: await resolveAutomationBaseUrl(backend.host),
    headers: await buildAutomationRequestHeaders(
      apiKey ? { "X-Session-API-Key": apiKey } : {},
    ),
  };
}

async function buildPinnedCloudHeaders(active: ResolvedActiveBackend) {
  return buildAutomationRequestHeaders(
    active.orgId ? { "X-Org-Id": active.orgId } : {},
  );
}

class AutomationService {
  static async syncTelemetryConsent(
    consent: TelemetryConsent = getTelemetryConsent(),
  ): Promise<void> {
    const active = getActiveBackend();
    if (active.backend.kind !== "local") return;

    const frontendDistinctId = await getTelemetryDistinctIdForConsentSync();
    await localAutomationAxios.post(
      `${AUTOMATION_BASE_PATH}/v1/telemetry/consent`,
      {
        consent_granted: consent === "granted",
        frontend_distinct_id: frontendDistinctId,
      },
      { timeout: 5000 },
    );
    if (consent !== "granted" && frontendDistinctId) {
      clearPendingLocalTelemetryRevocation(frontendDistinctId);
    }
  }

  static async getSdkVersion(): Promise<string | null> {
    const active = getActiveBackend();
    const path = `${AUTOMATION_BASE_PATH}/sdk-version`;

    try {
      let response: AutomationSdkVersionResponse;
      if (active.backend.kind === "cloud") {
        response = await callCloudProxy<AutomationSdkVersionResponse>({
          backend: active.backend,
          method: "GET",
          path,
          headers: await buildPinnedCloudHeaders(active),
          timeoutSeconds: 5,
        });
      } else {
        const { data } =
          await localAutomationAxios.get<AutomationSdkVersionResponse>(path, {
            timeout: 5000,
          });
        response = data;
      }

      return getAutomationSdkVersionFromResponse(response);
    } catch {
      return null;
    }
  }

  static async listAutomations(
    params: { limit?: number; offset?: number } = {},
  ): Promise<AutomationsResponse> {
    const { limit = 50, offset = 0 } = params;
    const active = getActiveBackend().backend;

    if (active.kind === "cloud") {
      const response = await callCloudProxy<AutomationsResponse>({
        backend: active,
        method: "GET",
        path: `${AUTOMATION_BASE_PATH}${getAutomationEndpoint("list")}?${buildPaginationQuery(limit, offset)}`,
        headers: await buildAutomationRequestHeaders(),
      });
      return {
        ...response,
        automations: response.automations.map((automation) =>
          normalizeAutomation(automation as RawAutomation),
        ),
      };
    }

    const { data } = await localAutomationAxios.get<AutomationsResponse>(
      `${AUTOMATION_BASE_PATH}${getAutomationEndpoint("list")}`,
      { params: { limit, offset } },
    );
    return {
      ...data,
      automations: data.automations.map((automation) =>
        normalizeAutomation(automation as RawAutomation),
      ),
    };
  }

  static async getAutomations(
    limit = 50,
    offset = 0,
  ): Promise<AutomationsResponse> {
    return AutomationService.listAutomations({ limit, offset });
  }

  static async getAutomation(id: string): Promise<Automation> {
    const active = getActiveBackend().backend;
    const path = `${AUTOMATION_BASE_PATH}${getAutomationIdEndpoint("detail", id)}`;

    if (active.kind === "cloud") {
      const automation = await callCloudProxy<Automation>({
        backend: active,
        method: "GET",
        path,
        headers: await buildAutomationRequestHeaders(),
      });
      return normalizeAutomation(automation as RawAutomation);
    }

    const { data } = await localAutomationAxios.get<Automation>(path);
    return normalizeAutomation(data as RawAutomation);
  }

  static async createAutomation(spec: AutomationSpec): Promise<Automation> {
    const active = getActiveBackend();
    const { path, body } = buildCreateAutomationRequest(spec);

    let created: Automation;
    if (active.backend.kind === "cloud") {
      created = await callCloudProxy<Automation>({
        backend: active.backend,
        method: "POST",
        path,
        body,
        headers: await buildPinnedCloudHeaders(active),
      });
    } else {
      const { data } = await localAutomationAxios.post<Automation>(
        path,
        body,
        await buildPinnedLocalConfig(active.backend),
      );
      created = data;
    }

    const updatePath = `${AUTOMATION_BASE_PATH}${getAutomationIdEndpoint("detail", created.id)}`;
    const updateBody: Partial<Automation> = {
      trigger: buildImportedTrigger(spec),
      enabled: false,
    };

    try {
      if (active.backend.kind === "cloud") {
        return await callCloudProxy<Automation>({
          backend: active.backend,
          method: "PATCH",
          path: updatePath,
          body: updateBody,
          headers: await buildPinnedCloudHeaders(active),
        });
      }

      const { data } = await localAutomationAxios.patch<Automation>(
        updatePath,
        updateBody,
        await buildPinnedLocalConfig(active.backend),
      );
      return data;
    } catch (updateError) {
      try {
        if (active.backend.kind === "cloud") {
          await callCloudProxy<unknown>({
            backend: active.backend,
            method: "DELETE",
            path: updatePath,
            headers: await buildPinnedCloudHeaders(active),
          });
        } else {
          await localAutomationAxios.delete(
            updatePath,
            await buildPinnedLocalConfig(active.backend),
          );
        }
      } catch (cleanupError) {
        throw new AggregateError(
          [updateError, cleanupError],
          "Failed to disable the imported automation and clean it up.",
        );
      }
      throw updateError;
    }
  }

  static async updateAutomation(
    id: string,
    patch: Partial<Automation>,
  ): Promise<Automation> {
    const active = getActiveBackend().backend;
    const path = `${AUTOMATION_BASE_PATH}${getAutomationIdEndpoint("detail", id)}`;
    const body =
      typeof patch.prompt === "string"
        ? { ...patch, prompt: withDeliveryContract(patch.prompt) }
        : patch;

    if (active.kind === "cloud") {
      return callCloudProxy<Automation>({
        backend: active,
        method: "PATCH",
        path,
        body: body as Record<string, unknown>,
        headers: await buildAutomationRequestHeaders(),
      });
    }

    const { data } = await localAutomationAxios.patch<Automation>(path, body);
    return data;
  }

  static async deleteAutomation(id: string): Promise<void> {
    const active = getActiveBackend().backend;
    const path = `${AUTOMATION_BASE_PATH}${getAutomationIdEndpoint("detail", id)}`;

    if (active.kind === "cloud") {
      await callCloudProxy<unknown>({
        backend: active,
        method: "DELETE",
        path,
        headers: await buildAutomationRequestHeaders(),
      });
      return;
    }

    await localAutomationAxios.delete(path);
  }

  static async dispatchAutomation(id: string): Promise<AutomationRun> {
    const active = getActiveBackend().backend;
    const path = `${AUTOMATION_BASE_PATH}${getAutomationIdEndpoint("dispatch", id)}`;

    if (active.kind === "cloud") {
      return callCloudProxy<AutomationRun>({
        backend: active,
        method: "POST",
        path,
        headers: await buildAutomationRequestHeaders(),
      });
    }

    const { data } = await localAutomationAxios.post<AutomationRun>(path);
    return data;
  }

  /**
   * Cancel a pending or running automation run.
   * Backend: POST /api/automation/v1/runs/{run_id}/cancel
   */
  static async cancelAutomationRun(runId: string): Promise<AutomationRun> {
    const active = getActiveBackend().backend;
    const path = `${AUTOMATION_BASE_PATH}/v1/runs/${encodeURIComponent(runId)}/cancel`;

    if (active.kind === "cloud") {
      return callCloudProxy<AutomationRun>({
        backend: active,
        method: "POST",
        path,
        headers: await buildAutomationRequestHeaders(),
      });
    }

    const { data } = await localAutomationAxios.post<AutomationRun>(path);
    return data;
  }

  static async listAutomationRuns(
    id: string,
    params: { limit?: number; offset?: number } = {},
  ): Promise<AutomationRunsResponse> {
    const { limit = 50, offset = 0 } = params;
    const active = getActiveBackend().backend;
    const basePath = `${AUTOMATION_BASE_PATH}${getAutomationIdEndpoint("runs", id)}`;

    if (active.kind === "cloud") {
      return callCloudProxy<AutomationRunsResponse>({
        backend: active,
        method: "GET",
        path: `${basePath}?${buildPaginationQuery(limit, offset)}`,
        headers: await buildAutomationRequestHeaders(),
      });
    }

    const { data } = await localAutomationAxios.get<AutomationRunsResponse>(
      basePath,
      { params: { limit, offset } },
    );
    return data;
  }

  static async getAutomationRuns(
    id: string,
    limit = 50,
    offset = 0,
  ): Promise<AutomationRunsResponse> {
    return AutomationService.listAutomationRuns(id, { limit, offset });
  }

  static async toggleAutomation(
    id: string,
    enabled: boolean,
  ): Promise<Automation> {
    return AutomationService.updateAutomation(id, { enabled });
  }

  static async downloadTarball(id: string, name: string): Promise<void> {
    const active = getActiveBackend().backend;
    const path = `${AUTOMATION_BASE_PATH}${getAutomationIdEndpoint("tarball", id)}`;

    let blob: Blob;
    if (active.kind === "cloud") {
      blob = await callCloudProxy<Blob>({
        backend: active,
        method: "GET",
        path,
        responseType: "blob",
        headers: await buildAutomationRequestHeaders(),
      });
    } else {
      const { data } = await localAutomationAxios.get<Blob>(path, {
        responseType: "blob",
      });
      blob = data;
    }

    // Use the shared helper: the previous inline version never attached the
    // anchor to the document (Firefox ignores `click()` on a detached anchor)
    // and revoked the object URL in the same tick, which can cancel a download
    // that has not started yet.
    downloadBlob(blob, `${name}.tar`);
  }

  /**
   * Ask what this deployment supports, before a setup form renders.
   *
   * The setup endpoints answer a contract authored in `OpenHands/extensions`,
   * so their bodies are camelCase where the rest of this service is snake_case.
   */
  static async getCapabilities(): Promise<DeploymentCapabilities> {
    const active = getActiveBackend().backend;
    const path = `${AUTOMATION_BASE_PATH}${getAutomationEndpoint("capabilities")}`;

    if (active.kind === "cloud") {
      return callCloudProxy<DeploymentCapabilities>({
        backend: active,
        method: "GET",
        path,
        headers: await buildAutomationRequestHeaders(),
      });
    }

    const { data } =
      await localAutomationAxios.get<DeploymentCapabilities>(path);
    return data;
  }

  /**
   * Validate a draft without creating it. An invalid draft is a 200 carrying
   * field-addressed errors; only a malformed envelope is a 4xx.
   */
  static async validateDraft(
    body: SetupRequestBody,
  ): Promise<ValidateDraftResponse> {
    const active = getActiveBackend().backend;
    const path = `${AUTOMATION_BASE_PATH}${getAutomationEndpoint("validate")}`;

    if (active.kind === "cloud") {
      return callCloudProxy<ValidateDraftResponse>({
        backend: active,
        method: "POST",
        path,
        body,
        headers: await buildAutomationRequestHeaders(),
      });
    }

    const { data } = await localAutomationAxios.post<ValidateDraftResponse>(
      path,
      body,
    );
    return data;
  }

  /**
   * Create from a draft a setup form derived. Unlike {@link
   * AutomationService.createAutomation}, which exists for import and has to
   * park the record on a placeholder trigger, this sends the finished record in
   * one request.
   */
  static async createAutomationDraft(
    draft: SetupRequestBody,
  ): Promise<Record<string, unknown>> {
    const body =
      typeof draft.prompt === "string"
        ? { ...draft, prompt: withDeliveryContract(draft.prompt) }
        : draft;
    const active = getActiveBackend().backend;
    const path = `${AUTOMATION_BASE_PATH}${AUTOMATION_CREATE_ENDPOINT}`;

    if (active.kind === "cloud") {
      return callCloudProxy<Record<string, unknown>>({
        backend: active,
        method: "POST",
        path,
        body,
        headers: await buildAutomationRequestHeaders(),
      });
    }

    const { data } = await localAutomationAxios.post<Record<string, unknown>>(
      path,
      body,
    );
    return data;
  }

  /**
   * Registers a custom webhook source with the automation service (fixed
   * platform endpoint, not part of the manifest-declared `InterfaceEndpoints`
   * -- every deployment of this automation-service version has it). Used
   * once per user to wire up Jira's instant triggers: `source: "jira"`
   * becomes the shared ingress every Jira-triggered automation's own
   * `trigger.on`/`trigger.filter` matches against.
   */
  static async createCustomWebhook(body: {
    name: string;
    source: string;
    event_key_expr: string;
  }): Promise<{
    id: string;
    org_id: string;
    webhook_url: string;
    webhook_secret: string | null;
    signature_header: string;
  }> {
    const active = getActiveBackend();
    const path = `${AUTOMATION_BASE_PATH}/v1/webhooks`;

    if (active.backend.kind === "cloud") {
      return callCloudProxy({
        backend: active.backend,
        method: "POST",
        path,
        body,
        headers: await buildPinnedCloudHeaders(active),
      });
    }

    const { data } = await localAutomationAxios.post(
      path,
      body,
      await buildPinnedLocalConfig(active.backend),
    );
    return data;
  }

  /** Custom webhook sources registered with the automation service. */
  static async listCustomWebhooks(): Promise<CustomWebhook[]> {
    const active = getActiveBackend();
    const path = `${AUTOMATION_BASE_PATH}/v1/webhooks?limit=${WEBHOOK_LIST_LIMIT}`;
    const data =
      active.backend.kind === "cloud"
        ? await callCloudProxy<{ webhooks: CustomWebhook[] }>({
            backend: active.backend,
            method: "GET",
            path,
            headers: await buildAutomationRequestHeaders(),
          })
        : (await localAutomationAxios.get<{ webhooks: CustomWebhook[] }>(path))
            .data;
    return data.webhooks ?? [];
  }

  /** New signing secret; the old one stops working immediately. */
  static async rotateWebhookSecret(id: string): Promise<string> {
    const active = getActiveBackend();
    const path = `${AUTOMATION_BASE_PATH}/v1/webhooks/${id}/rotate-secret`;
    const data =
      active.backend.kind === "cloud"
        ? await callCloudProxy<{ webhook_secret: string }>({
            backend: active.backend,
            method: "POST",
            path,
            headers: await buildAutomationRequestHeaders(),
          })
        : (await localAutomationAxios.post<{ webhook_secret: string }>(path))
            .data;
    return data.webhook_secret;
  }

  static async deleteCustomWebhook(id: string): Promise<void> {
    const active = getActiveBackend();
    const path = `${AUTOMATION_BASE_PATH}/v1/webhooks/${id}`;
    if (active.backend.kind === "cloud") {
      await callCloudProxy<unknown>({
        backend: active.backend,
        method: "DELETE",
        path,
        headers: await buildAutomationRequestHeaders(),
      });
      return;
    }
    await localAutomationAxios.delete(path);
  }

  /**
   * Post a signed test event to a webhook, exactly as an outside service
   * would. Returns how many automations it started.
   */
  static async sendWebhookTestEvent(webhook: {
    webhook_url: string;
    signature_header: string;
    secret: string;
  }): Promise<number> {
    const body = JSON.stringify(WEBHOOK_TEST_PAYLOAD);
    const signature = await signWebhookBody(body, webhook.secret);
    const { data } = await localAutomationAxios.post<{
      matched?: number;
      automations_triggered?: number;
    }>(webhookPath(webhook.webhook_url), body, {
      headers: {
        "Content-Type": "application/json",
        [webhook.signature_header]: signature,
      },
      // The body must reach the server byte-for-byte as signed.
      transformRequest: [(raw: string) => raw],
    });
    return data.matched ?? data.automations_triggered ?? 0;
  }

  static async checkHealth(): Promise<AutomationHealthResponse> {
    const active = getActiveBackend().backend;
    const path = `${AUTOMATION_BASE_PATH}${getAutomationEndpoint("health")}`;

    try {
      if (active.kind === "cloud") {
        const response = await callCloudProxy<AutomationHealthResponse>({
          backend: active,
          method: "GET",
          path,
          // Fail fast, matching the local branch's 5s timeout below.
          timeoutSeconds: 5,
          headers: await buildAutomationRequestHeaders(),
        });
        return response;
      }

      const { data } = await localAutomationAxios.get<AutomationHealthResponse>(
        path,
        { timeout: 5000 },
      );
      return data;
    } catch {
      return { status: "error" };
    }
  }
}

export default AutomationService;
