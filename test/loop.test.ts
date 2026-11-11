import { describe, expect, test } from "bun:test";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { apply } from "../src/apply.ts";
import type { Floe, FloeModel, Ring } from "../src/floe.ts";
import type { Assessor, JudgeInput } from "../src/judge.ts";
import { type Evidence, EvidenceLog, type Longview } from "../src/longview.ts";
import { FolderNotebook } from "../src/notebook.ts";
import { radarHtml } from "../src/report.ts";
import { review } from "../src/review.ts";

/*
 * The whole loop with fakes: review a landscape, tick an approval, apply it. Checks what
 * lands in Floe and in the notes, without any network or model calls.
 */

function fakeFloe() {
  const model: FloeModel = {
    landscape: { id: "L1", name: "Demo", description: "A demo", radar: [{ technology: "LangChain", ring: "adopt" }, { technology: "GPT-4o", ring: "adopt" }] },
    objects: [
      { id: "o1", name: "Orchestrator", type: "app", parentId: null, technologies: ["LangChain", "React"], status: "live", external: false, description: "" },
      { id: "o2", name: "FAQ bot", type: "app", parentId: null, technologies: ["GPT-4o"], status: "deprecated", external: false, description: "" },
      { id: "o3", name: "Planner", type: "component", parentId: "o1", technologies: ["Claude Sonnet 5.5"], status: "live", external: false, description: "" },
    ],
    guidanceRatings: [],
    decisions: [],
    role: "owner",
  };
  const rated: { technology: string; ring: Ring | null }[] = [];
  const decisions: { title: string; objectIds: string[] }[] = [];
  const floe = {
    landscapeUrl: (id: string) => `https://floe.test/#/l/${id}`,
    resolve: async () => ({ id: "L1", name: "Demo" }),
    model: async () => model,
    rate: async (_: string, technology: string, ring: Ring | null) => {
      rated.push({ technology, ring });
    },
    createDecision: async (_: string, d: { title: string; objectIds: string[] }) => {
      decisions.push(d);
      return { id: `d${decisions.length}`, number: decisions.length };
    },
  } as unknown as Floe;
  return { floe, rated, decisions };
}

const EVENTS: Record<string, Evidence[]> = {
  LangChain: [{ id: 11, date: "2026-09-01", kind: "release", title: "LangChain moves agents to LangGraph", summary: "", url: "https://x/11", significance: 0.6 }],
  "GPT-4o": [{ id: 21, date: "2026-08-01", kind: "release", title: "GPT-4o retired from the API", summary: "", url: "https://x/21", significance: 0.7 }],
  "Claude Sonnet 5.5": [{ id: 31, date: "2026-10-01", kind: "release", title: "Claude Sonnet 5.5 released", summary: "", url: null, significance: 0.8 }],
};

const fakeLongview = {
  dossier: async (entity: string) => ({ found: entity in EVENTS, name: entity, kind: "tool", history: "", mentions30d: 3 }),
  search: async (query: string, log: EvidenceLog) => (EVENTS[query] ?? []).map((e) => log.add(e)),
  linkFor: async (e: Evidence) => `https://longview.test/source/${e.id}`,
} as unknown as Longview;

const CALLS: Record<string, { ring: Ring; cite: number[] }> = {
  LangChain: { ring: "hold", cite: [11] },
  "GPT-4o": { ring: "retire", cite: [999] }, // invented: must be refused
  "Claude Sonnet 5.5": { ring: "adopt", cite: [31] },
};

const fakeJudge = {
  assess: async (input: JudgeInput) => {
    const c = CALLS[input.tech.name]!;
    return {
      assessment: {
        relevant: input.tech.name !== "React",
        quadrant: input.tech.name.startsWith("Claude") || input.tech.name.startsWith("GPT") ? "models" : "frameworks",
        ring: c.ring,
        confidence: "medium",
        headline: `${input.tech.name} call`,
        rationale: "Because.",
        citations: c.cite.map((eventId) => ({ eventId, why: "shows it" })),
        watch: "Next release",
      },
      searches: ["one more"],
      usage: { input: 1000, output: 200, cacheRead: 500 },
    };
  },
} as unknown as Assessor;

