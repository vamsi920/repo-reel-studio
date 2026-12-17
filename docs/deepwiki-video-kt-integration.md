# DeepWiki-Open Integration + Video KT

This document describes how repository-level Knowledge Transfer ("KT") is
built into NeoDevX: `AsyncFuncAI/deepwiki-open` (MIT) provides repository
understanding, and NeoDevX's existing deterministic video pipeline
(built for the per-conversation KT Video tab) provides the presentation
layer. Per project convention, this document leads with what already
existed and what was reused before describing what's new.

## 1. What NeoDevX already had (inspected before writing any code)

The current app (`src/`) is a React Router v7 SPA with `ssr: false` — it has
**no database, no job queue, and no server of its own**. It talks to two
external Python services, neither vendored in this repo: an `agent-server`
package (pulled via `uvx` at dev-server start, see `scripts/dev-with-automation.mjs`)
and an `openhands.automation` package for webhooks/automations. Supabase and
Firebase configuration exist only under `legacy/` (an earlier, now-retired
version of this product) and are not wired into the live app.

Given that, the closest existing precedents this integration builds on:

| Concern | Existing NeoDevX piece |
|---|---|
| Repo connection / auth | Conversation `selected_repository`/`selected_branch`, `useCreateConversation` — no GitHub credentials touched by this feature |
| Local checkout | Agent-server sandbox checkout (already happens when a conversation attaches a repo) — its `workspace.working_dir` is an absolute path on the agent-server host |
| Commit resolution | `AgentServerGitService.getGitCommits(conversationUrl, sessionApiKey, gitPath)` — a plain static method, callable outside conversation-route context |
| File content by path | `RemoteWorkspace.downloadAsText(path)` from `@openhands/typescript-client` — the same typed client the rest of the app uses, given explicit `host`/`apiKey` (via `getAgentServerClientOptions`) instead of route-bound React context |
| Async job UX | `AppConversationStartTask` / `AutomationRun` — the "poll a task until terminal status" pattern this app already has, applied here to DeepWiki's own task machine (see §3) |
| Deterministic video manifest | `src/lib/kt-video/build-manifest.ts` (`buildKtManifest`) — built earlier this session for the per-conversation KT Video tab; extended, not replaced |
| Remotion rendering, narration | `src/components/features/kt-video/kt-video-composition.tsx`, `src/routes/kt-video-tab.tsx` (`useSceneNarration`, browser `SpeechSynthesis`) |
| Markdown rendering | `src/components/features/markdown/markdown-renderer.tsx` (`react-markdown` + `remark-gfm` + sanitize) |
| List+detail page shell | `src/routes/automations-list.tsx` / `automation-detail.tsx` — flat sibling routes, `max-w-4xl mx-auto` card layout |
| Sidebar nav pattern | `src/components/features/sidebar/sidebar-rail-body.tsx`'s `<SidebarNavLink>` list |

**Architectural gap found**: file access in this app (`useWorkspaceFiles`,
`useWorkspaceFileContent`) is entirely conversation-route-scoped. There was
no repository-level (route-independent) file-content access path before
this feature — `src/lib/knowledge/workspace-file-reader.ts` is the new
piece that closes that gap, using the SDK's `RemoteWorkspace` class with
explicit connection details instead of React context.

## 2. What was vendored (RULE 2)

Only DeepWiki-Open's FastAPI backend (`api/`) was vendored, at
`vendor/deepwiki-open/api/` — its Next.js frontend was not vendored, since
NeoDevX builds its own Knowledge UI. See `THIRD_PARTY_NOTICES.md` for the
upstream commit SHA, license, and copyright notice, and `vendor/deepwiki-open/LICENSE`
for the full MIT text. One local bug fix was made — see §3.1.

## 3. Why the integration is a thin adapter, not a fork with heavy patches (RULE 3 / RULE 4)

Direct inspection of the real DeepWiki-Open source (`api/schemas/repo.py`,
`api/routers/wiki.py`) found it already satisfies both of NeoDevX's hard
requirements:

