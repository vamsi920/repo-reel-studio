/**
 * Small Mermaid parser for the diagram types DeepWiki actually emits
 * (flowchart/graph, sequenceDiagram, classDiagram, stateDiagram), producing
 * a plain node/edge model the tutorial renderer can lay out and animate.
 *
 * This is deliberately a parser, not a renderer: it reads the *real* diagram
 * source exactly as DeepWiki generated it and never adds or renames a node.
 * Anything it can't understand returns `null`, and the caller falls back to
 * Mermaid's own static SVG for that diagram.
 */

import type {
  DiagramEdge,
  DiagramGroup,
  DiagramKind,
  DiagramNode,
  SequenceMessage,
} from "./tutorial-types";

export interface ParsedDiagram {
  kind: DiagramKind;
  direction: "DOWN" | "RIGHT";
  nodes: Omit<DiagramNode, "x" | "y" | "width" | "height">[];
  edges: Omit<DiagramEdge, "points">[];
  groups: Omit<DiagramGroup, "x" | "y" | "width" | "height">[];
  messages: SequenceMessage[];
}

type Shape = DiagramNode["shape"];

const SHAPE_OPENERS: { open: string; close: string; shape: Shape }[] = [
  { open: "(((", close: ")))", shape: "circle" },
  { open: "((", close: "))", shape: "circle" },
  { open: "([", close: "])", shape: "round" },
  { open: "[(", close: ")]", shape: "cylinder" },
  { open: "[[", close: "]]", shape: "rect" },
  { open: "{{", close: "}}", shape: "hexagon" },
  { open: "[/", close: "/]", shape: "rect" },
  { open: "[\\", close: "\\]", shape: "rect" },
  { open: "[", close: "]", shape: "rect" },
  { open: "(", close: ")", shape: "round" },
  { open: "{", close: "}", shape: "diamond" },
  { open: ">", close: "]", shape: "rect" },
];

const ENTITIES: Record<string, string> = {
  quot: '"',
  amp: "&",
  lt: "<",
  gt: ">",
};

