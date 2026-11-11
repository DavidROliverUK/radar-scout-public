import { describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Floe, FloeModel, Ring } from "../src/floe.ts";
import { type Evidence, type EvidenceLog, type Longview, mentions } from "../src/longview.ts";
import { FolderNotebook } from "../src/notebook.ts";
import { type Advisor, applyAlert, checkedAction, ledgerPath, triage, watch } from "../src/watch.ts";

/*
 * The weekly watch with fakes: which news is serious enough to raise, that nothing is raised
 * twice, that watch never touches Floe, and that apply acts only on ticked boxes.
 */

const ev = (id: number, title: string, kind: string, significance: number | null, summary = ""): Evidence => ({
  id,
  date: "2026-10-23",
  kind,
  title,
  summary,
  url: `https://news.test/${id}`,
  significance,
});

const LC = ["LangChain"];

describe("triage", () => {
  test("raises serious news that is significant enough", () => {
    expect(triage(ev(1, "LangChain 0.4 deprecates AgentExecutor", "release", 0.62), LC)).toEqual(["deprecation"]);
    expect(triage(ev(2, "Critical RCE in the LangChain loader", "result", 0.7), LC)).toEqual(["security"]);
    expect(triage(ev(3, "OpenAI API outage", "incident", 0.8), ["OpenAI API"])).toEqual(["outage"]);
    expect(triage(ev(4, "Data leak at a vendor", "incident", 0.6, "Attackers reached LangChain deployments."), LC)).toEqual(["incident"]);
  });

  test("drops routine news, and serious news below the threshold", () => {
    expect(triage(ev(5, "LangChain 0.4 released with new integrations", "release", 0.9), LC)).toBeNull();
    expect(triage(ev(6, "Opinion: why LangChain agents need memory", "opinion", 0.7), LC)).toBeNull();
    expect(triage(ev(7, "LangChain deprecates an old loader", "release", 0.4), LC)).toBeNull();
    expect(triage(ev(8, "LangChain deprecates an old loader", "release", null), LC)).toBeNull();
    expect(triage(ev(7, "LangChain deprecates an old loader", "release", 0.4), LC, 0.3)).toEqual(["deprecation"]);
  });

  test("counts a concern only where the technology is named", () => {
    // A roundup: the security flaw and the technology are in different stories.
    const roundup = ev(9, "Data Points: a model cuts prices", "release", 0.7, "A lab cut its prices. A model found a critical PHP security flaw. Another model rivals LangChain agents in speed.");
    expect(triage(roundup, LC)).toBeNull();
    expect(triage(ev(9, "Weekly news", "incident", 0.7, "A breach hit an unrelated vendor."), LC)).toBeNull();
  });

  test("a model's suggestion must cite only the event it was given", () => {
    const e = ev(10, "x", "incident", 0.9);
    expect(checkedAction([e], { action: "Patch it.", cites: [10] })).toBe("Patch it.");
    expect(checkedAction([e], { action: "Patch it.", cites: [] })).toBeNull();
    expect(checkedAction([e], { action: "Patch it.", cites: [10, 99] })).toBeNull();
    expect(checkedAction([e], { action: "As event 99 shows, patch it.", cites: [10] })).toBeNull();
  });
});

const EVENTS: Evidence[] = [
  ev(101, "LangChain deprecates AgentExecutor ahead of 1.0", "release", 0.65, "Agents move to LangGraph; AgentExecutor reaches end of life in March."),
  ev(102, "LangChain 0.4.2 adds new integrations", "release", 0.45),
  ev(103, "Prompt injection vulnerability found in GPT-4o tool calling", "result", 0.72),
  ev(104, "Old LangChain deprecation note", "release", 0.9),
];
EVENTS[3]!.date = "2026-01-01"; // outside the window