- **Local-snapshot analysis, no second GitHub auth.** `RepoInfo.type` is
  `Literal["local", "github", "gitlab", "bitbucket"]`; when `type: "local"`,
  `repo_url` is treated as an absolute local path rather than cloned. NeoDevX
  passes the agent-server sandbox's already-checked-out `working_dir` here —
  DeepWiki never sees or needs a GitHub token for this flow.
- **A real async job API**, so NeoDevX didn't need to build a job queue:
  `POST /wiki/tasks` (submit, get-or-create — joins an active task or returns
  a cached result instead of duplicating work), `GET /wiki/tasks/{id}`
  (poll), `GET /wiki/tasks/{id}/stream` (Server-Sent Events). Its `TaskStatus`
  enum is `pending → indexing → determining_structure → generating →
  completed|failed`.

This is why the integration is a thin adapter (`DeepWikiKnowledgeEngine`)
calling DeepWiki's existing public API, not a fork with heavy local patches.

### 3.1 File tree formatting in the structure prompt

Generated docs were noticeably more generic than comparable tools (broad
section names like "Data Layer & Persistence" instead of names grounded in
the repo's actual module boundaries). Root cause, found in
`api/services/wiki/tasks.py`'s `_determine_structure`: the file list
`read_repo_file_tree` returns (a plain `list[str]`) was being handed directly
to `build_structure_prompt`, whose f-string interpolates it as-is — so the
LLM was reading a Python list repr (`['src/App.tsx', 'src/routes/...', ...]`)
instead of a real file tree, with no line breaks to signal directory
grouping. Also fixed in the same call: the four `included_files` /
`included_dirs` / `excluded_files` / `excluded_dirs` arguments were being
passed in the wrong order relative to `read_repo_file_tree`'s signature
(harmless today since NeoDevX never sets any of them, but a real bug if that
changes). Fixed by joining the file list into a sorted, newline-separated
string before it reaches the prompt, and correcting the argument order.

### 3.2 Virtualenv directories with version-suffixed names weren't excluded

`api/config.py`'s `_should_process_file` matched `excluded_dirs` (e.g.
`.venv/`) by exact path-component name. A virtualenv named `.venv313` (a
common convention for projects supporting multiple Python versions) slipped
through untouched, dumping thousands of third-party library files into both
the RAG index and the wiki-structure prompt — on one repo this inflated a
single structure-determination request from ~2.6k tokens to 90k+ tokens and
the underlying vector index from 527 real documents to 54,155. Fixed by
adding `_VENV_DIR_RE` (`^\.?(venv|virtualenv|env)[\d.\-_]*$`), matched
against every path component alongside the literal excluded_dirs list —
narrow enough not to catch real source directories like `environment` or
`envs`.

### 3.3 Page content was written from READMEs, not the declared source files

`_generate_page` built each page's prompt from a markdown *link list* of
`page.filePaths` — it never read the files, despite the prompt itself
claiming "you have access to the full content of these files." The model,
with no real code in context, fell back to whatever thin RAG context it
retrieved (skewed toward READMEs). Verified on real output: a page with 3
declared source files cited the README for 100% of its citations and never
touched any of the 3 files it was supposed to document.

Fixed by reading each `page.filePaths` entry off disk (reusing
`api/services/codemap.py`'s `read_repo_file`, which already has a
path-traversal guard) and inlining the real, line-numbered content into the
prompt in place of the link list (`_build_file_contents_block` in
`api/services/wiki/tasks.py`), with a token-budget cap (largest files
truncated first) so one page with many/large declared files can't blow the
context window. `build_page_prompt` (`api/services/wiki/prompts.py`) gained
a `file_contents` parameter and its instructions were updated to match what
is actually provided.

### 3.4 Runaway generations corrupting pages

