/**
 * Secret redaction for Neo RAG. Run it on a whole document, before chunking:
 * a private key is longer than one passage, and its pieces look like nothing.
 *
 * Replacements keep the number of lines, so `path:start-end` headings stay
 * right, and redacting twice changes nothing, so a saved redacted copy hashes
 * the same on a re-sync. Every pattern is bounded or anchored to a run start:
 * documents are untrusted and can be megabytes on one line.
 */
export const REDACTED = "[REDACTED]";

const TOKEN_PATTERNS: RegExp[] = [
  /\bghp_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bgh[osur]_[A-Za-z0-9]{20,}/g,
  /\bsk-[A-Za-z0-9_-]{16,}/g,
  /\bsk_(live|test)_[A-Za-z0-9]{16,}/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}/g,
  /\blin_api_[A-Za-z0-9]{20,}/g,
  /\bnrag_[a-f0-9]{24,}/g,
  /\bAIza[0-9A-Za-z_-]{30,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g,
];

// ----------------------------------------------------------- private keys --

const KEY_MARKER =
  /-----(BEGIN|END) [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----/g;
/** Key material on the marker's own line (JSON keeps `\n` as two characters). */
const KEY_SAME_LINE = /[ \t]{0,20}[A-Za-z0-9+/=\\]{16,}/y;
const KEY_HEADER_LINE =
  /^[\s>*#"'`|]{0,20}(?:Proc-Type|DEK-Info|Version|Comment|Hash|Charset):/;
/** One line of base64, also when quoted, commented or part of a string. */
const KEY_BODY_LINE =
  /^[\s>*#"'`|]{0,20}(?:\/\/\s{0,5}|\+\s{0,5})?([A-Za-z0-9+/=]+)(?:\\[nr]){0,2}["'`,;)\s]{0,10}\+?\s{0,5}$/;

/** Where a key without an END line stops; `from` when no key follows. */
function unterminatedKeyEnd(text: string, from: number): number {
  KEY_SAME_LINE.lastIndex = from;
  let end = KEY_SAME_LINE.test(text) ? KEY_SAME_LINE.lastIndex : from;
  let lineEnd = text.indexOf("\n", from);
  let blanks = 0;
  let inBody = false;
  while (lineEnd !== -1) {
    const start = lineEnd + 1;
    lineEnd = text.indexOf("\n", start);
    const stop = lineEnd === -1 ? text.length : lineEnd;
    const line = text.slice(start, stop);
    const body = line.match(KEY_BODY_LINE)?.[1].length ?? 0;
    // The last line of a key is short, so it only counts right after another.
    const continues = inBody && (blanks === 0 ? body > 0 : body >= 40);
    if (body >= 16 && (!inBody || blanks === 0 || continues)) {
      inBody = true;
      blanks = 0;
      end = stop;
    } else if (continues) {
      return stop;
    } else if (/^[\s>*#|]{0,20}$/.test(line) && blanks < 2) {
      blanks += 1;
    } else if (inBody || !KEY_HEADER_LINE.test(line)) {
      return end;
    }
  }
  return end;
}

function redactPrivateKeys(text: string): { text: string; redacted: number } {
  const markers = [...text.matchAll(KEY_MARKER)];
  let out = "";
  let cursor = 0;
  let redacted = 0;
  markers.forEach((marker, i) => {
    if (marker[1] !== "BEGIN" || marker.index < cursor) return;
    const next = markers[i + 1];
    const bodyStart = marker.index + marker[0].length;
    const end =
      next?.[1] === "END"
        ? next.index + next[0].length
        : unterminatedKeyEnd(text, bodyStart);
    // Prose that only names the marker holds no key.
    if (end === bodyStart) return;
    const lines = text.slice(marker.index, end).match(/\r\n?|\n/g) ?? [];
    out += text.slice(cursor, marker.index) + REDACTED + lines.join("");
    cursor = end;
    redacted += 1;
  });
  return { text: out + text.slice(cursor), redacted };
}

// ------------------------------------------------------------- references --

/** `${VAR}`, `$VAR`, `{{ var }}`, `<your-password>`, `%s`, `****`. */
const PLACEHOLDER =
  /^(?:\$[A-Z_][A-Z0-9_]*$|\$[a-z][a-z_]*\d?$|\$\(|%s|%\(|<|\{[\w.]*\}$|\*{3,}|x{4,}|your[-_]|\[REDACTED\])|\$\{|\{\{/;
const PLACEHOLDER_WORD =
  /^(?:password|passwd|pass|pwd|secret|token|change[-_]?me|placeholder|required|optional|enabled|disabled|undefined)$/i;
const URL_OR_PATH =
  /^(?:[a-z][a-z0-9+.-]{0,20}:\/\/|(?:\.{1,2}|~)\/|\/(?:run|etc|var|home|usr|opt|tmp|app|mnt|secrets|Users)\/)/i;
/** `OPENAI_API_KEY_2`, `AUTH$PASSWORD_2`: the name of a secret or a label. */
const CONSTANT_NAME = /^(?=.*(?:KEY|TOKEN|SECRET|PASS|\$))[A-Z][A-Z0-9_$]*$/;
const NUMERIC_TYPE =
  /^(?:Big)?(?:U?int|float)\d+(?:Clamped)?(?:Array)?(?:\[\])?$/i;
/** `config.auth2.token`, `getPassword2(`, `os.environ[`, `this.#token1`. */
const CODE_REFERENCE =
  /^(?:[A-Za-z_$][\w$]*(?:[!?]?\.|::|->)#?)*[A-Za-z_$][\w$]*[([]|^(?:I18nKey|[A-Za-z_$]+)(?:(?:[!?]?\.|::|->)#?[A-Za-z_$][\w$]*)+$/;

function isPlaceholder(value: string): boolean {
  return PLACEHOLDER.test(value) || PLACEHOLDER_WORD.test(value);
}

// -------------------------------------------------------- URL credentials --

const URL_CREDENTIALS =
  /(:\/\/[^\s:/?#@"'`<>]{0,200}:)([^\s/?#"'`<>]{1,500})@/g;

// ------------------------------------------------------------- key = value --

/**
 * A secret's name, whatever is around it (`DB_PASSWORD`, `clientSecret`,
 * `"aws_secret_access_key"`, `**Password**`), up to where its value starts.
 */
const SECRET_KEY =
  /(passwords?|passwd|passphrase|(?<=[_-])pass(?![a-z])|pwd|secrets?|(?:api|access|private|signing|encryption|master|account|auth)[ _-]?keys?|tokens?)([\w-]{0,40})[\\"'`*\]?]{0,4}[ \t]{0,20}(:\s?(?:string|str)\s?=|:=|=>|={1,3}|:(?!:|\/\/))\s{0,20}(?:[|>][-+]?\s{1,20})?[\\*]{0,3}[ \t]{0,3}/gi;
/** `token_url`, `passwordLabel`, `SECRET_FILE` describe a secret, not hold it. */
const DESCRIBES_SECRET =
  /^(?:names?|ur[li]|endpoint|count|type|length|len|size|ids?|field|path|dir|file|filename|label|title|placeholder|hint|message|error|description|ttl|expiry|expires|expiration|at|in|age|limit|usage|policy|version|format|prefix|pattern|regex|rules?|provider|env|var|ref|link|input|column|status|class|manager|help|budget|model|min|max|date|header|scopes?|algorithm|alg|rounds|iterations)$/i;
const DOTENV_LINE = /\n[ \t]*(?:(?:export|ENV|ARG|set|-)[ \t]+)*[A-Z0-9_]*$/;
/** Values are judged by their first characters, so a miss costs little. */
const JUDGED_CHARS = 500;
const UNQUOTED_VALUE = /[^\s"'`<>]*/y;
const DOTENV_VALUE = /\S*/y;

function describesSecret(keyword: string, suffix: string): boolean {
  if (!suffix) return false;
  // "tokenizer" and "SECRETARY" only start like a secret's name.
  const sameWord = /[A-Z]$/.test(keyword)
    ? /^[A-Za-z]/.test(suffix)
    : /^[a-z]/.test(suffix);
  if (sameWord) return true;
  const last = suffix.match(/(?:[A-Z]?[a-z]+|[A-Z]+)\d*$/)?.[0] ?? "";
  return DESCRIBES_SECRET.test(last.replace(/\d+$/, ""));
}

/** End of a quoted value, or -1 when the quote does not close nearby. */
function closingQuote(text: string, open: number): number {
  const quote = text[open];
  const escaped = text[open - 1] === "\\";
  const limit = Math.min(text.length, open + JUDGED_CHARS * 2);
  for (let i = open + 1; i < limit; i += 1) {
    if (text[i] === "\n") return -1;
    if (text[i] === quote) return escaped ? i - 1 : i;
    if (text[i] === "\\" && !escaped) i += 1;
  }
  return -1;
}

/** Drops what follows a bare value: `.` of a sentence, `;Db=x`, `&next=1`. */
function trimBareValue(value: string): string {
  const next = value.search(/[;&,](?=[\w.-]{1,40}[=:])/);
  let end = next === -1 ? value.length : next;
  while (end > 0 && ".,;:!?)]}\\*".includes(value[end - 1])) end -= 1;
  return value.slice(0, end);
}

function looksLikeSecret(
  value: string,
  how: { password: boolean; dotenv: boolean; exactKey: boolean },
): boolean {
  if (value.length < (how.password ? 6 : 8)) return false;
  const letters = /[A-Za-z]/.test(value);
  const digits = /\d/.test(value);
  if (letters && (digits || how.dotenv)) return true;
  if (digits && !letters) return how.password && how.exactKey;
  return /[a-z]/.test(value) && /[A-Z]/.test(value) && /[!@#%^~]/.test(value);
}

function redactNamedSecrets(text: string): { text: string; redacted: number } {
  let out = "";
  let cursor = 0;
  let redacted = 0;
  SECRET_KEY.lastIndex = 0;
  for (
    let match = SECRET_KEY.exec(text);
    match;
    match = SECRET_KEY.exec(text)
  ) {
    const [whole, keyword, suffix, separator] = match;
    let start = match.index + whole.length;
    // Whatever is not redacted is searched again: a value can hold a key.
    SECRET_KEY.lastIndex = match.index + keyword.length;
    if (!describesSecret(keyword, suffix)) {
      let end = -1;
      let dotenv = false;
      const quoted = /["'`]/.test(text[start] ?? "");
      if (quoted) {
        end = closingQuote(text, start);
        start += 1;
      }
      const closed = end !== -1;
      if (!closed) {
        const from = Math.max(0, match.index - 80);
        const before = (from ? "" : "\n") + text.slice(from, match.index);
        dotenv =
          !quoted &&
          separator === "=" &&
          text[start - 1] === "=" &&
          !/[a-z]/.test(keyword + suffix) &&
          DOTENV_LINE.test(before);
        const head = text
          .slice(start, start + JUDGED_CHARS)
          .match(dotenv ? /^\S*/ : /^[^\s"'`<>]*/)![0];
        end = start + head.length;
      }
      const raw = text.slice(start, end);
      let value = closed || dotenv ? raw : trimBareValue(raw);
      const isReference =
        /\s/.test(value) ||
        isPlaceholder(raw) ||
        isPlaceholder(value) ||
        URL_OR_PATH.test(value) ||
        CONSTANT_NAME.test(value) ||
        (!closed &&
          !dotenv &&
          (/^(?:[{[(&]|\/\\)/.test(value) ||
            NUMERIC_TYPE.test(value) ||
            CODE_REFERENCE.test(raw) ||
            CODE_REFERENCE.test(value)));
      const secret =
        !isReference &&
        // An arrow is a function unless a literal follows (PHP, Ruby).
        (separator !== "=>" || closed) &&
        looksLikeSecret(value, {
          password: /^pass|^pwd/i.test(keyword),
          dotenv,
          exactKey: !suffix,
        });
      if (secret) {
        if (!closed && raw.length === JUDGED_CHARS) {
          const rest = dotenv ? DOTENV_VALUE : UNQUOTED_VALUE;
          rest.lastIndex = start;
          const full = rest.exec(text)![0];
          value = dotenv ? full : trimBareValue(full);
        }
        out += text.slice(cursor, start) + REDACTED;
        cursor = start + value.length;
        SECRET_KEY.lastIndex = cursor;
        redacted += 1;
      }
    }
  }
  return { text: out + text.slice(cursor), redacted };
}

/** Replaces secret-looking values; returns the text and how many were removed. */
export function redactSecrets(text: string): {
  text: string;
  redacted: number;
} {
  const keys = redactPrivateKeys(text);
  let { redacted } = keys;
  let out = keys.text;
  for (const pattern of TOKEN_PATTERNS) {
    out = out.replace(pattern, () => {
      redacted += 1;
      return REDACTED;
    });
  }
  out = out.replace(
    URL_CREDENTIALS,
    (match, prefix: string, password: string) => {
      if (isPlaceholder(password)) return match;
      redacted += 1;
      return `${prefix}${REDACTED}@`;
    },
  );
  const named = redactNamedSecrets(out);
  return { text: named.text, redacted: redacted + named.redacted };
}
