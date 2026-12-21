import { describe, expect, it } from "vitest";
import { layoutDiagram, revealOrder } from "#/lib/kt-video/diagram-layout";
import { cleanLabel, parseMermaid } from "#/lib/kt-video/mermaid-parse";

describe("parseMermaid", () => {
  it("reads a flowchart with shapes, labelled edges, chains and subgraphs", () => {
    const parsed = parseMermaid(`graph LR
  subgraph api [API layer]
    Router[/Router/] -->|parses| Handler(Request handler)
  end
  Handler --> Store[(Database)] --> Cache{{Cache}}
  Router -. "retry" .-> Handler
  style Router fill:#fff
`);

    expect(parsed).not.toBeNull();
    expect(parsed?.kind).toBe("flowchart");
    expect(parsed?.direction).toBe("RIGHT");
    expect(parsed?.nodes.map((n) => n.id)).toEqual([
      "Router",
      "Handler",
      "Store",
      "Cache",
    ]);
    expect(parsed?.nodes.find((n) => n.id === "Store")).toMatchObject({
      label: "Database",
      shape: "cylinder",
    });
    expect(parsed?.nodes.find((n) => n.id === "Router")?.group).toBe("api");
    expect(parsed?.groups).toEqual([{ id: "api", label: "API layer" }]);
    expect(parsed?.edges).toEqual([
      expect.objectContaining({
        from: "Router",
        to: "Handler",
        label: "parses",
      }),
      expect.objectContaining({ from: "Handler", to: "Store", style: "solid" }),
      expect.objectContaining({ from: "Store", to: "Cache" }),
      expect.objectContaining({
        from: "Router",
        to: "Handler",
        label: "retry",
        style: "dotted",
      }),
    ]);
  });

  const edgesOf = (source: string) =>
    parseMermaid(source)?.edges.map(
      (e) => `${e.from}>${e.to}${e.label ? `:${e.label}` : ""}`,
    );

  it("reads arrows written without spaces, next to ids that contain dashes and dots", () => {
    const source = `graph TD;
A-->B;
B-->C[Store]
C-.->D
D==>web-app
web-app --> api.v1
A--yes-->D
A --"no"--> C
B -.maybe.-> D`;

    expect(edgesOf(source)).toEqual([
      "A>B",
      "B>C",
      "C>D",
      "D>web-app",
      "web-app>api.v1",
      "A>D:yes",
      "A>C:no",
      "B>D:maybe",
    ]);
    expect(parseMermaid(source)?.nodes.map((n) => n.id)).toEqual([
      "A",
      "B",
      "C",
      "D",
      "web-app",
      "api.v1",
    ]);
  });

  it("reads a whole graph written on the header line", () => {
    expect(edgesOf("graph LR; A[Start]-->B{OK?}; B-->|yes|C;")).toEqual([
      "A>B",
      "B>C:yes",
    ]);
  });

  it("keeps brackets, semicolons and entities that are inside a quoted label", () => {
    const parsed = parseMermaid(`graph TD
  A["items[0]; next"] --> B("run()")
  B --> C["Map&lt;K, V&gt; &amp; more"]`);

    expect(parsed?.nodes.map((n) => n.label)).toEqual([
      "items[0]; next",
      "run()",
      "Map<K, V> & more",
    ]);
    expect(parsed?.edges).toHaveLength(2);
  });

  it("does not mistake a capitalised node id for a style or click statement", () => {
    expect(
      edgesOf(`graph TD
  Click[User clicks] --> Class[Load class]
  Class --> Style
  click Click "https://example.com"
  style Style fill:#fff`),
    ).toEqual(["Click>Class", "Class>Style"]);
  });

  it("fans `A & B --> C` out into one edge per source", () => {
    const parsed = parseMermaid("flowchart TD\n  A & B --> C");

    expect(parsed?.edges.map((e) => `${e.from}>${e.to}`)).toEqual([
      "A>C",
      "B>C",
    ]);
  });

  it("connects an arrow to a subgraph to its frame, not to an extra box", async () => {
    const source = `graph TD
  User --> api
  subgraph api [API layer]
    Router --> Handler
  end
  subgraph data [Data]
    Store
  end
  api -->|reads| data
  data --> Backup`;
    const parsed = parseMermaid(source)!;

    expect(parsed.nodes.map((n) => n.id)).toEqual([
      "User",
      "Router",
      "Handler",
      "Store",
      "Backup",
    ]);
    expect(parsed.edges.map((e) => `${e.from}>${e.to}`)).toEqual([
      "User>api",
      "Router>Handler",
      "api>data",
      "data>Backup",
    ]);

    const laid = await layoutDiagram("d", parsed, source);
    expect(laid.nodes).toHaveLength(5);
    // The arrow ends on the frame's border.
    const frame = laid.groups.find((g) => g.id === "api")!;
    const end = laid.edges[0].points.at(-1)!;
    const near = (a: number, b: number) => Math.abs(a - b) < 1;
    expect(
      near(end.x, frame.x) ||
        near(end.x, frame.x + frame.width) ||
        near(end.y, frame.y) ||
        near(end.y, frame.y + frame.height),
    ).toBe(true);
    // Only real boxes are revealed, still in the direction of the flow.
    expect(revealOrder(laid)).toEqual([
      "User",
      "Router",
      "Handler",
      "Store",
      "Backup",
    ]);
  });

  it("keeps an arrow to a subgraph that has no frame of its own", async () => {
    const source = `graph TD
  User --> cloud
  subgraph cloud [Cloud]
    subgraph vpc [VPC]
      App --> Db
    end
  end
  App --> later
  subgraph later [Coming later]
  end`;
    const parsed = parseMermaid(source)!;

    // Only `vpc` is framed; an empty subgraph is drawn as a box, as Mermaid does.
    expect(parsed.edges.map((e) => `${e.from}>${e.to}`)).toEqual([
      "User>vpc",
      "App>Db",
      "App>later",
    ]);
    expect(parsed.nodes.find((n) => n.id === "later")?.label).toBe(
      "Coming later",
    );
    await expect(layoutDiagram("d", parsed, source)).resolves.toBeDefined();
  });

  it("reads a sequence diagram with participants, blocks and reply arrows", () => {
    const parsed = parseMermaid(`sequenceDiagram
  participant U as User
  participant S as Server
  U->>S: GET /items
  loop retry
    S-->>U: 503
  end
  S-->>U: 200 OK
`);

    expect(parsed?.kind).toBe("sequence");
    expect(parsed?.nodes).toEqual([
      { id: "U", label: "User", shape: "rect" },
      { id: "S", label: "Server", shape: "rect" },
    ]);
    expect(parsed?.messages).toHaveLength(3);
    expect(parsed?.messages[1]).toMatchObject({
      from: "S",
      to: "U",
      text: "503",
      style: "dotted",
      block: "loop retry",
    });
    expect(parsed?.messages[2].block).toBeUndefined();
  });

  it("reads a class diagram and points inheritance at the parent", () => {
    const parsed = parseMermaid(`classDiagram
  class Animal {
    +String name
    +speak()
  }
  Animal <|-- Dog
  Dog --> Collar : wears
`);

    expect(parsed?.kind).toBe("class");
    expect(parsed?.nodes.map((n) => n.id)).toEqual(["Animal", "Dog", "Collar"]);
    expect(parsed?.nodes[0].label).toContain("String name");
    expect(parsed?.edges[0]).toMatchObject({ from: "Dog", to: "Animal" });
    expect(parsed?.edges[1]).toMatchObject({
      from: "Dog",
      to: "Collar",
      label: "wears",
    });
  });

  it("maps a state diagram onto the flowchart model", () => {
    const parsed = parseMermaid(`stateDiagram-v2
  [*] --> Idle
  Idle --> Running : start
  Running --> [*]
`);

    expect(parsed?.kind).toBe("flowchart");
    expect(parsed?.nodes.map((n) => n.id)).toEqual([
      "start_end",
      "Idle",
      "Running",
    ]);
    expect(parsed?.edges[1]).toMatchObject({
      from: "Idle",
      to: "Running",
      label: "start",
    });
  });

  it("draws no boxes for state declarations, notes and composite braces", () => {
    const parsed = parseMermaid(`stateDiagram-v2
  state "Waiting for input" as Wait
  state check <<choice>>
  [*] --> Wait
  Wait --> check
  state Active {
    Run --> Pause
  }
  check --> Active
  note right of Wait : ask once
  note left of Active
    Only one runs
  end note`);

    expect(parsed?.nodes.map((n) => [n.id, n.label])).toEqual([
      ["Wait", "Waiting for input"],
      ["check", "check"],
      ["start_end", "●"],
      ["Run", "Run"],
      ["Pause", "Pause"],
      ["Active", "Active"],
    ]);
    expect(parsed?.edges).toHaveLength(4);
  });

  it("reads right-headed inheritance and generic classes", () => {
    const parsed = parseMermaid(`classDiagram
  class Repo~T~ {
    +get(id) T
  }
  UserRepo --|> Repo~User~
  UserRepo:::hot ..|> Closeable : implements`);

    expect(parsed?.nodes.map((n) => n.id)).toEqual([
      "Repo",
      "UserRepo",
      "Closeable",
    ]);
    expect(parsed?.edges).toEqual([
      expect.objectContaining({ from: "UserRepo", to: "Repo", style: "solid" }),
      expect.objectContaining({
        from: "UserRepo",
        to: "Closeable",
        label: "implements",
        style: "dotted",
      }),
    ]);
  });

  it("names created participants and does not label messages with a rect colour", () => {
    const parsed = parseMermaid(`sequenceDiagram
  participant A as App
  create participant W as Worker
  A->>W: start
  loop poll
    rect rgb(200, 150, 255)
      A<<->>W: sync
    end
  end`);

    expect(parsed?.nodes.map((n) => n.label)).toEqual(["App", "Worker"]);
    expect(parsed?.messages.map((m) => [m.from, m.to, m.block])).toEqual([
      ["A", "W", undefined],
      ["A", "W", "loop poll"],
    ]);
  });

  it("returns null for diagram types it cannot animate and for single-node graphs", () => {
    expect(parseMermaid('pie title Pets\n  "Dogs" : 3')).toBeNull();
    expect(parseMermaid("graph TD\n  Only[One node]")).toBeNull();
    expect(parseMermaid("")).toBeNull();
  });

  it("cleans quoted labels, line breaks and HTML out of labels", () => {
    expect(cleanLabel('"Order <br/> service"')).toBe("Order\nservice");
    expect(cleanLabel("**bold** `code` &amp; <b>x</b>")).toBe("bold code & x");
  });
});
