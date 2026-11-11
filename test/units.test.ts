import { describe, expect, test } from "bun:test";
import { type FloeModel, technologiesInUse, type TechnologyInUse } from "../src/floe.ts";
import { briefing, quadrantOf, type Assessment } from "../src/judge.ts";
import { type Evidence, EvidenceLog, mentions } from "../src/longview.ts";
import { readResponse } from "../src/mcp.ts";
import { approvals, historyFor, markApplied } from "../src/notes.ts";
import { validate } from "../src/validate.ts";
import { noteQuadrant } from "../src/review.ts";

const ev = (id: number, title: string, summary = ""): Evidence => ({ id, date: "2026-10-01", kind: "release", title, summary, url: null, significance: 0.5 });

const tech = (over: Partial<TechnologyInUse> = {}): TechnologyInUse => ({
  name: "LangChain",
  ring: "adopt",
  guidance: null,
  usedBy: [{ id: "o1", path: "Platform/Orchestrator", type: "app", status: "live" }],
  ...over,
});

const assessment = (over: Partial<Assessment> = {}): Assessment => ({
  relevant: true,
  quadrant: "frameworks",
  ring: "hold",
  confidence: "medium",
  headline: "h",
  rationale: "r",
  citations: [{ eventId: 1, why: "w" }],
  watch: "x",
  ...over,
});

describe("mentions", () => {
  test("matches whole words only", () => {
    expect(mentions(ev(1, "LangChain 1.0 released"), ["LangChain"])).toBe(true);
    expect(mentions(ev(1, "Agents on Google Cloud"), ["Go"])).toBe(false);
    expect(mentions(ev(1, "A new A2A spec"), ["A2A"])).toBe(true);
    expect(mentions(ev(1, "FLUX 3 Image"), ["Pinecone"])).toBe(false);
  });
  test("reads the summary too, ignoring case", () => {
    expect(mentions(ev(1, "Vector DB news", "pinecone raises prices"), ["Pinecone"])).toBe(true);
  });
  test("handles names with regex characters", () => {
    expect(mentions(ev(1, "Claude Sonnet 5.5 is out"), ["Claude Sonnet 5.5"])).toBe(true);
    expect(mentions(ev(1, "Claude Sonnet 525"), ["Claude Sonnet 5.5"])).toBe(false);
  });
});

describe("validate", () => {
  test("keeps a well-cited move", () => {
    const log = new EvidenceLog();
    log.add(ev(1, "LangChain deprecates chains"));
    const p = validate(tech(), assessment(), log);
    expect(p.change).toBe("move");
    expect(p.proposed).toBe("hold");
    expect(p.citations.map((c) => c.id)).toEqual([1]);
    expect(p.flags).toContain("big-move");
  });

  test("a move citing only invented events is turned back into keep", () => {
    const p = validate(tech(), assessment({ ring: "trial", citations: [{ eventId: 999, why: "made up" }] }), new EvidenceLog());
    expect(p.change).toBe("keep");
    expect(p.proposed).toBe("adopt");
    expect(p.wanted).toBe("trial");
    expect(p.flags).toEqual(expect.arrayContaining(["evidence-missing", "invented-citations"]));
  });

  test("keeping the ring needs no evidence", () => {
    const p = validate(tech(), assessment({ ring: "adopt", citations: [] }), new EvidenceLog());
    expect(p.change).toBe("keep");
    expect(p.flags).toEqual([]);
  });

  test("an unrated technology with evidence is a placement", () => {
    const log = new EvidenceLog();
    log.add(ev(1, "x"));
    const p = validate(tech({ ring: null }), assessment({ ring: "trial" }), log);
    expect(p.change).toBe("place");
  });

  test("an unrated technology without evidence stays off the radar", () => {
    const p = validate(tech({ ring: null }), assessment({ ring: "trial", citations: [] }), new EvidenceLog());
    expect(p.change).toBe("keep");
    expect(p.proposed).toBeNull();
  });

  test("flags guidance that disagrees and duplicate citations collapse", () => {
    const log = new EvidenceLog();
    log.add(ev(1, "x"));
    const p = validate(
      tech({ guidance: { ring: "retire", note: null } }),
      assessment({ ring: "trial", citations: [{ eventId: 1, why: "a" }, { eventId: 1, why: "b" }] }),
      log,
    );
    expect(p.citations).toHaveLength(1);
    expect(p.flags).toContain("guidance-differs");
    expect(p.flags).not.toContain("invented-citations");
  });
});