Four pages in one run were 10-100x their normal size (one hit 1,023,481
characters vs. a normal ~11k) due to a single-run of >150,000 whitespace
characters starting inside a markdown table — a known LLM degenerate-
repetition failure mode, unbounded because the Google Gemini streamer
(`api/chat/_stream.py`) set no `max_output_tokens` and `generator.json` ran
every Gemini model at `temperature: 1.0`, both wrong for a task requiring
deterministic, verbatim citations and syntactically valid Mermaid. Fixed by
setting `max_output_tokens: 8192` and `temperature: 0.3` for all three
Gemini models in `generator.json` (read by `_stream.py`'s
`GoogleGenerativeChatStreamer`), plus a last-resort safety net in
`post_process_wiki_content` (`api/services/wiki/content.py`) that collapses
any run of 200+ consecutive whitespace characters.

### 3.5 Hardcoded taxonomy in the structure-determination prompt

Even after 3.1-3.4, every repository still produced roughly the same
taxonomy (Overview / System Architecture / Core Features / Data Management
/ Frontend Components / Backend Systems / Model Integration / Extensibility).
Root cause: `_COMPREHENSIVE_STRUCTURE` in
`api/services/wiki/prompts.py` literally instructed the model to "Create a
structured wiki with the following main sections," naming those 8-9 labels
verbatim — a direct anchor, not a neutral example, run on every generation
since `comprehensive` defaults to `True` and NeoDevX never overrides it.
Fixed by replacing that prose block with instructions to discover the
repository's own subsystems from evidence, explicitly warning against
reaching for a generic template, and dropping the old prompt's leftover
example page names ("Home Page", "Ask Component" — DeepWiki's own upstream
demo project bleeding into every generation).

### 3.6 Wiki cache/task keys excluded commit SHA

`get_wiki_cache_path` (`api/services/wiki/io.py`) and `WikiTaskRequest.repo_key`
(`api/schemas/repo.py`) both keyed on `{repo_type}_{owner}_{repo}_{language}`
with no commit component — regenerating a repo after a commit change could
silently serve a stale cached wiki, which then got stamped with the *new*
commit SHA on the frontend at normalization time, misrepresenting what
commit the content actually reflects. This also meant "Regenerate" was
effectively a no-op whenever the commit hadn't changed (the cache
short-circuit fires unconditionally). Fixed by adding `commit_sha` to
`WikiTaskRequest` (threaded into the cache filename, `list_wiki_cache`'s
parser, and the task-registry key) and a `force: bool` flag that bypasses
the cache short-circuit; NeoDevX's client always sends the real
`snapshot.commitSha`, and the manual "Regenerate" control now sends
`force: true`. Pre-fix cache files simply stop matching any key under the
new scheme and become harmless orphans — no migration needed.

### 3.7 Structure determination saw only the file tree and README

Even with 3.5's fix, structure determination is a single LLM call grounded
in nothing but a file-tree listing and README text — no real code, no
symbol/import/call evidence — so it had weak signal to invent a
repository-specific taxonomy from. NeoDevX already vendors a real
tree-sitter-based static analysis engine for CodeGraph
(`vendor/understand-anything/`), producing real detected subsystems,
architectural layers, and import/call edges, but nothing fed that into
Knowledge generation. Fixed by adding an optional `code_evidence: str | None`
field to `WikiTaskRequest`, inserted as a third evidence block (alongside
file_tree/readme) in `build_structure_prompt` when present. On the NeoDevX
side, `src/lib/knowledge/pre-analysis.ts` runs (or reuses a cached) analyzer
pass before generation and condenses its output
(`src/lib/knowledge/code-evidence.ts`) into a compact text summary —
best-effort; any analyzer failure/timeout falls back to the pre-3.7 behavior
rather than blocking generation.

### 3.8 Per-page rationale was discarded before reaching the frontend

