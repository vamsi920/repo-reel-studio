import type { ConnectorManifest } from "./connector-registry/index.ts";
import { signAwsRequest } from "./aws-sigv4.ts";
import {
  fetchAllowed,
  interpolateHeaders,
  interpolatePath,
  interpolateValue,
  resolveBaseUrl,
  TemplateError,
  type TemplateContext,
} from "./template.ts";

/** Matches PROBE_TIMEOUT_MS in src/hooks/query/use-backends-health.ts. */
const PROBE_TIMEOUT_MS = 4000;

export interface ProbeCheck {
  id: string;
  ok: boolean;
  labelKey: string;
  detail?: string;
  observed?: string | number;
  expected?: string | number;
}

export interface ProbeResult {
  ok: boolean;
  vantage: "browser" | "edge" | "runtime";
  latencyMs: number;
  checks: ProbeCheck[];
  remediation?: {
    codeKey: string;
    steps: { kind: string; targetKey: string; value?: string }[];
    agentActionable: boolean;
  };
  grantedScopes?: string[];
  missingScopes?: string[];
  serverVersion?: string;
  clockSkewMs?: number;
  probedAt: string;
}

function readPointer(body: unknown, pointer: string): unknown {
  // RFC 6901-ish: "/a/0/b". Enough for the manifests, without pulling a dep.
  const parts = pointer.split("/").filter(Boolean);
  let current: unknown = body;
  for (const part of parts) {
    if (current === null || current === undefined) return undefined;
    if (Array.isArray(current)) {
      const index = Number.parseInt(part, 10);
      if (Number.isNaN(index)) return undefined;
      current = current[index];
    } else if (typeof current === "object") {
      current = (current as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return current;
}

/**
 * Applies the auth style the manifest declares.
 *
 * Every one of these puts the credential in a header. That is not an
 * accident: the template interpolator refuses to place a secret field into a
 * URL, so a manifest cannot express "pass the key as a query parameter" even
 * if the vendor's documentation suggests it.
 */
function authHeaders(
  manifest: ConnectorManifest,
  config: Record<string, string>,
  credentials: Record<string, string>,
): Record<string, string> {
  if (manifest.id === "okta") {
    return { Authorization: `SSWS ${credentials.apiToken ?? ""}` };
  }
  // Its SAS token is not a header credential, see `sasUrl`.
  if (manifest.id === "azure-blob") return {};
  switch (manifest.authKind) {
    case "oauth2-pkce":
    case "oauth2-client-credentials":
    case "bearer-token":
      return {
        Authorization: `Bearer ${credentials.accessToken ?? credentials.token ?? credentials.botToken ?? ""}`,
      };
    case "api-key": {
      // Vendors disagree about the header name; the manifest id decides.
      if (manifest.id === "pinecone") return { "Api-Key": credentials.apiKey ?? "" };
      if (manifest.id === "anthropic") return { "x-api-key": credentials.apiKey ?? "" };
      if (manifest.id === "google-gemini")
        return { "x-goog-api-key": credentials.apiKey ?? "" };
      if (manifest.id === "azure-openai") return { "api-key": credentials.apiKey ?? "" };
      if (manifest.id === "qdrant") return { "api-key": credentials.apiKey ?? "" };
      if (manifest.id === "elasticsearch")
        return { Authorization: `ApiKey ${credentials.apiKey ?? ""}` };
      if (manifest.id === "datadog")
        return {
          "DD-API-KEY": credentials.apiKey ?? "",
          ...(credentials.appKey ? { "DD-APPLICATION-KEY": credentials.appKey } : {}),
        };
      if (manifest.id === "linear")
        return { Authorization: credentials.apiKey ?? "" };
      return { Authorization: `Bearer ${credentials.apiKey ?? ""}` };
    }
    case "basic": {
      // Not a secret field, so the form saves it with the config.
      const user = credentials.username ?? config.username ?? "";
      const pass = credentials.password ?? credentials.apiToken ?? "";
      return { Authorization: `Basic ${btoa(`${user}:${pass}`)}` };
    }
    default:
      return {};
  }
}

/** Signing names of the AWS services in the registry. */
const AWS_SERVICES: Record<string, string> = {
  "aws-s3": "s3",
  "aws-bedrock": "bedrock",
  "aws-secrets-manager": "secretsmanager",
};

/**
 * An Azure SAS token is the signed part of a query string; Azure reads it
 * nowhere else. This is the one credential that goes into a URL, here and not
 * through a manifest template (`template.ts` still refuses those). The URL is
 * only handed to `fetch`: results carry the one without the token, and error
 * messages, which quote the requested URL, go through `withoutSas`.
 */
function sasUrl(url: string, sasToken: string): string {
  const sas = sasToken.trim().replace(/^\?/, "").replace(/#.*$/, "");
  return `${url}${url.includes("?") ? "&" : "?"}${sas}`;
}

function withoutSas(message: string, sasToken: string | undefined): string {
  if (!sasToken) return message;
  return message
    .replace(/\?[^\s)"']*/g, "?…")
    .replaceAll(sasToken.trim(), "…");
}

const ENTRA_TOKEN_URL =
  "https://login.microsoftonline.com/{{tenantId}}/oauth2/v2.0/token";

/** Client credentials flow: Graph takes an access token, never the secret. */
async function signInToEntra(
  config: Record<string, string>,
  credentials: Record<string, string>,
  signal: AbortSignal,
): Promise<{ status: number; accessToken?: string }> {
  const response = await fetchAllowed(
    interpolatePath(ENTRA_TOKEN_URL, { config, credentials, params: {} }),
    {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: config.clientId ?? "",
        client_secret: credentials.clientSecret ?? "",
        scope: "https://graph.microsoft.com/.default",
      }).toString(),
      signal,
    },
    "entra-id",
  );
  const body = await response.json().catch(() => null);
  return {
    status: response.status,
    accessToken: response.ok ? body?.access_token : undefined,
  };
}

function extractScopes(
  manifest: ConnectorManifest,
  response: Response,
  body: unknown,
): string[] | undefined {
  const spec = (manifest.probe as { scopeSource?: unknown }).scopeSource as
    | { from: "header"; name: string; separator: string }
    | { from: "json"; pointer: string; separator?: string }
    | undefined;
  if (!spec) return undefined;

  if (spec.from === "header") {
    const raw = response.headers.get(spec.name);
    // A missing header means "no scopes header was returned" (e.g. the
    // vendor never echoes one on a rejected credential), not "zero scopes
    // granted" -- the caller must be able to tell those apart, since a real
    // empty grant should still produce a "missing everything" message while
    // an absent header should suppress the scope check entirely.
    if (!raw) return undefined;
    return raw
      .split(spec.separator)
      .map((scope) => scope.trim())
      .filter(Boolean);
  }

  const value = readPointer(body, spec.pointer);
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === "string") {
    return value
      .split(spec.separator ?? " ")
      .map((scope) => scope.trim())
      .filter(Boolean);
  }
  return undefined;
}

function extractVersion(
  manifest: ConnectorManifest,
  response: Response,
  body: unknown,
): string | undefined {
  const spec = (manifest.probe as { versionSource?: unknown }).versionSource as
    | { from: "header"; name: string }
    | { from: "json"; pointer: string }
    | undefined;
  if (!spec) return undefined;
  if (spec.from === "header") return response.headers.get(spec.name) ?? undefined;
  const value = readPointer(body, spec.pointer);
  return typeof value === "string" ? value : undefined;
}

function remediationForStatus(status: number) {
  if (status === 401) {
    return {
      codeKey: "PROBE$REMEDIATION_UNAUTHORIZED",
      steps: [{ kind: "console", targetKey: "PROBE$REMEDIATION_RECONNECT" }],
      agentActionable: false,
    };
  }
  if (status === 403) {
    return {
      codeKey: "PROBE$REMEDIATION_FORBIDDEN",
      steps: [{ kind: "console", targetKey: "PROBE$REMEDIATION_GRANT_SCOPES" }],
      agentActionable: false,
    };
  }
  if (status === 429) {
    return {
      codeKey: "PROBE$REMEDIATION_RATE_LIMITED",
      steps: [{ kind: "console", targetKey: "PROBE$REMEDIATION_WAIT" }],
      agentActionable: true,
    };
  }
  return undefined;
}

/**
 * Runs one connector's declared probe. No provider-specific code path exists
 * here: everything a vendor needs is in its manifest, which is what makes
 * "adding a connector" a data change.
 */
export async function runConnectorProbe(
  manifest: ConnectorManifest,
  config: Record<string, string>,
  credentials: Record<string, string>,
): Promise<ProbeResult> {
  const probedAt = new Date().toISOString();
  const context: TemplateContext = { config, credentials, params: {} };
  const started = Date.now();

  let url: string;
  try {
    const base = resolveBaseUrl(manifest, context);
    const spec = manifest.probe as {
      request: {
        method: string;
        pathTemplate: string;
        headers?: Record<string, string>;
        bodyTemplate?: string;
      };
    };
    url = `${base}${interpolatePath(spec.request.pathTemplate, context)}`;
  } catch (error) {
    const code = error instanceof TemplateError ? error.code : "probe_setup_failed";
    return {
      ok: false,
      vantage: "edge",
      latencyMs: 0,
      checks: [{ id: "setup", ok: false, labelKey: "PROBE$CHECK_REACHABLE", detail: code }],
      probedAt,
    };
  }

  const spec = manifest.probe as {
    request: {
      method: string;
      pathTemplate: string;
      headers?: Record<string, string>;
      bodyTemplate?: string;
    };
    checks: {
      id: string;
      labelKey: string;
      kind: string;
      statuses?: number[];
      pointer?: string;
      value?: unknown;
      header?: string;
    }[];
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);

  try {
    let requestCredentials = credentials;
    if (manifest.id === "entra-id") {
      const { status, accessToken } = await signInToEntra(
        config,
        credentials,
        controller.signal,
      );
      if (!accessToken) {
        return {
          ok: false,
          vantage: "edge",
          latencyMs: Date.now() - started,
          checks: [
            { id: "auth", labelKey: "PROBE$CHECK_AUTH", ok: false, observed: status },
          ],
          // Entra answers 400 for an unknown tenant or app, 401 for the secret.
          remediation: remediationForStatus(status === 400 ? 401 : status),
          probedAt,
        };
      }
      requestCredentials = { accessToken };
    }

    const { method } = spec.request;
    const requestBody = spec.request.bodyTemplate
      ? interpolateValue(spec.request.bodyTemplate, context)
      : undefined;
    const ownHeaders = interpolateHeaders(spec.request.headers, context);
    const awsService = AWS_SERVICES[manifest.id];
    const headers = awsService
      ? await signAwsRequest({
          method,
          url,
          headers: ownHeaders,
          body: requestBody,
          service: awsService,
          region: config.region ?? "",
          accessKeyId: config.accessKeyId ?? "",
          secretAccessKey: credentials.secretAccessKey ?? "",
          sessionToken: credentials.sessionToken,
        })
      : { ...authHeaders(manifest, config, requestCredentials), ...ownHeaders };

    const response = await fetchAllowed(
      manifest.id === "azure-blob"
        ? sasUrl(url, credentials.sasToken ?? "")
        : url,
      {
        method,
        headers: { Accept: "application/json", ...headers },
        body: requestBody,
        signal: controller.signal,
      },
      manifest.id,
    );
    const latencyMs = Date.now() - started;

    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }

    const checks: ProbeCheck[] = spec.checks.map((check) => {
      switch (check.kind) {
        case "status-in":
          return {
            id: check.id,
            labelKey: check.labelKey,
            ok: (check.statuses ?? []).includes(response.status),
            observed: response.status,
          };
        case "json-pointer-present":
          return {
            id: check.id,
            labelKey: check.labelKey,
            ok: readPointer(body, check.pointer ?? "") !== undefined,
          };
        case "json-pointer-equals":
          return {
            id: check.id,
            labelKey: check.labelKey,
            ok: readPointer(body, check.pointer ?? "") === check.value,
          };
        case "header-present":
          return {
            id: check.id,
            labelKey: check.labelKey,
            ok: response.headers.has(check.header ?? ""),
          };
        default:
          return { id: check.id, labelKey: check.labelKey, ok: false };
      }
    });

    const granted = extractScopes(manifest, response, body);
    // `offline_access` only asks for a refresh token; Atlassian does not list
    // it among what a site grants, so it can never be "missing" there.
    const requested: string[] =
      ((manifest.oauth as { scopes?: string[] } | undefined)?.scopes ?? [])
        .filter((scope) => scope !== "offline_access");
    const missing = granted
      ? requested.filter((scope) => !granted.includes(scope))
      : undefined;

    // A 2xx response with fewer scopes than requested is not a rejected
    // credential -- remediationForStatus() only looks at the HTTP status, so
    // it has nothing to say here. Reuse the 403 copy, which already
    // correctly separates "valid but underscoped" from "invalid".
    const scopeRemediation =
      missing && missing.length > 0
        ? {
            codeKey: "PROBE$REMEDIATION_FORBIDDEN",
            steps: [{ kind: "console", targetKey: "PROBE$REMEDIATION_GRANT_SCOPES" }],
            agentActionable: false,
          }
        : undefined;

    // Rate-limit headroom is reported as a check rather than silently ignored:
    // a probe loop during onboarding is the likeliest thing to exhaust a
    // customer's API quota, and they should see it coming.
    const remaining = response.headers.get("x-ratelimit-remaining");
    if (remaining !== null) {
      checks.push({
        id: "rate-limit",
        labelKey: "PROBE$CHECK_RATE_LIMIT",
        ok: Number.parseInt(remaining, 10) > 0,
        observed: remaining,
      });
    }

    // Clock skew breaks OAuth iat/exp and webhook HMAC windows, and shows up
    // as intermittent 401s that look like a credential problem.
    const dateHeader = response.headers.get("date");
    const clockSkewMs = dateHeader
      ? new Date(dateHeader).getTime() - Date.now()
      : undefined;

    return {
      ok: checks.every((check) => check.ok),
      vantage: "edge",
      latencyMs,
      checks,
      remediation: remediationForStatus(response.status) ?? scopeRemediation,
      grantedScopes: granted,
      missingScopes: missing,
      serverVersion: extractVersion(manifest, response, body),
      clockSkewMs,
      probedAt,
    };
  } catch (error) {
    const aborted = error instanceof DOMException && error.name === "AbortError";
    return {
      ok: false,
      vantage: "edge",
      latencyMs: Date.now() - started,
      checks: [
        {
          id: "reachable",
          ok: false,
          labelKey: "PROBE$CHECK_REACHABLE",
          detail: aborted
            ? "timeout"
            : withoutSas(
                String((error as Error)?.message ?? error),
                credentials.sasToken,
              ),
        },
      ],
      remediation: {
        codeKey: "PROBE$REMEDIATION_UNREACHABLE",
        steps: [{ kind: "network", targetKey: "PROBE$REMEDIATION_ALLOW_HOST", value: url }],
        agentActionable: false,
      },
      probedAt,
    };
  } finally {
    clearTimeout(timer);
  }
}