function fakes() {
  const model: FloeModel = {
    landscape: { id: "L1", name: "Demo", description: "", radar: [{ technology: "LangChain", ring: "adopt" }] },
    objects: [
      { id: "o1", name: "Orchestrator", type: "app", parentId: null, technologies: ["LangChain"], status: "live", external: false, description: "", owner: "AI Platform" },
      { id: "o2", name: "FAQ bot", type: "app", parentId: null, technologies: ["GPT-4o", "LangChain"], status: "deprecated", external: false, description: "" },
    ],
    guidanceRatings: [],
    decisions: [],
    diagrams: [{ id: "d1", name: "Context", objectIds: ["o1", "o2"] }],
    role: "owner",
  };
  const writes: string[] = [];
  const decisions: { title: string; objectIds: string[] }[] = [];
  const floe = {
    landscapeUrl: (id: string) => `https://floe.test/#/l/${id}`,
    resolve: async () => ({ id: "L1", name: "Demo" }),
    model: async () => model,
    rate: async (_: string, technology: string, ring: Ring | null) => void writes.push(`rate ${technology} ${ring}`),
    createDecision: async (_: string, d: { title: string; objectIds: string[] }) => {
      writes.push(`decision ${d.title}`);
      decisions.push(d);
      return { id: `d${decisions.length}`, number: decisions.length };
    },
  } as unknown as Floe;
  // Like Longview's search with `names`: only events that mention the technology, in the window.
  const longview = {
    dossier: async (entity: string) => ({ found: false, name: entity, kind: null, history: "", mentions30d: null }),
    search: async (_query: string, log: EvidenceLog, opts: { since?: string; names?: string[] }) =>
      EVENTS.filter((e) => (!opts.since || e.date >= opts.since) && mentions(e, opts.names ?? [])).map((e) => log.add(e)),
  } as unknown as Longview;
  return { floe, longview, writes, decisions };
}

