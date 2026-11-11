import { RINGS, type Ring } from "./floe.ts";
import type { Proposal } from "./validate.ts";
import { radarSvg, retiring } from "./report.ts";

/*
 * The Markdown radar-scout writes to Commonplace, and the parser that reads approvals back.
 * A review note is the inbox: one "Approve" checkbox per proposed change. A technology note
 * is the memory: every review appends what it said and why, and the next review reads it.
 */

export interface ReviewMeta {
  landscape: string;
  landscapeId: string;
  floeUrl: string;
  date: string;
  model: string;
  usage: { input: number; output: number; cacheRead: number };
  /** Where the review's radar page will be published, when it is (RADAR_PAGES_URL). */
  radarUrl?: string;
}

export const reviewTitle = (date: string, landscape: string) => `${date} ${landscape}`;
/** Note names can't hold slashes or a few other characters; keep the rest as people wrote it. */
export const noteName = (s: string) => s.replace(/[\\/:#^|[\]]/g, "-").trim();

const RING_LABEL: Record<Ring, string> = { adopt: "Adopt", trial: "Trial", assess: "Assess", hold: "Hold", retire: "Retire" };
const ring = (r: Ring | null) => (r ? RING_LABEL[r] : "—");

function longDate(iso: string): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

const FLAG_TEXT: Record<Proposal["flags"][number], string> = {
  "evidence-missing": "The judge wanted to change this but cited nothing that checks out, so it stays as it is. If you know better, add the evidence to Longview or write your own Approve line.",
  "invented-citations": "Some event ids the judge cited aren't in what it was shown; they were dropped.",
  "big-move": "This jumps two or more rings in one go. Worth a conversation before approving.",
  "guidance-differs": "The security guidance pack rates this differently, and in Floe its rating wins.",
  unused: "Nothing in the model uses it any more; it is only on the radar.",
};

export function approvalLine(p: Proposal): string {
  if (p.change === "place") return `- [ ] Approve: place **${p.technology}** in **${p.proposed}**`;
  return `- [ ] Approve: move **${p.technology}** from ${p.current} to **${p.proposed}**`;
}

function evidenceList(p: Proposal): string[] {
  return p.citations.map((c) => {
    const title = c.url ? `[${c.title}](${c.url})` : c.title;
    // Events known only from a dossier line carry no kind of their own.
    const kind = c.kind === "history" ? "" : `${c.kind} · `;
    return `- ${c.date} · ${kind}${title} — ${c.why} (Longview event ${c.id})`;
  });
}

function usedBy(p: Proposal): string {
  if (!p.usedBy.length) return "nothing in the model";
  return p.usedBy.map((u) => `${u.path}${u.status === "live" ? "" : ` (${u.status})`}`).join(", ");
}

function callouts(p: Proposal): string[] {
  return p.flags.flatMap((f) => ["", `> [!warning] ${FLAG_TEXT[f]}`]);
}

function changeSection(p: Proposal, folder: string): string[] {
  const heading = p.change === "place" ? `### ${p.technology}: new, ${ring(p.proposed)}` : `### ${p.technology}: ${ring(p.current)} → ${ring(p.proposed)}`;
  return [
    heading,
    "",
    approvalLine(p),
    "",
    `**Call** (${p.confidence} confidence): ${p.headline}`,
    "",
    p.rationale,
    "",
    "**Evidence**",
    "",
    ...evidenceList(p),
    "",
    `**Watch for:** ${p.watch}`,
    "",
    `**Used by:** ${usedBy(p)}. History: [[${folder}/Technologies/${noteName(p.technology)}|${p.technology}]].`,
    ...callouts(p),
    "",
  ];
}

function keepSection(p: Proposal, folder: string): string[] {
  const wanted = p.wanted ? ` The judge's first instinct was ${p.wanted}.` : "";
  return [
    `### ${p.technology}: ${ring(p.proposed)}${p.confidence ? ` (${p.confidence} confidence)` : ""}`,
    "",
    `${p.headline}${wanted}`,
    "",
    p.rationale,
    ...(p.citations.length ? ["", ...evidenceList(p)] : []),
    ...(p.watch ? ["", `**Watch for:** ${p.watch}`] : []),
    "",
    `History: [[${folder}/Technologies/${noteName(p.technology)}|${p.technology}]].`,
    ...callouts(p),
    "",
  ];
}

/** Rough cost of a review at Claude API list prices, for the footer. Bedrock bills through AWS: the same on its global endpoint, 10% more on a regional one. */
export function costUsd(model: string, u: ReviewMeta["usage"]): number {
  const price: Record<string, [number, number, number]> = {
    "claude-opus-5-5": [4, 20, 0.2],
    "claude-sonnet-5-5": [2, 10, 0.2],
    "claude-haiku-5-5": [0.1, 0.5, 0.01],
  };
  const [i, o, c] = price[model.replace(/^anthropic\./, "")] ?? price["claude-opus-5-5"]!;
  return ((u.input - u.cacheRead) * i + u.cacheRead * c + u.output * o) / 1_000_000;
}

/** The retire ring as a to-do list: each technology with what still uses it. */
function retireSection(proposals: Proposal[]): string[] {
  const retire = retiring(proposals);
  if (!retire.length) return [];
  return [
    "## Retire",
    "",
    "In the retire ring after this review, with what still uses each one. Plan the migrations, then take them off the radar.",
    "",
    ...retire.map((p) => {
      const users = p.usedBy.filter((u) => u.status !== "removed");
      const move = p.current === "retire" ? "stays in retire" : `${ring(p.current)} → **Retire**${p.change === "keep" ? "" : " (proposed)"}`;
      const use = users.length ? `still used by ${users.map((u) => `${u.path} (${u.type}, ${u.status})`).join(", ")}` : "nothing uses it any more: take it off the radar";
      return `- **${p.technology}**: ${move}; ${use}.`;
    }),
    "",
  ];
}

export function reviewNote(meta: ReviewMeta, proposals: Proposal[], folder: string, searches: number): string {
  const changes = proposals.filter((p) => p.change === "move" || p.change === "place");
  const keeps = proposals.filter((p) => p.change === "keep");
  const quiet = proposals.filter((p) => p.change === "no-signal");
  const failures = proposals.filter((p) => p.change === "failed");
  const moves = changes.filter((p) => p.change === "move").length;
  const places = changes.length - moves;

  const order = (p: Proposal) => (p.change === "move" ? 0 : 1);
  changes.sort((a, b) => order(a) - order(b) || a.technology.localeCompare(b.technology));

  const table = [
    "| Technology | Now | Proposed | Confidence |",
    "|---|---|---|---|",
    ...[...changes, ...keeps].map(
      (p) => `| ${p.technology} | ${ring(p.current)} | ${p.change === "keep" ? "no change" : `**${ring(p.proposed)}**`} | ${p.confidence ?? ""} |`,
    ),
  ];

  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  return [
    "---",
    "type: radar-review",
    `landscape: "${meta.landscape.replace(/"/g, '\\"')}"`,
    `landscapeId: ${meta.landscapeId}`,
    `floe: ${meta.floeUrl}`,
    `reviewed: ${meta.date}`,
    "status: awaiting approval",
    `model: ${meta.model}`,
    ...(meta.radarUrl ? [`radar_page: ${meta.radarUrl}`] : []),
    "tags: [tech-radar]",
    "---",
    "",
    `# Tech radar review: ${meta.landscape}`,
    "",
    `Reviewed on ${longDate(meta.date)} against Longview. **${plural(moves, "move")} and ${plural(places, "new entry", "new entries")} proposed**, ${plural(keeps.length, "technology", "technologies")} staying where ${keeps.length === 1 ? "it is" : "they are"}, ${quiet.length} with nothing in Longview.`,
    "",
    ...(meta.radarUrl ? [`**Radar page:** [${meta.radarUrl}](${meta.radarUrl}), with each technology's reasons and sources ([how this radar works](${meta.radarUrl.replace(/[^/]*$/, "how-it-works.html")})).`, ""] : []),
    `Tick **Approve** on the changes you agree with (to choose a different ring, edit the ring in bold first). Then run \`bun run scout apply\` on this note. Nothing changes in [Floe](${meta.floeUrl}) until then.`,
    "",
    ...table,
    "",
    "## Radar",
    "",
    radarSvg(proposals),
    "",
    ...retireSection(proposals),
    "## Proposed changes",
    "",
    ...(changes.length ? changes.flatMap((p) => changeSection(p, folder)) : ["Nothing to change this time.", ""]),
    "## Staying where they are",
    "",
    ...(keeps.length ? keeps.flatMap((p) => keepSection(p, folder)) : ["None.", ""]),
    "## Nothing in Longview",
    "",
    ...(quiet.length
      ? [
          "Longview covers the AI industry, so general technologies land here; their rings are left alone.",
          "",
          ...quiet.map((p) => `- **${p.technology}**${p.current ? ` (${p.current})` : ""}: ${p.headline}`),
        ]
      : ["None."]),
    "",
    ...(failures.length ? ["## Couldn't review", "", ...failures.map((p) => `- ${p.technology}: ${p.headline}`), ""] : []),
    "## How this review was made",
    "",
    `radar-scout read the landscape from Floe, collected Longview events that mention each technology, and asked ${meta.model} for a call on each, with up to four follow-up searches (${searches} in all). Every cited event was checked against what the judge was actually shown; a change with no evidence that checks out was turned back into "no change".${meta.usage.input ? ` ${meta.usage.input.toLocaleString("en-GB")} tokens in (${meta.usage.cacheRead.toLocaleString("en-GB")} from cache), ${meta.usage.output.toLocaleString("en-GB")} out, about $${costUsd(meta.model, meta.usage).toFixed(2)}.` : ""}`,
    "",
  ].join("\n");
}

/** The entry a review appends to a technology's note. */
export function historyEntry(p: Proposal, meta: ReviewMeta, reviewPath: string): string {
  const reviewName = reviewPath.split("/").pop()!;
  const what =
    p.change === "move"
      ? `Proposed ${p.current} → **${p.proposed}**`
      : p.change === "place"
        ? `Proposed a new entry in **${p.proposed}**`
        : p.change === "keep"
          ? `Kept in **${p.current ?? "—"}**`
          : "No signal in Longview";
  return [
    `### ${meta.date} · ${meta.landscape}`,
    "",
    `${what}${p.confidence ? ` (${p.confidence} confidence)` : ""}. ${p.headline} Review: [[${reviewPath}|${reviewName}]].`,
    ...(p.watch ? ["", `Watch for: ${p.watch}`] : []),
    ...(p.citations.length ? ["", `Evidence: ${p.citations.map((c) => (c.url ? `[${c.title}](${c.url})` : c.title)).join("; ")}.`] : []),
    "",
  ].join("\n");
}

export function technologyNote(p: Proposal): string {
  return [
    "---",
    "type: technology",
    ...(p.current ? [`ring: ${p.current}`] : []),
    ...(p.quadrant ? [`quadrant: ${p.quadrant}`] : []),
    "tags: [tech-radar]",
    "---",
    "",
    `# ${p.technology}`,
    "",
    "What the tech radar has said about it, review by review. Floe holds the ring; this note holds the reasons.",
    "",
    "## History",
    "",
    "",
  ].join("\n");
}

/** The part of a technology note the next review reads: its history, newest last, capped. */
export function historyFor(note: string, maxChars = 4000): string {
  const at = note.indexOf("## History");
  const history = at === -1 ? "" : note.slice(at + "## History".length).trim();
  return history.length > maxChars ? `…${history.slice(-maxChars)}` : history;
}

export interface Approval {
  technology: string;
  ring: Ring;
  kind: "move" | "place";
  line: string;
  applied: boolean;
}

const APPROVAL = new RegExp(
  String.raw`^\s*[-*] \[([ xX])\] Approve: (move|place) \*\*(.+?)\*\*.*?\*\*(${RINGS.join("|")})\*\*(.*)$`,
);

/** Reads the ticked "Approve" lines from a review note. People may change the bold ring before ticking. */
export function approvals(note: string): Approval[] {
  return note.split("\n").flatMap((line) => {
    const m = line.match(APPROVAL);
    if (!m || m[1] === " ") return [];
    return [{ technology: m[3]!, ring: m[4] as Ring, kind: m[2] as "move" | "place", line, applied: /applied \d{4}-\d{2}-\d{2}/.test(m[5]!) }];
  });
}

export function markApplied(line: string, date: string, decision?: { number: number; url: string }): string {
  const adr = decision ? `, [decision ${decision.number}](${decision.url})` : "";
  return `${line} — applied ${date}${adr}`;
}
