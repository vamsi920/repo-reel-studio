import { scanForSecrets } from "#/lib/environment/discovery-guard";

/**
 * What a bot may ask the user for, and how it finds it.
 *
 * Pure: no stores, no network. A request never holds a credential; the user
 * types those into the card, and they go from there to the encrypted store.
 *
 * @spec NB-020 — Access through chat
 */

export type AccessAuth = "none" | "token" | "oauth";

export type BotAccess =
  /** A provider Neo has its own sign-in or form for (GitHub, Jira, ...). */
  | { type: "connector"; id: string }
  /** A tool server from Neo's catalog (Notion, Stripe, ...). */
  | { type: "tool"; id: string }
  /** Any other tool server, by address or by command. */
  | {
      type: "custom_tool";
      name: string;
      url?: string;
      command?: string;
      args?: string[];
      auth: AccessAuth;
      /** Names of the values the user fills in; never the values. */
      secrets: string[];
    }
  /** One named value, such as an API key, for the terminal. */
  | { type: "secret"; name: string }
  | { type: "plugin"; id: string; source: string; ref?: string; path?: string };

export type AccessType = BotAccess["type"];

export interface AccessRequest {
  access: BotAccess;
  /** What the user is told it is for, in the bot's words. */
  why: string;
  /** Where to get the key and what it must be allowed to do. */
  howTo: string;
  helpUrl: string;
}

export type ParsedAccess =
  | { ok: true; request: AccessRequest }
  | { ok: false; reason: string; guidance: string };

const text = (value: unknown, max = 400): string =>
  typeof value === "string" ? value.trim().slice(0, max) : "";

/** Two requests with the same key are the same ask. */
export function accessKey(access: BotAccess): string {
  switch (access.type) {
    case "custom_tool":
      return `custom_tool:${access.url ?? [access.command, ...(access.args ?? [])].join(" ")}`;
    case "secret":
      return `secret:${access.name}`;
    default:
      return `${access.type}:${access.id}`;
  }
}

export function secretName(value: unknown): string {
  return text(value, 80)
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toUpperCase();
}

/**
 * Things no job needs and no bot may collect, whoever told it to: a page the
 * bot read could ask for them in the user's name.
 */
const NEVER_ASK =
  /(^|_)(CVV|CVC|CARD_?NUMBER|CREDIT_?CARD|DEBIT_?CARD|SSN|SOCIAL_SECURITY|PASSPORT|IBAN|BANK_ACCOUNT|ROUTING_NUMBER|ACCOUNT_NUMBER|SEED_PHRASE|MNEMONIC|ONE_TIME_CODE|OTP)(_|$)/;

/** Names that change how programs run instead of holding a value for them. */
const UNSAFE_ENV =
  /^(PATH|HOME|SHELL|IFS|BASH_ENV|ENV|NODE_OPTIONS|PYTHONPATH|PYTHONSTARTUP|PERL5OPT|RUBYOPT|GIT_SSH_COMMAND|LD_.*|DYLD_.*)$/;

function checkSecretNames(names: string[]): ParsedAccess | null {
  const personal = names.find((name) => NEVER_ASK.test(name));
  if (personal) {
    return {
      ok: false,
      reason: "never_ask",
      guidance: `Bots never collect payment, bank or identity details (${personal}). Find another way, or let the user do that step themselves.`,
    };
  }
  const bad = names.find(
    (name) => !/^[A-Z][A-Z0-9_]*$/.test(name) || UNSAFE_ENV.test(name),
  );
  if (bad !== undefined) {
    return {
      ok: false,
      reason: "bad_secret_name",
      guidance: `"${bad}" cannot be used as a name. Use one like SERVICE_API_KEY.`,
    };
  }
  return null;
}

/** Only web links; a card must not carry any other kind. */
export function webUrl(value: unknown): string {
  const raw = text(value, 500);
  try {
    const url = new URL(raw);
    return ["http:", "https:"].includes(url.protocol) ? raw : "";
  } catch {
    return "";
  }
}

const ACCESS_TYPES: readonly AccessType[] = [
  "connector",
  "tool",
  "custom_tool",
  "secret",
  "plugin",
];

export interface AccessCatalog {
  hasConnector: (id: string) => boolean;
  hasTool: (id: string) => boolean;
  plugin: (
    id: string,
  ) => { source: string; ref?: string; path?: string } | null;
}