describe("watch → tick → apply", () => {
  test("raises each serious event once, never writes to Floe, applies only what is ticked", async () => {
    const notebook = new FolderNotebook(await mkdtemp(join(tmpdir(), "radar-watch-")));
    const { floe, longview, writes, decisions } = fakes();
    const deps = { floe, longview, notebook, folder: "Tech Radar" };

    const first = await watch("Demo", deps, { today: "2026-10-24", since: "2026-10-20" });
    expect(first.alerts.map((a) => a.alert.events[0]!.id)).toEqual([101, 103]);
    expect(writes).toEqual([]); // watch never touches Floe

    const lc = first.alerts.find((a) => a.alert.events[0]!.id === 101)!;
    expect(lc.path).toBe("Tech Radar/Alerts/2026-10-24 LangChain — LangChain deprecates AgentExecutor ahead of 1.0");
    const note = (await notebook.read(lc.path))!;
    expect(note).toContain("type: radar-alert");
    expect(note).toContain("[LangChain deprecates AgentExecutor ahead of 1.0](https://news.test/101)");
    expect(note).toContain("| Orchestrator | app | AI Platform | live | Context | LangChain |");
    expect(note).toContain("| FAQ bot | app | — | deprecated | Context | LangChain |");
    expect(note).toContain("on the radar in **adopt**");
    expect(note).toContain("plan a migration"); // the template, with no model
    expect(await notebook.read("Tech Radar/Technologies/LangChain")).toContain("Deprecation: [LangChain deprecates AgentExecutor");

    // The next day's run finds the same events and raises nothing.
    const second = await watch("Demo", deps, { today: "2026-10-25", since: "2026-10-20" });
    expect(second.alerts).toEqual([]);
    expect(second.alreadyRaised).toBe(2);
    expect(await notebook.read(ledgerPath("Tech Radar"))).toContain("- 101 · L1 · 2026-10-24 ·");

    // Nothing ticked: nothing happens.
    const untouched = await applyAlert(lc.path, note, deps, { today: "2026-10-25" });
    expect(untouched).toEqual({ decision: false, review: false, pending: 2 });
    expect(writes).toEqual([]);

    // Tick the decision only.
    await notebook.replace(lc.path, "- [ ] Approve: record a decision in Floe", "- [x] Approve: record a decision in Floe");
    const applied = await applyAlert(lc.path, (await notebook.read(lc.path))!, deps, { today: "2026-10-25" });
    expect(applied).toEqual({ decision: true, review: false, pending: 1 });
    expect(decisions[0]!.title).toBe("Respond to: LangChain deprecates AgentExecutor ahead of 1.0");
    expect(decisions[0]!.objectIds).toEqual(["o1", "o2"]);
    const after = (await notebook.read(lc.path))!;
    expect(after).toContain("- [x] Approve: record a decision in Floe — applied 2026-10-25, [decision 1]");
    expect(after).toContain("status: partly applied");
    expect(await notebook.read("Tech Radar/Technologies/LangChain")).not.toContain("for the next review");

    // Running it again does nothing more; ticking the other box adds to the next review.
    await applyAlert(lc.path, after, deps, { today: "2026-10-25" });
    expect(decisions).toHaveLength(1);
    await notebook.replace(lc.path, "- [ ] Approve: add to the next radar review", "- [x] Approve: add to the next radar review");
    const both = await applyAlert(lc.path, (await notebook.read(lc.path))!, deps, { today: "2026-10-26" });
    expect(both).toEqual({ decision: false, review: true, pending: 0 });
    expect(await notebook.read("Tech Radar/Technologies/LangChain")).toContain("### 2026-10-26 · for the next review");
    expect(await notebook.read(lc.path)).toContain("status: applied");
    expect(writes).toEqual(["decision Respond to: LangChain deprecates AgentExecutor ahead of 1.0"]);
  });

  test("a model's suggestion is used when it checks out, and replaced when it doesn't", async () => {
    const notebook = new FolderNotebook(await mkdtemp(join(tmpdir(), "radar-watch-")));
    const { floe, longview } = fakes();
    const advisor: Advisor = {
      name: "claude-opus-5-5",
      suggest: async (es) => (es[0]!.id === 101 ? { action: "Move the Orchestrator off AgentExecutor before March.", cites: [101] } : { action: "See event 7.", cites: [7] }),
    };
    const r = await watch("Demo", { floe, longview, notebook, folder: "Tech Radar", advisor }, { today: "2026-10-24", since: "2026-10-20" });
    const [lc, gpt] = r.alerts;
    expect(lc!.alert.actionBy).toBe("claude-opus-5-5");
    expect(await notebook.read(lc!.path)).toContain("Move the Orchestrator off AgentExecutor before March.");
    expect(gpt!.alert.actionBy).toBe("template");
  });

  test("several events of the same kind about one technology become one alert", async () => {
    const notebook = new FolderNotebook(await mkdtemp(join(tmpdir(), "radar-watch-")));
    const { floe } = fakes();
    const cves = [ev(201, "vLLM: DoS via oversized requests (CVE-1)", "result", 0.6), ev(202, "vLLM: cache oracle across tenants (CVE-2)", "result", 0.6)];
    const longview = {
      dossier: async (entity: string) => ({ found: false, name: entity, kind: null, history: "", mentions30d: null }),
      search: async (_q: string, log: EvidenceLog, opts: { names?: string[] }) => cves.filter((e) => mentions(e, opts.names ?? [])).map((e) => log.add(e)),
    } as unknown as Longview;
    const model = await floe.model("L1");
    model.objects[0]!.technologies.push("vLLM");
    const r = await watch("Demo", { floe, longview, notebook, folder: "Tech Radar" }, { today: "2026-10-24", since: "2026-10-20" });
    expect(r.alerts).toHaveLength(1);
    expect(r.alerts[0]!.path).toBe("Tech Radar/Alerts/2026-10-24 vLLM — 2 security advisories");
    const note = (await notebook.read(r.alerts[0]!.path))!;
    expect(note).toContain("# vLLM: 2 security advisories");
    expect(note).toContain('events: "201, 202"');
    const ledger = (await notebook.read(ledgerPath("Tech Radar")))!;
    expect(ledger).toContain("- 201 · L1");
    expect(ledger).toContain("- 202 · L1");
  });
});