describe("technologiesInUse", () => {
  const model = {
    landscape: { id: "l", name: "L", description: "", radar: [{ technology: "react", ring: "adopt" }, { technology: "jQuery", ring: "hold" }] },
    objects: [
      { id: "s", name: "Shop", type: "system", parentId: null, technologies: ["React"], status: "live", external: false, description: "" },
      { id: "a", name: "Web", type: "app", parentId: "s", technologies: ["React", " TypeScript "], status: "future", external: false, description: "" },
    ],
    guidanceRatings: [{ technology: "React", ring: "trial", name: "React", note: "pack" }],
    decisions: [],
    role: "owner",
  } as unknown as FloeModel;

  test("groups by name ignoring case, with paths, radar and guidance", () => {
    const techs = technologiesInUse(model);
    expect(techs.map((t) => t.name)).toEqual(["jQuery", "React", "TypeScript"]);
    const react = techs.find((t) => t.name === "React")!;
    expect(react.ring).toBe("adopt");
    expect(react.guidance?.ring).toBe("trial");
    expect(react.usedBy.map((u) => u.path)).toEqual(["Shop", "Shop/Web"]);
    expect(techs.find((t) => t.name === "jQuery")!.usedBy).toEqual([]);
  });
});

describe("approvals", () => {
  const note = [
    "- [ ] Approve: move **LangChain** from adopt to **hold**",
    "- [x] Approve: move **GPT-4o** from adopt to **retire**",
    "- [X] Approve: place **Claude Sonnet 5.5** in **adopt**",
    "* [x] Approve: move **Pinecone** from adopt to **trial** — applied 2026-10-24",
    "- [x] Approve: move **Odd** from adopt to **sideways**",
  ].join("\n");

  test("reads ticked lines, including an edited ring, and spots applied ones", () => {
    const a = approvals(note);
    expect(a.map((x) => [x.technology, x.ring, x.kind, x.applied])).toEqual([
      ["GPT-4o", "retire", "move", false],
      ["Claude Sonnet 5.5", "adopt", "place", false],
      ["Pinecone", "trial", "move", true],
    ]);
  });

  test("a line marked applied parses as applied", () => {
    const line = markApplied("- [x] Approve: move **A** from adopt to **hold**", "2026-10-24", { number: 3, url: "u" });
    expect(approvals(line)[0]!.applied).toBe(true);
  });
});

describe("historyFor", () => {
  test("returns the history section, capped from the start", () => {
    const note = `# X\n\nIntro\n\n## History\n\n### one\n${"a".repeat(50)}\n### two\nlatest`;
    expect(historyFor(note)).toStartWith("### one");
    const capped = historyFor(note, 20);
    expect(capped).toStartWith("…");
    expect(capped).toEndWith("latest");
  });
});

describe("briefing", () => {
  test("tells the judge about usage, ring, guidance and history", () => {
    const text = briefing({
      tech: tech({ guidance: { ring: "hold", note: "EOL" } }),
      landscape: { name: "L", description: "d" },
      dossier: { found: false, name: "LangChain", kind: null, history: "", mentions30d: null },
      evidence: [ev(7, "LangChain v1")],
      history: "### 2025-10-01 · L\nKept in adopt",
      today: "2026-10-24",
    });
    expect(text).toContain("Current ring: adopt");
    expect(text).toContain("Platform/Orchestrator (app, live)");
    expect(text).toContain("rates it hold (EOL)");
    expect(text).toContain("[event:7]");
    expect(text).toContain("Kept in adopt");
  });
});

describe("readResponse", () => {
  test("finds the reply in an event stream", async () => {
    const body = 'event: message\ndata: {"jsonrpc":"2.0","method":"notifications/progress"}\n\nevent: message\ndata: {"jsonrpc":"2.0","id":2,"result":{"ok":true}}\n\n';
    const res = new Response(body, { headers: { "content-type": "text/event-stream" } });
    expect((await readResponse(res, 2)).result).toEqual({ ok: true });
  });
  test("reads plain JSON", async () => {
    const res = new Response('{"jsonrpc":"2.0","id":1,"result":3}', { headers: { "content-type": "application/json" } });
    expect((await readResponse(res, 1)).result).toBe(3);
  });
});

describe("relevance", () => {
  test("an irrelevant assessment becomes no-signal and keeps the judge's reason", () => {
    const p = validate(tech({ name: "React" }), assessment({ relevant: false, headline: "Longview's React is ReAct prompting." }), new EvidenceLog());
    expect(p.change).toBe("no-signal");
    expect(p.proposed).toBe("adopt");
    expect(p.headline).toContain("ReAct");
  });
});

describe("quadrantOf", () => {
  test("keeps current section names and maps the old frameworks & protocols one", () => {
    expect(quadrantOf("standards")).toBe("standards");
    expect(quadrantOf("frameworks & protocols")).toBe("frameworks");
    expect(quadrantOf("nonsense")).toBeNull();
    expect(quadrantOf(undefined)).toBeNull();
  });
});

describe("noteQuadrant", () => {
  test("reads the section from a technology note's frontmatter", () => {
    expect(noteQuadrant("---\ntype: technology\nring: assess\nquadrant: standards\n---\n# OpenAPI")).toBe("standards");
    expect(noteQuadrant("---\nquadrant: frameworks & protocols\n---\n")).toBe("frameworks");
    expect(noteQuadrant("# No frontmatter\nquadrant: models")).toBeNull();
    expect(noteQuadrant(null)).toBeNull();
  });
});