The structure XML the model writes includes a per-page `<description>`
explaining why that page exists, but `WikiPage` (`api/schemas/wiki.py`) had
no field for it — `_page_from_element`/`_pages_via_regex`
(`api/services/wiki/structure.py`) simply never captured it, so the
frontend fell back to a crude heuristic (the first non-blank line of the
*generated content*) instead of the model's real rationale. Fixed by adding
`description: str = ""` to `WikiPage` (additive, safe for old cached JSON)
and populating it in both parse paths.

## 4. Integration boundary

```
src/lib/knowledge/knowledge-engine.ts
  RepositoryKnowledgeEngine        — the interface
  DeepWikiKnowledgeEngine          — the only implementation today
  RepositorySnapshot               — { repositoryId, owner, repo, branch, commitSha, localPath }
  KnowledgeRepository/Section/Page — NeoDevX's normalized types (never DeepWiki's own)
```

`DeepWikiKnowledgeEngine.generate(snapshot)`:
1. `POST /wiki/tasks` with `{ repo_url: snapshot.localPath, type: "local", owner, repo, provider: "anthropic", model }` — Claude, with the key the DeepWiki service already holds for the LLM gateway.
2. Streams `GET /wiki/tasks/{id}/stream` until `completed`/`failed`.
3. Normalizes the resulting `WikiStructureModel`/`WikiPage[]`/`WikiSection[]` into `KnowledgeRepository`/`KnowledgePage`/`KnowledgeSection`:
   - Mermaid diagrams are extracted from DeepWiki's inline ` ```mermaid ` fences (it doesn't emit a separate diagrams field) into `KnowledgeDiagram[]`, classified by a cheap keyword heuristic over the *real* diagram source — never regenerated.
   - `importance` (a loose `str` on DeepWiki's side, per its own source comment) is coerced to `"high"|"medium"|"low"` with a safe fallback.
   - `filePaths: string[]` become `RelevantFile[]` (path only — DeepWiki doesn't carry line ranges; those are added later, from real files, by the video layer — see §5).

Everything downstream of this adapter (the Knowledge UI, the video layer)
consumes only NeoDevX's normalized types.

## 5. Video layer

`KtScene` (existing type, extended with a `type` discriminator:
`intro|concept|architecture|code|flow|diagram|repo-tree|recap`) and a new
`buildKtManifestFromKnowledgePage(page, fileContents, repoFiles)` in the
same `build-manifest.ts` file:

- One `intro` scene from the page's title/description.
- One `architecture`/`flow`/`diagram` scene per real Mermaid diagram on the
  page (pre-rendered to SVG once via the `mermaid` npm package at manifest-build
  time, cached, never re-drawn by an LLM).
- One `code` scene per relevant file, reusing the *existing*
  `extractSymbols`/`roleForPath` logic to find a real symbol and line range in
  the real file content (fetched for the exact commit via
  `workspace-file-reader.ts`) — this is where line-level grounding comes
  from, since DeepWiki's own output doesn't include it.
- A closing `recap` scene via the existing `buildSummaryScene`.

**No LLM call anywhere in this path** — 100% deterministic, matching
`build-manifest.ts`'s existing philosophy. The spec's LLM-driven scene
planner (turning a page into a richer manifest with its own judgment calls)
is intentionally deferred to a v2 — this vertical slice proves the pipeline
end-to-end with the already-proven deterministic builder first.

New Remotion components: `diagram-panel.tsx` (shared by architecture/flow/diagram
scene types — they differ only in narration, not visual treatment) and
`repo-tree-panel.tsx`, both reusing the existing `.instrument-panel`/`.ame-card`
chrome and `interpolate`-based fade-in `CodePanel` already used.

## 6. UI

- **Sidebar**: a 4th `<SidebarNavLink>` ("Knowledge", `/kt`), same pattern as
  the existing Automations link.
- **`/kt`**: repositories already connected to NeoDevX (derived from real
  conversation history — no second repo picker), each with a "Generate
  Knowledge" button.
- **`/kt/:repositoryId`**: the section/page hierarchy exactly as DeepWiki
  generated it for that repo — never a fixed sample structure.
- **`/kt/:repositoryId/:pageId`**: `[Read] [Watch KT]`. Read renders the
  page's real markdown through the existing `MarkdownRenderer`, with a
  Mermaid-aware `code` component override (`mermaid-code-block.tsx`) so
  fenced diagram blocks render as the real diagram instead of syntax-highlighted
  text. Watch KT builds and plays the video on first click.

## 7. Persistence (RULE — reuse, no new database)

For this vertical slice, generated `KnowledgeRepository` data lives in an
in-memory Zustand store (`src/stores/knowledge-store.ts`) keyed by
`repositoryId` — it does not survive a page reload. This is an explicit,
documented scope cut, not an oversight: the natural persistence path (write
the normalized JSON into the same conversation workspace DeepWiki analyzed,
read it back through the existing `useWorkspaceFileContent` hook — the exact
mechanism every other artifact in this app already uses) is straightforward
to add once the generation pipeline itself is proven against a real
DeepWiki instance, and is called out here as the immediate next step rather
than spec'd out further.

## 8. Known limitations / v2 follow-ups

- **Same-filesystem requirement.** The `type: "local"` integration only
  works when the DeepWiki process and the agent-server sandbox share a
  filesystem — true for local dev / same-host deployment (this app's only
  deployment mode today), not for a multi-host production topology. A future
  iteration would need either a shared volume or DeepWiki's own
  git-clone-by-URL path with a short-lived, scoped token.
- **No persistence** (see §7).
- **No LLM-driven scene planner** (see §5) — scenes are chosen by fixed rules
  (one per diagram, one per relevant file), not by an LLM judging what a
  viewer most needs to see.
- **Selective auto-generation** (only render video for Project Overview +
  top architecture page + a few more `high`-importance pages automatically,
  "Generate KT Video" on demand for the rest) is not yet implemented — every
  page's video is generated on-demand today, which already avoids the
  "render everything automatically" failure mode the spec warns against,
  just without the auto-play-for-top-pages convenience layer on top.

## 9. Running DeepWiki-Open locally

```bash
cd vendor/deepwiki-open
poetry install
DEEPWIKI_ALLOW_ANONYMOUS=1 DEEPWIKI_ALLOW_LOCAL_REPOS=1 ANTHROPIC_API_KEY=<your key> \
  poetry run uvicorn api.main:app --port 8001
```

Set `VITE_DEEPWIKI_SERVICE_URL` if not using the default `http://localhost:8001`.
DeepWiki needs an LLM credential of its own. `ANTHROPIC_API_KEY` is the one the
LLM gateway in the same service uses, and Claude answers whenever it is set
(`vendor/deepwiki-open/api/providers.py`). Google and the other providers answer
only when a request names them and their key is set; a provider that refuses a
call is replaced by Claude and left alone for `DEEPWIKI_PROVIDER_RETRY_SECONDS`
(default 1800). Claude spend here stops at `NEO_KT_DAILY_LIMIT_USD` per UTC day
(default 10), separately from the gateway's own limit.

Callers sign in with their Supabase access token (`api/sign_in.py`, same rules as
the agent server's gateway). `DEEPWIKI_ALLOW_ANONYMOUS=1` turns that off for local
runs only. `DEEPWIKI_ALLOW_LOCAL_REPOS=1` lets a caller open folders of the
machine (`type: "local"`); a public server must never set it, because it hands out
every file the process can read. To keep sign-in on locally, set `SUPABASE_URL` and
`SUPABASE_PUBLISHABLE_KEY` instead. With sign-in on, stored content of a repository
is shown only to callers GitHub lets read it (`api/repo_access.py`).

No embedder is needed. `DEEPWIKI_EMBEDDER_TYPE` defaults to `none` and code is
then found by keyword ranking (`api/rag/lexical.py`). Set it to `google`,
`openai`, `ollama` or `bedrock` to search by embeddings; if that embedder
refuses, keyword ranking takes over.