export function cleanLabel(raw: string): string {
  let text = raw.trim();
  if (
    (text.startsWith('"') && text.endsWith('"')) ||
    (text.startsWith("'") && text.endsWith("'"))
  ) {
    text = text.slice(1, -1);
  }
  text = text
    .replace(/<br\s*\/?>/gi, "\n")
    // Tags go before entities are decoded: `List&lt;String&gt;` is text.
    .replace(/<[^>]+>/g, "")
    .replace(/[&#](quot|amp|lt|gt);/g, (_, name: string) => ENTITIES[name])
    .replace(/&?#(\d{1,5});/g, (_, code: string) =>
      String.fromCharCode(Number(code)),
    )
    .replace(/\\n/g, "\n");
  // Mermaid markdown-ish emphasis inside labels
  text = text.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1");
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n");
}

function stripComments(source: string): string[] {
  return source
    .split("\n")
    .map((line) => line.replace(/%%.*$/, "").trimEnd())
    .filter((line) => line.trim().length > 0);
}

// ---------------------------------------------------------------------------
// Flowchart / graph / stateDiagram
// ---------------------------------------------------------------------------

/** A dash or dot belongs to an id only between id characters: `web-app` is
 * one id, `A-->B` and `A-.->B` are two joined by an arrow. */
const ID_RE = /^[\p{L}\p{N}_$](?:[\p{L}\p{N}_$]|[.-](?=[\p{L}\p{N}_$]))*/u;
/** `-- text -->`, also written tight: `--text-->`, `--"text"-->`. */
const ARROW_TEXT_RE =
  /^\s*(--|==|-\.)(?:\s+|(?![-=.>|]|[ox]\s))("[^"]*"|[^\n]*?)\s*(-->|---|==>|===|\.->|\.-)\s*/;
const ARROW_RE =
  /^\s*(<)?(-{2,}|={2,}|-\.+-?|\.-+)(>|o|x)?\s*(?:\|([^|]*)\|)?\s*/;

/**
 * Splits a line on the semicolons that end a statement, not on those inside
 * a quoted label or closing an entity (`&lt;`, `#40;`).
 */
function splitStatements(line: string): string[] {
  const parts: string[] = [];
  let current = "";
  let quoted = false;
  for (const ch of line) {
    if (ch === '"') quoted = !quoted;
    if (ch === ";" && !quoted && !/[&#]#?\w+$/.test(current)) {
      parts.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return parts;
}

/** Where a label ends; brackets inside a quoted label do not close it. */
function labelEnd(text: string, open: string, close: string): number {
  const quoted = /^\s*"[^"]*"\s*/.exec(text.slice(open.length));
  if (quoted) {
    const end = open.length + quoted[0].length;
    if (text.startsWith(close, end)) return end;
  }
  return text.indexOf(close, open.length);
}

interface FlowchartScan {
  direction: "DOWN" | "RIGHT";
  nodes: Map<string, Omit<DiagramNode, "x" | "y" | "width" | "height">>;
  edges: Omit<DiagramEdge, "points">[];
  groups: Omit<DiagramGroup, "x" | "y" | "width" | "height">[];
}

function readNode(
  stmt: string,
  pos: number,
  scan: FlowchartScan,
  group: string | undefined,
): { id: string; next: number } | null {
  const rest = stmt.slice(pos);
  const idMatch = ID_RE.exec(rest);
  if (!idMatch) return null;
  let id = idMatch[0];
  let next = pos + id.length;
  // `A:::className` — class annotation glued to the id.
  const classIdx = id.indexOf(":::");
  if (classIdx >= 0) id = id.slice(0, classIdx);
  if (id.endsWith(".")) id = id.slice(0, -1);
  if (!id) return null;

  let label = id;
  let shape: Shape = "rect";
  const afterId = stmt.slice(next);
  const opener = SHAPE_OPENERS.find((o) => afterId.startsWith(o.open));
  if (opener) {
    const closeIdx = labelEnd(afterId, opener.open, opener.close);
    if (closeIdx >= 0) {
      label = cleanLabel(afterId.slice(opener.open.length, closeIdx));
      shape = opener.shape;
      next += closeIdx + opener.close.length;
    }
  }
  const classTail = /^:::[\w-]+/.exec(stmt.slice(next));
  if (classTail) next += classTail[0].length;

  const existing = scan.nodes.get(id);
  if (!existing) {
    scan.nodes.set(id, { id, label: label || id, shape, group });
  } else {
    if (opener) {
      existing.label = label || id;
      existing.shape = shape;
    }
    if (group && !existing.group) existing.group = group;
  }
  return { id, next };
}

function readEdge(
  stmt: string,
  pos: number,
): { label?: string; style: DiagramEdge["style"]; next: number } | null {
  const rest = stmt.slice(pos);
  const textForm = ARROW_TEXT_RE.exec(rest);
  if (textForm) {
    const marker = textForm[1] + textForm[3];
    return {
      label: cleanLabel(textForm[2]),
      style: marker.includes(".")
        ? "dotted"
        : marker.includes("=")
          ? "thick"
          : "solid",
      next: pos + textForm[0].length,
    };
  }
  const plain = ARROW_RE.exec(rest);
  if (!plain) return null;
  const body = plain[2];
  return {
    label: plain[4] !== undefined ? cleanLabel(plain[4]) : undefined,
    style: body.includes(".")
      ? "dotted"
      : body.includes("=")
        ? "thick"
        : "solid",
    next: pos + plain[0].length,
  };
}

function parseFlowStatement(
  stmt: string,
  scan: FlowchartScan,
  group: string | undefined,
): void {
  let pos = 0;
  let previous: string[] = [];
  let current: string[] = [];
  let pendingEdge: { label?: string; style: DiagramEdge["style"] } | null =
    null;

  const flush = () => {
    if (pendingEdge && previous.length && current.length) {
      for (const from of previous) {
        for (const to of current) {
          scan.edges.push({
            id: `e${scan.edges.length}`,
            from,
            to,
            label: pendingEdge.label || undefined,
            style: pendingEdge.style,
          });
        }
      }
    }
  };

  while (pos < stmt.length) {
    while (pos < stmt.length && /\s/.test(stmt[pos])) pos += 1;
    if (pos >= stmt.length) break;
    const node = readNode(stmt, pos, scan, group);
    if (!node) break;
    current.push(node.id);
    pos = node.next;
    while (pos < stmt.length && /\s/.test(stmt[pos])) pos += 1;
    if (stmt[pos] === "&") {
      pos += 1;
      continue;
    }
    const edge = readEdge(stmt, pos);
    if (!edge) break;
    flush();
    previous = current;
    current = [];
    pendingEdge = { label: edge.label, style: edge.style };
    pos = edge.next;
  }
  flush();
}

/** Keywords are lower case; `Click[...]` and `Class` are ordinary node ids. */
const FLOW_IGNORED =
  /^(style|classDef|class|linkStyle|click|direction|accTitle|accDescr|title)\b/;

/** `state "Label" as id`, `state id <<choice>>`, `state id {`. */
const STATE_DECL_RE =
  /^state\s+(?:"([^"]*)"\s+as\s+)?([\p{L}\p{N}_.-]+)\s*(<<\w+>>)?\s*(\{)?$/u;

/**
 * An arrow can name a subgraph (`User --> api`), also before the subgraph is
 * declared, so the id was read as a node and drawn as an extra box. Removes
 * those nodes and leaves the arrow on the subgraph's frame. Returns the ids
 * of the subgraphs that get a frame: those holding nodes of their own.
 */
function connectSubgraphs(
  scan: FlowchartScan,
  parentOf: Map<string, string | undefined>,
): Set<string> {
  const mentioned = new Map<string, string>();
  for (const { id, label } of scan.groups) {
    const node = scan.nodes.get(id);
    // `subgraph Api` with a node `Api` inside it: that node is a real box.
    if (node && node.group !== id) {
      mentioned.set(id, label);
      scan.nodes.delete(id);
    }
  }
  const framed = new Set<string>();
  for (const node of scan.nodes.values()) {
    if (node.group) framed.add(node.group);
  }

  const isWithin = (id: string, outer: string): boolean => {
    const parent = parentOf.get(id);
    return (
      parent !== undefined && (parent === outer || isWithin(parent, outer))
    );
  };
  const endpoint = new Map<string, string>();
  for (const [id, label] of mentioned) {
    if (framed.has(id)) continue;
    // Only frames around nodes are drawn; one that just wraps other
    // subgraphs is stood for by the first of those.
    const inner = scan.groups.find(
      (g) => framed.has(g.id) && isWithin(g.id, id),
    );
    if (inner) endpoint.set(id, inner.id);
    // Mermaid draws an empty subgraph as a plain box.
    else scan.nodes.set(id, { id, label, shape: "rect" });
  }
  for (const edge of scan.edges) {
    edge.from = endpoint.get(edge.from) ?? edge.from;
    edge.to = endpoint.get(edge.to) ?? edge.to;
  }
  return framed;
}

function parseFlowchart(
  lines: string[],
  kind: "flowchart" | "state",
): ParsedDiagram | null {
  const header = lines[0] ?? "";
  const dirMatch = /\b(TD|TB|LR|RL|BT)\b/.exec(header);
  const direction: "DOWN" | "RIGHT" =
    dirMatch && (dirMatch[1] === "LR" || dirMatch[1] === "RL")
      ? "RIGHT"
      : "DOWN";

  const scan: FlowchartScan = {
    direction,
    nodes: new Map(),
    edges: [],
    groups: [],
  };
  const groupStack: string[] = [];
  const parentOf = new Map<string, string | undefined>();
  let inNote = false;

  for (const raw of lines.slice(1)) {
    for (const stmtRaw of splitStatements(raw)) {
      const stmt = stmtRaw.trim();
      if (!stmt) continue;
      const sub = /^subgraph\s+(.+)$/i.exec(stmt);
      if (sub) {
        const spec = sub[1].trim();
        const titled = /^([^\s[]+)\s*\[(.+)\]$/.exec(spec);
        const id = titled ? titled[1] : spec.replace(/\s+/g, "_");
        const label = cleanLabel(titled ? titled[2] : spec);
        if (!scan.groups.some((g) => g.id === id)) {
          scan.groups.push({ id, label });
          parentOf.set(id, groupStack[groupStack.length - 1]);
        }
        groupStack.push(id);
        continue;
      }
      if (/^end$/.test(stmt)) {
        groupStack.pop();
        continue;
      }
      if (!inNote && FLOW_IGNORED.test(stmt)) continue;
      if (kind === "state") {
        if (inNote) {
          inNote = !/^end\s+note$/i.test(stmt);
          continue;
        }
        const note = /^note\s+(?:left|right)\s+of\s+[^:]+(:)?/i.exec(stmt);
        if (note) {
          inNote = !note[1];
          continue;
        }
        const declared = STATE_DECL_RE.exec(stmt);
        if (declared) {
          const [, label, id, stereotype, opens] = declared;
          // A composite's box is its inner states; only a label is kept.
          if (label || !opens) {
            scan.nodes.set(id, {
              id,
              label: cleanLabel(label ?? id),
              shape: stereotype === "<<choice>>" ? "diamond" : "rect",
              group: groupStack[groupStack.length - 1],
            });
          }
          continue;
        }
        // `A : description` names a state without an edge.
        const desc = /^([A-Za-z0-9_\-[\]*]+)\s*:\s*(.+)$/.exec(stmt);
        if (desc && !stmt.includes("-->")) {
          const id = desc[1].replace(/\[\*\]/g, "start_end");
          const existing = scan.nodes.get(id);
          if (existing) existing.label = cleanLabel(desc[2]);
          else
            scan.nodes.set(id, {
              id,
              label: cleanLabel(desc[2]),
              shape: "round",
              group: groupStack[groupStack.length - 1],
            });
          continue;
        }
        // `A --> B : label` → `A -->|label| B`
        const transition = /^(.+?)\s*-->\s*(.+?)(?:\s*:\s*(.+))?$/.exec(stmt);
        if (transition) {
          const [, from, to, label] = transition;
          const norm = (s: string) =>
            s.trim() === "[*]" ? "start_end((●))" : s.trim();
          parseFlowStatement(
            `${norm(from)} -->${label ? `|${label.trim()}|` : ""} ${norm(to)}`,
            scan,
            groupStack[groupStack.length - 1],
          );
          continue;
        }
      }
      parseFlowStatement(stmt, scan, groupStack[groupStack.length - 1]);
    }
  }

  const framed = connectSubgraphs(scan, parentOf);
  const nodes = [...scan.nodes.values()];
  if (nodes.length < 2) return null;
  return {
    kind: "flowchart",
    direction,
    nodes,
    edges: scan.edges,
    groups: scan.groups.filter((g) => framed.has(g.id)),
    messages: [],
  };
}

// ---------------------------------------------------------------------------
// Sequence diagram
// ---------------------------------------------------------------------------

const MESSAGE_RE =
  /^(.+?)\s*(<<-->>|<<->>|-->>|->>|-->|->|--\)|-\)|--x|-x)\s*([^:]+?)\s*:\s*(.*)$/;

function parseSequence(lines: string[]): ParsedDiagram | null {
  const participants = new Map<string, string>();
  const messages: SequenceMessage[] = [];
  const blockStack: string[] = [];

  const ensure = (rawId: string, label?: string) => {
    const id = rawId.trim().replace(/^"|"$/g, "");
    if (!id) return "";
    if (!participants.has(id)) participants.set(id, cleanLabel(label ?? id));
    else if (label) participants.set(id, cleanLabel(label));
    return id;
  };

  for (const raw of lines.slice(1)) {
    const stmt = raw.trim();
    const participant =
      /^(?:create\s+)?(?:participant|actor)\s+(.+?)(?:\s+as\s+(.+))?$/i.exec(
        stmt,
      );
    if (participant) {
      ensure(participant[1], participant[2]);
      continue;
    }
    const block = /^(loop|alt|opt|par|critical|break|rect)\b\s*(.*)$/i.exec(
      stmt,
    );
    if (block) {
      // A `rect` only colours the background; it has no text of its own.
      blockStack.push(
        /^rect$/i.test(block[1])
          ? (blockStack[blockStack.length - 1] ?? "")
          : cleanLabel(`${block[1]} ${block[2]}`.trim()),
      );
      continue;
    }
    if (/^(else|and|option)\b/i.test(stmt)) {
      blockStack[blockStack.length - 1] = cleanLabel(stmt);
      continue;
    }
    if (/^end$/i.test(stmt)) {
      blockStack.pop();
      continue;
    }
    if (
      /^(note|activate|deactivate|autonumber|title|accTitle|accDescr|box|link|links|properties|details)\b/i.test(
        stmt,
      )
    ) {
      continue;
    }
    const message = MESSAGE_RE.exec(stmt);
    if (!message) continue;
    const from = ensure(message[1].replace(/\+|-$/g, ""));
    const to = ensure(message[3].replace(/^\+|^-/g, ""));
    if (!from || !to) continue;
    messages.push({
      index: messages.length,
      from,
      to,
      text: cleanLabel(message[4]),
      style: /^(<<)?--/.test(message[2]) ? "dotted" : "solid",
      block: blockStack[blockStack.length - 1] || undefined,
    });
  }

  if (participants.size < 2 || messages.length === 0) return null;
  return {
    kind: "sequence",
    direction: "RIGHT",
    nodes: [...participants.entries()].map(([id, label]) => ({
      id,
      label,
      shape: "rect" as const,
    })),
    edges: [],
    groups: [],
    messages,
  };
}

// ---------------------------------------------------------------------------
// Class diagram
// ---------------------------------------------------------------------------

/** `Repo~T~` and `Repo:::style` are both the class `Repo`. */
const CLASS_SUFFIX_RE = /([\w.])(?:~[^\s:{]*~|:::[\w-]+)+/g;
const CLASS_REL_RE =
  /^([\w.]+)(?:\s+"[^"]*")?\s*(<\|--|<\|\.\.|\*--|o--|--\|>|-->|\.\.>|\.\.\|>|--\*|--o|--|\.\.|<--|<\.\.)\s*(?:"[^"]*"\s+)?([\w.]+)(?:\s*:\s*(.*))?$/;

function parseClass(lines: string[]): ParsedDiagram | null {
  const nodes = new Map<
    string,
    Omit<DiagramNode, "x" | "y" | "width" | "height">
  >();
  const edges: Omit<DiagramEdge, "points">[] = [];
  let openClass: string | null = null;
  const members = new Map<string, string[]>();

  const ensure = (id: string, label?: string) => {
    if (!nodes.has(id))
      nodes.set(id, { id, label: label ?? id, shape: "rect" });
    else if (label) nodes.get(id)!.label = label;
  };

  for (const raw of lines.slice(1)) {
    const stmt = raw.trim();
    if (openClass) {
      if (stmt === "}") {
        openClass = null;
        continue;
      }
      const list = members.get(openClass) ?? [];
      if (list.length < 4 && !/^<</.test(stmt))
        list.push(stmt.replace(/^[+\-#~]\s*/, ""));
      members.set(openClass, list);
      continue;
    }
    const bare = stmt.replace(CLASS_SUFFIX_RE, "$1");
    const classDecl =
      /^class\s+([\w.]+)(?:\["([^"]*)"\])?\s*(?:\{\s*\}|(\{))?\s*$/.exec(bare);
    if (classDecl) {
      ensure(classDecl[1], classDecl[2]);
      if (classDecl[3]) openClass = classDecl[1];
      continue;
    }
    const memberLine = /^([\w.]+)\s*:(?!:)\s*(.+)$/.exec(stmt);
    if (memberLine && !/[<>-]/.test(memberLine[1])) {
      ensure(memberLine[1]);
      const list = members.get(memberLine[1]) ?? [];
      if (list.length < 4) list.push(memberLine[2].replace(/^[+\-#~]\s*/, ""));
      members.set(memberLine[1], list);
      continue;
    }
    const rel = CLASS_REL_RE.exec(bare);
    if (rel) {
      const [, a, op, b, label] = rel;
      ensure(a);
      ensure(b);
      // Mermaid draws `A <|-- B` as B inheriting from A; keep the arrow
      // pointing at the head side so the animation flows toward it.
      const headOnLeft = op.startsWith("<");
      edges.push({
        id: `e${edges.length}`,
        from: headOnLeft ? b : a,
        to: headOnLeft ? a : b,
        label: label ? cleanLabel(label) : undefined,
        style: op.includes("..") ? "dotted" : "solid",
      });
    }
  }

  if (nodes.size < 2) return null;
  for (const [id, list] of members) {
    const node = nodes.get(id);
    if (node && list.length)
      node.label = `${node.label}\n${list.slice(0, 3).join("\n")}`;
  }
  return {
    kind: "class",
    direction: "DOWN",
    nodes: [...nodes.values()],
    edges,
    groups: [],
    messages: [],
  };
}

// ---------------------------------------------------------------------------

export function parseMermaid(source: string): ParsedDiagram | null {
  const lines = stripComments(source);
  if (!lines.length) return null;
  // `graph LR; A-->B; B-->C` puts statements on the header line.
  const [head, ...inline] = splitStatements(lines[0]);
  lines.splice(0, 1, head, ...inline);
  const header = lines[0].trim().toLowerCase();
  try {
    if (/^(flowchart|graph)\b/.test(header))
      return parseFlowchart(lines, "flowchart");
    if (/^statediagram/.test(header)) return parseFlowchart(lines, "state");
    if (/^sequencediagram/.test(header)) return parseSequence(lines);
    if (/^classdiagram/.test(header)) return parseClass(lines);
  } catch {
    return null;
  }
  return null;
}
