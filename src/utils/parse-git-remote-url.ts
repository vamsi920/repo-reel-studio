import { Provider } from "#/types/settings";

export interface ParsedGitRemoteUrl {
  /** Original URL, trimmed. */
  url: string;
  /** Hostname of the remote (e.g. `github.com`, `git.example.com`). */
  host: string | null;
  /** Path-style identifier, normalized to `owner/repo` (no leading slash, no `.git` suffix). */
  repository: string | null;
  /** Best-effort provider detection from the host. `null` for unrecognized/self-hosted hosts. */
  provider: Provider | null;
}

const KNOWN_HOSTS: Record<string, Provider> = {
  "github.com": "github",
  "gitlab.com": "gitlab",
  "bitbucket.org": "bitbucket",
  "dev.azure.com": "azure_devops",
};

function stripGitSuffix(path: string): string {
  return path.replace(/\.git$/, "");
}

function detectProvider(host: string | null): Provider | null {
  if (!host) return null;
  return KNOWN_HOSTS[host.toLowerCase()] ?? null;
}

function normalizeAzureDevOpsPath(path: string): string {
  // Azure paths look like `org/project/_git/repo` or `org/_git/repo`.
  // Normalize to `org/project/repo` (or `org/repo`) so it lines up with
  // constructBranchUrl's expectations.
  const segments = path.split("/").filter(Boolean);
  const gitIndex = segments.indexOf("_git");
  if (gitIndex === -1) return segments.join("/");
  return [...segments.slice(0, gitIndex), ...segments.slice(gitIndex + 1)].join(
    "/",
  );
}

function buildParsedGitRemoteUrl(
  url: string,
  host: string | null,
  rawPath: string,
): ParsedGitRemoteUrl {
  const path = stripGitSuffix(rawPath.replace(/^\/+/, ""));
  const provider = detectProvider(host);
  const repository =
    provider === "azure_devops" ? normalizeAzureDevOpsPath(path) : path;

  return {
    url,
    host,
    repository: repository || null,
    provider,
  };
}

/**
 * Parse a git remote URL (HTTPS, SSH, or `git@host:path` shorthand) into its
 * host, repository (`owner/repo`), and best-effort provider.
 *
 * Returns `null` if the URL is empty or unparseable. Unknown hosts still
 * resolve `host` and `repository`; only `provider` is left `null`.
 */
export function parseGitRemoteUrl(
  remoteUrl: string | null | undefined,
): ParsedGitRemoteUrl | null {
  const url = remoteUrl?.trim();
  if (!url) return null;

  // git@host:owner/repo(.git). Never for a URL with a scheme: what follows
  // the colon in `ssh://git@host:7999/owner/repo` is a port, not a path.
  const scpMatch = url.includes("://")
    ? null
    : url.match(/^[^@\s]+@([^:\s]+):(.+)$/);
  if (scpMatch) {
    const host = scpMatch[1];
    return buildParsedGitRemoteUrl(url, host, scpMatch[2]);
  }

  // ssh://, https://, http://, git://
  try {
    const parsed = new URL(url);
    return buildParsedGitRemoteUrl(
      url,
      parsed.hostname || null,
      parsed.pathname,
    );
  } catch {
    return null;
  }
}

/** Whether the text is a web address rather than a repository search. */
export function isRepositoryUrl(input: string): boolean {
  return /^\s*https?:\/\//i.test(input);
}

/**
 * The `owner/repo` behind a pasted web address, whatever page of the
 * repository it points at (`.git`, `/tree/...`, `?query`, trailing slash).
 * `null` when it names no repository, or one hosted by another provider.
 */
// "owner/name" as people copy it from a README (BF-405): one slash, the
// characters GitHub allows in user and repository names, nothing else.
const BARE_REPOSITORY =
  /^([A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)\/([A-Za-z0-9._-]+)$/;

export function repositoryFromUrl(
  input: string,
  provider: Provider,
): string | null {
  const bare = BARE_REPOSITORY.exec(input.trim());
  if (bare) {
    const name = stripGitSuffix(bare[2]);
    return name && name !== "." && name !== ".." ? `${bare[1]}/${name}` : null;
  }
  if (!isRepositoryUrl(input)) return null;
  const parsed = parseGitRemoteUrl(input);
  if (!parsed?.repository) return null;
  if (parsed.provider && parsed.provider !== provider) return null;
  const [owner, name] = parsed.repository.split("/").filter(Boolean);
  const repository = name && stripGitSuffix(name);
  return repository ? `${owner}/${repository}` : null;
}