describe("review → approve → apply", () => {
  test("proposes, refuses invented evidence, applies only what was ticked", async () => {
    const dir = await mkdtemp(join(tmpdir(), "radar-scout-"));
    const notebook = new FolderNotebook(dir);
    const { floe, rated, decisions } = fakeFloe();

    const result = await review("Demo", { floe, longview: fakeLongview, judge: fakeJudge, notebook, folder: "Tech Radar", model: "claude-opus-5-5" }, { today: "2026-10-24", since: "2025-10-24" });

    const by = Object.fromEntries(result.proposals.map((p) => [p.technology, p]));
    expect(by.LangChain!.change).toBe("move");
    expect(by["GPT-4o"]!.change).toBe("keep");
    expect(by["GPT-4o"]!.flags).toContain("evidence-missing");
    expect(by["Claude Sonnet 5.5"]!.change).toBe("place");
    expect(by.React!.change).toBe("no-signal");
    expect(rated).toEqual([]); // a review never touches Floe

    const reviewPath = "Tech Radar/Reviews/2026-10-24 Demo";
    const note = (await notebook.read(reviewPath))!;
    expect(note).toContain("- [ ] Approve: move **LangChain** from adopt to **hold**");
    expect(note).toContain("- [ ] Approve: place **Claude Sonnet 5.5** in **adopt**");
    expect(note).not.toContain("Approve: move **GPT-4o**");
    expect(note).toContain("[LangChain moves agents to LangGraph](https://x/11)");
    // A cited source that came without a link gets one looked up before the note is written.
    expect(by["Claude Sonnet 5.5"]!.citations[0]!.url).toBe("https://longview.test/source/31");
    expect(note).toContain("The judge's first instinct was retire.");
    // The radar is drawn in the note itself, as an SVG image carried in a data: URL.
    const b64 = /!\[Tech radar\]\(data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)\)/.exec(note)?.[1];
    expect(Buffer.from(b64!, "base64").toString()).toContain(">LangChain: adopt → hold</title>");
    const techNote = (await notebook.read("Tech Radar/Technologies/LangChain"))!;
    expect(techNote).toContain("Proposed adopt → **hold**");
    expect(techNote).toContain("[[Tech Radar/Reviews/2026-10-24 Demo|2026-10-24 Demo]]");

    // A person ticks one box, and changes nothing else.
    await notebook.replace(reviewPath, "- [ ] Approve: move **LangChain**", "- [x] Approve: move **LangChain**");
    const applied = await apply(reviewPath, { floe, notebook, folder: "Tech Radar" }, { today: "2026-10-25" });
    expect(applied.applied.map((a) => a.technology)).toEqual(["LangChain"]);
    expect(applied.pending).toBe(1);
    expect(rated).toEqual([{ technology: "LangChain", ring: "hold" }]);
    expect(decisions[0]!.title).toBe("Tech radar: LangChain moves to hold");
    expect(decisions[0]!.objectIds).toEqual(["o1"]);

    const after = (await notebook.read(reviewPath))!;
    expect(after).toContain("— applied 2026-10-25, [decision 1](https://floe.test/#/l/L1)");
    expect(after).toContain("status: partly applied");
    const techAfter = (await notebook.read("Tech Radar/Technologies/LangChain"))!;
    expect(techAfter).toContain("ring: hold");
    expect(techAfter).toContain("Set to **hold**");

    // Running apply again changes nothing.
    const again = await apply(reviewPath, { floe, notebook, folder: "Tech Radar" }, { today: "2026-10-25" });
    expect(again.applied).toEqual([]);
    expect(rated).toHaveLength(1);

    // A second review the same day gets its own note and reads the history.
    const second = await review("Demo", { floe, longview: fakeLongview, judge: fakeJudge, notebook, folder: "Tech Radar", model: "claude-opus-5-5" }, { today: "2026-10-24", since: "2025-10-24", only: ["langchain"] });
    expect(second.notePath).toBe("Tech Radar/Reviews/2026-10-24 Demo (2)");
    const html = radarHtml(result.meta, result.proposals);
    expect(html).toContain("<title>Demo Radar</title>");
    expect(html).toContain("LangChain");
    expect(await readFile(join(dir, "Tech Radar/Technologies/LangChain.md"), "utf8")).toContain("2026-10-24 Demo (2)");
  });

  test("writes nothing when every judgement fails", async () => {
    const dir = await mkdtemp(join(tmpdir(), "radar-scout-"));
    const notebook = new FolderNotebook(dir);
    const { floe } = fakeFloe();
    const broken = { assess: async () => Promise.reject(new Error("401 Invalid bearer token")) } as unknown as Assessor;

    await expect(review("Demo", { floe, longview: fakeLongview, judge: broken, notebook, folder: "Tech Radar", model: "claude-opus-5-5" }, { today: "2026-10-24", since: "2025-10-24" })).rejects.toThrow("401 Invalid bearer token");
    expect(await notebook.read("Tech Radar/Reviews/2026-10-24 Demo")).toBeNull();
    expect(await notebook.read("Tech Radar/Technologies/LangChain")).toBeNull();
  });
});