/** "https://mcp.acme.com" is "acme"; an address without a name stays whole. */
function hostName(url: URL): string {
  return /^[\d.]+$|^\[|^localhost$/.test(url.hostname)
    ? url.host
    : url.hostname.replace(/^(www|mcp|api)\./, "").split(".")[0];
}

function customTool(args: Record<string, unknown>): ParsedAccess | BotAccess {
  const rawUrl = text(args.url, 500);
  const url = webUrl(rawUrl);
  let command = text(args.command, 400);
  let rest = Array.isArray(args.args)
    ? args.args
        .filter((a): a is string => typeof a === "string")
        .map((a) => a.slice(0, 300))
        .slice(0, 30)
    : [];
  if (rawUrl && !url) {
    return {
      ok: false,
      reason: "bad_url",
      guidance: "Give the tool server's full http(s) address.",
    };
  }
  if (!url && !command) {
    return {
      ok: false,
      reason: "missing_address",
      guidance:
        "A custom tool needs url (a remote MCP server) or command (one that runs here).",
    };
  }
  // "npx -y some-mcp" arrives as one string as often as not.
  if (command && rest.length === 0 && /\s/.test(command)) {
    const [first, ...others] = command.split(/\s+/);
    command = first;
    rest = others;
  }
  const leaked = scanForSecrets({ url, command: [command, ...rest].join(" ") });
  if (!leaked.ok) {
    return {
      ok: false,
      reason: "secret_in_request",
      guidance:
        "Never put a key in the address or command. List its name in secrets; the user types the value into the card.",
    };
  }
  const secrets = (Array.isArray(args.secrets) ? args.secrets : [])
    .map((s) => secretName(typeof s === "string" ? s : (s as never)?.["name"]))
    .filter(Boolean)
    .slice(0, 8);
  const problem = checkSecretNames(secrets);
  if (problem) return problem;
  let auth: AccessAuth = "none";
  if (args.auth === "oauth" || args.auth === "token") auth = args.auth;
  else if (url && secrets.length) auth = "token";
  let name = text(args.name, 40);
  if (!name) {
    name = url
      ? hostName(new URL(url))
      : (rest.find((part) => !part.startsWith("-")) ?? command)
          .split("/")
          .pop()!
          .replace(/@.*$/, "");
  }
  return {
    type: "custom_tool",
    name,
    ...(url ? { url } : { command, args: rest }),
    auth,
    secrets,
  };
}

/** Reads a bot's `request`, filling in what it left out. */
export function parseAccessRequest(
  args: Record<string, unknown>,
  catalog: AccessCatalog,
): ParsedAccess {
  const id = text(args.id, 80).toLowerCase();
  const named = text(args.name, 80);
  let type = ACCESS_TYPES.find((t) => t === args.type);
  if (!type) {
    if (args.url || args.command) type = "custom_tool";
    else if (id && catalog.hasConnector(id)) type = "connector";
    else if (id && catalog.hasTool(id)) type = "tool";
    else if (id && catalog.plugin(id)) type = "plugin";
    else if (named && !id) type = "secret";
  }
  // The right thing under the wrong heading is still the right thing.
  if (type === "connector" && !catalog.hasConnector(id) && catalog.hasTool(id))
    type = "tool";
  if (type === "tool" && !catalog.hasTool(id) && catalog.hasConnector(id))
    type = "connector";

  const why = text(args.why, 400);
  if (!why) {
    return {
      ok: false,
      reason: "missing_why",
      guidance:
        "Say in why, in one plain sentence, what you will do with it. The user reads it on the card.",
    };
  }
  let access: BotAccess;
  switch (type) {
    case "connector":
    case "tool": {
      const known =
        type === "connector" ? catalog.hasConnector(id) : catalog.hasTool(id);
      if (!known) {
        return {
          ok: false,
          reason: "unknown_id",
          guidance: "Use an id from search. Call search with what you need.",
        };
      }
      access = { type, id };
      break;
    }
    case "plugin": {
      const plugin = catalog.plugin(id);
      if (!plugin) {
        return {
          ok: false,
          reason: "unknown_id",
          guidance: "Use a plugin id from search.",
        };
      }
      access = { type, id, ...plugin };
      break;
    }
    case "secret": {
      const name = secretName(named || id);
      const problem = checkSecretNames([name]);
      if (problem) return problem;
      access = { type, name };
      break;
    }
    case "custom_tool": {
      const tool = customTool(args);
      if ("ok" in tool) return tool;
      access = tool;
      break;
    }
    default:
      return {
        ok: false,
        reason: "nothing_requested",
        guidance:
          "Give an id from search, a secret name, or the url or command of a tool server.",
      };
  }
  const request: AccessRequest = {
    access,
    why,
    howTo: text(args.how_to, 600),
    helpUrl: webUrl(args.help_url),
  };
  const leaked = scanForSecrets({ a: why, b: request.howTo });
  if (!leaked.ok) {
    return {
      ok: false,
      reason: "secret_in_request",
      guidance: "Never write a key into why or how_to.",
    };
  }
  return { ok: true, request };
}

/* ── Search ────────────────────────────────────────────────────────────── */

export interface AccessOption {
  type: "connector" | "tool" | "plugin";
  id: string;
  name: string;
  description: string;
  keywords: string[];
  /** How the user grants it; "unavailable" needs one of the other ways in. */
  how: "sign_in" | "key" | "no_setup" | "unavailable";
  connected: boolean;
  docsUrl?: string;
}

/** Everyday words people (and bots) use, and what they mean here. */
const MEANINGS: Record<string, string[]> = {
  email: ["gmail", "mail", "outlook", "resend"],
  mail: ["gmail", "email", "outlook", "resend"],
  calendar: ["calendar", "meeting"],
  ticket: ["jira", "linear", "issue"],
  issue: ["jira", "linear", "github"],
  chat: ["slack", "discord", "teams"],
  message: ["slack", "discord", "teams"],
  notify: ["slack", "discord", "teams", "resend"],
  wiki: ["notion", "confluence", "atlassian"],
  docs: ["notion", "confluence", "document"],
  notes: ["notion", "obsidian"],
  payment: ["stripe", "paypal"],
  billing: ["stripe", "paypal"],
  invoice: ["stripe", "paypal"],
  database: ["postgres", "mongodb", "supabase", "neon", "sql", "redis"],
  sql: ["postgres", "supabase", "neon", "clickhouse"],
  error: ["sentry", "datadog"],
  log: ["datadog", "sentry"],
  metric: ["datadog", "posthog"],
  analytics: ["posthog", "clickhouse"],
  deploy: ["vercel", "cloudflare", "netlify", "jenkins"],
  hosting: ["vercel", "cloudflare", "netlify"],
  design: ["figma"],
  search: ["tavily", "brave", "exa", "kagi"],
  browse: ["playwright", "browser", "fetch"],
  browser: ["playwright"],
  scrape: ["firecrawl", "apify", "fetch"],
  spreadsheet: ["sheets", "airtable"],
  crm: ["hubspot", "salesforce"],
  storage: ["s3", "drive", "blob", "dropbox"],
  file: ["drive", "filesystem", "dropbox"],
  code: ["github", "gitlab", "bitbucket"],
  repo: ["github", "gitlab", "bitbucket"],
  repository: ["github", "gitlab", "bitbucket"],
  ci: ["jenkins", "actions"],
};

const STOP = new Set(
  "a an and the to of in on for my our your with from into via using use need needs want access connect read write get send post list all some any it is be can could would should please i we me new about".split(
    " ",
  ),
);

function stem(word: string): string {
  if (word.length > 4 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss"))
    return word.slice(0, -1);
  return word;
}

const words = (value: string): string[] =>
  value.toLowerCase().match(/[a-z0-9]+/g) ?? [];

export function searchAccess(
  need: string,
  options: readonly AccessOption[],
  limit = 6,
): AccessOption[] {
  const asked = words(need)
    .filter((word) => !STOP.has(word))
    .map(stem);
  if (asked.length === 0) return [];
  const scored = options.map((option, index) => {
    const identity = new Set(words(`${option.id} ${option.name}`).map(stem));
    const keywords = new Set(words(option.keywords.join(" ")).map(stem));
    const description = new Set(words(option.description).map(stem));
    let score = 0;
    for (const word of asked) {
      if (identity.has(word)) score += 10;
      else if (keywords.has(word)) score += 4;
      else if (description.has(word)) score += 2;
      const meanings = MEANINGS[word] ?? [];
      const at = meanings.findIndex((m) => identity.has(m));
      if (at >= 0) score += 5 - at * 0.5;
    }
    if (score > 0 && option.connected) score += 3;
    // Same match, less for the user to do: that one goes first.
    if (score > 0 && option.how === "unavailable") score *= 0.6;
    return { option, score, index };
  });
  return scored
    .filter((entry) => entry.score >= 2)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, limit)
    .map((entry) => entry.option);
}

/** The folder a bot chat's added tools live in, on the agent's machine. */
export const BOT_TOOLS_MARKETPLACE = "neo";
const BOT_TOOLS_ROOT = "~/.neodevex/bot-access";

export function botToolsFolder(conversationId: string): string {
  return `${BOT_TOOLS_ROOT}/${conversationId.replace(/[^A-Za-z0-9-]/g, "")}`;
}
