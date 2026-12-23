/**
 * Extracts the `(path, startLine, endLine)` citations that DeepWiki writes into
 * generated page markdown, in both forms its `post_process_wiki_content`
 * (`vendor/deepwiki-open/api/services/wiki/content.py`) leaves behind:
 *
 * - `[src/index.ts:12-34]()` for a local checkout, which has no web address;
 * - `[src/index.ts:12-34](https://github.com/o/r/blob/main/src/index.ts#L12-L34)`
 *   for a repository on GitHub, GitLab or Bitbucket.
 *
 * Any other link is not a citation, so a linked one must point into the
 * repository's files (`/blob/`, `/-/blob/` or `/src/`).
 */
const CITATION_RE =
  /\[((?:[^[\]\s()\\]|\\[[\]])+?\.[A-Za-z0-9]+)(?::(\d+)(?:-(\d+))?)?\]\((?:https?:\/\/[^\s/]+\/\S+?\/(?:blob|src)\/\S*?)?\)/g;

/** Every page opens with links to all of its files; those are not citations. */
const RELEVANT_FILES_RE = /<details>[\s\S]*?<\/details>/gi;

export interface CitedRange {
  startLine?: number;
  endLine?: number;
}

/** First citation found per path wins — later re-citations of the same file
 * are typically narrower follow-up references, not a better range. */
export function extractCitedRanges(content: string): Map<string, CitedRange> {
  const byPath = new Map<string, CitedRange>();
  const body = content.replace(RELEVANT_FILES_RE, "");
  CITATION_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = CITATION_RE.exec(body)) !== null) {
    const [, label, start, end] = match;
    const path = label.replace(/\\/g, "");
    if (byPath.has(path)) continue;
    byPath.set(path, {
      startLine: start ? Number(start) : undefined,
      endLine: end ? Number(end) : undefined,
    });
  }
  return byPath;
}
