// Draws the README's diagrams as SVG: the system architecture and three sequence diagrams.
//   bun scripts/diagrams.ts [out-dir]   (default docs/images)
import { writeFileSync } from "node:fs";

const OUT = process.argv[2] ?? "docs/images";
const C = {
  ink: "#1f2430", muted: "#5d6675", line: "#aab1bd", faint: "#eef0f3", paper: "#ffffff",
  floe: "#2f6fb0", longview: "#b26b12", commonplace: "#2f855a", scout: "#6b46c1", claude: "#c15f3c",
  site: "#4a5568", person: "#1f2430",
};
const FONT = `'IBM Plex Sans', 'Helvetica Neue', Arial, sans-serif`;
const MONO = `'IBM Plex Mono', Menlo, monospace`;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function svg(w: number, h: number, body: string, title: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="${FONT}">
<title>${esc(title)}</title>
<defs>
  <marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${C.ink}"/></marker>
  <marker id="arrm" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${C.muted}"/></marker>
</defs>
<rect width="${w}" height="${h}" fill="${C.paper}"/>
${body}
</svg>`;
}

/** Multi-line text; lines is an array, first line can be bold. */
function text(x: number, y: number, lines: string[], o: { size?: number; color?: string; anchor?: string; weight?: number; lh?: number; mono?: boolean; boldFirst?: boolean } = {}) {
  const size = o.size ?? 15, lh = o.lh ?? size * 1.35;
  return lines
    .map((l, i) => `<text x="${x}" y="${y + i * lh}" font-size="${size}" fill="${o.color ?? C.ink}" text-anchor="${o.anchor ?? "start"}" font-weight="${o.boldFirst && i === 0 ? 600 : o.weight ?? 400}"${o.mono ? ` font-family="${MONO}"` : ""}>${esc(l)}</text>`)
    .join("\n");
}

// ---------------------------------------------------------------------------------------------
// Architecture

function box(x: number, y: number, w: number, h: number, color: string, title: string, sub: string, lines: string[]) {
  return `<g>
<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="14" fill="${C.paper}" stroke="${color}" stroke-width="2"/>
<rect x="${x}" y="${y}" width="${w}" height="54" rx="14" fill="${color}"/>
<rect x="${x}" y="${y + 40}" width="${w}" height="14" fill="${color}"/>
${text(x + 18, y + 25, [title], { size: 19, color: "#fff", weight: 600 })}
${text(x + 18, y + 45, [sub], { size: 13, color: "#ffffffd9" })}
${text(x + 18, y + 82, lines, { size: 14.5, color: C.ink, lh: 21 })}
</g>`;
}

function arrow(points: [number, number][], label: string | string[], o: { lx: number; ly: number; dashed?: boolean; color?: string; both?: boolean; anchor?: string }) {
  const d = points.map(([x, y], i) => `${i ? "L" : "M"}${x},${y}`).join(" ");
  const lines = Array.isArray(label) ? label : [label];
  return `<path d="${d}" fill="none" stroke="${o.color ?? C.ink}" stroke-width="1.8"${o.dashed ? ` stroke-dasharray="7 5"` : ""} marker-end="url(#arr)"${o.both ? ` marker-start="url(#arr)"` : ""}/>
${text(o.lx, o.ly, lines, { size: 13.5, color: o.color ?? C.ink, anchor: o.anchor ?? "middle", lh: 18 })}`;
}

function architecture(): string {
  const W = 1500, H = 1060;
  const parts: string[] = [];
  parts.push(text(40, 52, ["radar-scout: the whole system"], { size: 26, weight: 600 }));
  parts.push(text(40, 80, ["An agent proposes; people decide. Every service talks over MCP or REST with a bearer token; nothing writes to the architecture model without a person's tick."], { size: 15, color: C.muted }));

  // Public sources
  parts.push(`<rect x="40" y="118" width="300" height="150" rx="14" fill="${C.faint}"/>`);
  parts.push(text(58, 146, ["Public sources", "release notes, blogs and changelogs", "security advisories, CVE feeds", "regulators, trade press, arXiv"], { size: 14.5, lh: 22, boldFirst: true }));

  // Longview
  parts.push(box(420, 112, 420, 210, C.longview, "Longview", "AI-industry intelligence · Postgres + pgvector · MCP", [
    "Ingests every 2 hours; extracts dated events", "(releases, deprecations, incidents, regulation)", "with a significance score from 0 to 1,", "entity dossiers and trends.", "Daily brief, Friday deep dive and research digest.",
  ]));
  // Claude
  parts.push(box(1040, 112, 420, 168, C.claude, "Claude, the judge", "claude-opus-5-5 · adaptive thinking", [
    "One conversation per technology; up to four", "Longview searches, then a strict assessment.", "Or Claude in Amazon Bedrock for landscapes", "that must stay in your own cloud account.",
  ]));
  // The AI gateway between radar-scout and Claude
  parts.push(`<rect x="1010" y="322" width="330" height="54" rx="12" fill="#fff" stroke="${C.claude}" stroke-width="2"/>`);
  parts.push(text(1026, 344, ["AI gateway · LiteLLM on Railway"], { size: 14.5, weight: 600, color: C.claude }));
  parts.push(text(1026, 364, ["Anthropic pass-through: one key + budget per app"], { size: 12.5, color: C.muted }));
  // Floe
  parts.push(box(40, 400, 360, 230, C.floe, "Floe", "C4 architecture model · REST + MCP", [
    "Systems and their status", "(live, planned, deprecated).", "Which technologies each one uses.", "The landscape's radar: one ring each.", "Security guidance ratings.", "Decision records.",
  ]));
  // radar-scout
  parts.push(`<rect x="510" y="392" width="480" height="300" rx="18" fill="#f5f1fc" stroke="${C.scout}" stroke-width="2.5"/>`);
  parts.push(text(534, 428, ["radar-scout"], { size: 22, weight: 600, color: C.scout }));
  parts.push(text(534, 451, ["bun + TypeScript · Railway cron jobs · Amsterdam"], { size: 13, color: C.muted }));
  const chip = (x: number, y: number, w: number, t: string, s: string[]) =>
    `<rect x="${x}" y="${y}" width="${w}" height="${44 + s.length * 19}" rx="10" fill="#fff" stroke="${C.scout}" stroke-opacity="0.45"/>` +
    text(x + 14, y + 24, [t], { size: 15, weight: 600, mono: true }) + text(x + 14, y + 46, s, { size: 13.5, color: C.muted, lh: 19 });
  parts.push(chip(534, 468, 205, "review", ["Fridays 07:00 UTC", "gather → judge → check", "→ write up → publish"]));
  parts.push(chip(757, 468, 210, "watch", ["Fridays 07:30 UTC", "last 8 days of serious news", "triaged in code"]));
  parts.push(chip(534, 590, 205, "apply", ["run by a person,", "never by a cron"]));
  parts.push(`<rect x="757" y="590" width="210" height="82" rx="10" fill="${C.scout}"/>`);
  parts.push(text(771, 614, ["The checks (code)"], { size: 15, weight: 600, color: "#fff" }));
  parts.push(text(771, 636, ["citations must be events it saw;", "a ring change needs ≥ 1"], { size: 13.5, color: "#ffffffe0", lh: 19 }));

  // Commonplace
  parts.push(box(1100, 400, 360, 230, C.commonplace, "DO Notes", "Markdown knowledge base (was Commonplace) · MCP", [
    "Review notes, one Approve box", "per proposed change.", "A history note per technology.", "Alert notes and the alert ledger.", "Read back by the next review,", "so the radar remembers why.",
  ]));

  // Pages
  parts.push(`<rect x="510" y="800" width="480" height="200" rx="14" fill="${C.paper}" stroke="${C.site}" stroke-width="2"/>`);
  parts.push(text(530, 832, ["The radar site"], { size: 19, weight: 600, color: C.site }));
  parts.push(text(530, 860, [
    "GitHub contents API → the repo's pages branch:", "one HTML page per review, radars.json, index.html", "and \"How this radar works\".", "A Railway static site serves it (not indexed).", "Animated radar + tabs · Why panels with every source · search.",
  ], { size: 14.5, lh: 21 }));

  // Person
  const px = 1250, py = 830;
  parts.push(`<circle cx="${px}" cy="${py}" r="20" fill="none" stroke="${C.person}" stroke-width="2.2"/><path d="M${px - 36},${py + 70} q36,-62 72,0" fill="none" stroke="${C.person}" stroke-width="2.2"/>`);
  parts.push(text(px, py + 98, ["Architect / review board"], { size: 15, weight: 600, anchor: "middle" }));
  parts.push(text(px, py + 118, ["reads the evidence, ticks Approve"], { size: 13.5, color: C.muted, anchor: "middle" }));
  parts.push(`<circle cx="240" cy="${py}" r="20" fill="none" stroke="${C.person}" stroke-width="2.2"/><path d="M204,${py + 70} q36,-62 72,0" fill="none" stroke="${C.person}" stroke-width="2.2"/>`);
  parts.push(text(240, py + 98, ["Anyone"], { size: 15, weight: 600, anchor: "middle" }));
  parts.push(text(240, py + 118, ["browses the radar and its sources"], { size: 13.5, color: C.muted, anchor: "middle" }));

  // Arrows
  parts.push(arrow([[340, 193], [416, 193]], "feeds", { lx: 378, ly: 184 }));
  parts.push(arrow([[630, 326], [630, 388]], ["profiles, events,", "searches (MCP)"], { lx: 572, ly: 352, anchor: "middle" }));
  parts.push(arrow([[940, 388], [940, 349], [1006, 349]], [], { lx: 0, ly: 0, both: true }));
  parts.push(text(858, 342, ["briefing ⇄", "assessment"], { size: 13.5, anchor: "middle", lh: 17 }));
  parts.push(arrow([[1260, 318], [1260, 284]], [], { lx: 0, ly: 0, both: true }));
  parts.push(arrow([[404, 500], [506, 500]], [], { lx: 0, ly: 0 , color: C.ink}));
  parts.push(text(455, 488, ["landscape"], { size: 13.5, anchor: "middle" }));
  parts.push(arrow([[994, 560], [1096, 560]], [], { lx: 0, ly: 0 }));
  parts.push(text(1045, 548, ["notes"], { size: 13.5, anchor: "middle" }));
  parts.push(arrow([[1096, 600], [994, 600]], [], { lx: 0, ly: 0, color: C.muted }));
  parts.push(text(1045, 620, ["history"], { size: 13.5, anchor: "middle", color: C.muted }));
  parts.push(arrow([[800, 696], [800, 796]], ["radar page (Bearer token,", "never in a URL)"], { lx: 812, ly: 776, anchor: "start" }));
  parts.push(arrow([[1250, 810], [1250, 634]], ["tick Approve"], { lx: 1262, ly: 726, anchor: "start" }));
  parts.push(arrow([[1218, 812], [1218, 748], [640, 748], [640, 676]], [], { lx: 0, ly: 0, dashed: true }));
  parts.push(text(1010, 740, ["runs apply"], { size: 13.5, anchor: "start" }));
  parts.push(arrow([[530, 660], [460, 660], [460, 600], [404, 600]], [], { lx: 0, ly: 0, dashed: true, color: C.floe }));
  parts.push(text(395, 660, ["approved rings +", "decision records"], { size: 13.5, anchor: "end", color: C.floe, lh: 18 }));
  parts.push(arrow([[284, 870], [506, 870]], [], { lx: 0, ly: 0, color: C.muted }));
  parts.push(text(395, 858, ["reads"], { size: 13.5, anchor: "middle", color: C.muted }));

  parts.push(text(40, H - 44, ["Solid arrows run on the Friday schedule. Dashed arrows happen only after a person approves."], { size: 13.5, color: C.muted }));
  parts.push(text(40, H - 22, ["While developing it, I run reviews by hand in a Claude Code session on a Claude subscription instead: same briefings, same checks, a judgements file in place of the API."], { size: 13.5, color: C.muted }));
  return svg(W, H, parts.join("\n"), "radar-scout architecture");
}

// ---------------------------------------------------------------------------------------------
// Sequence diagrams

type Step =
  | { m: [string, string]; t: string; reply?: boolean; color?: string }
  | { self: string; t: string; color?: string }
  | { note: string[]; over: [string, string]; color?: string }
  | { loop: string; steps: Step[] };

interface Seq { title: string; sub: string; actors: [id: string, name: string, sub: string, color: string][]; steps: Step[]; foot?: string }

function sequence(s: Seq): string {
  const gap = 230, left = 150, top = 120, headH = 62;
  const W = left + gap * (s.actors.length - 1) + 150;
  const xs = new Map(s.actors.map(([id], i) => [id, left + i * gap]));
  const body: string[] = [];
  let y = top + headH + 40;
  const rows: string[] = [];

  const run = (steps: Step[], depth: number) => {
    for (const st of steps) {
      if ("loop" in st) {
        const y0 = y; y += 46;
        const mark = rows.length;
        run(st.steps, depth + 1);
        y += 8;
        const x0 = left - 110 + depth * 12, x1 = left + gap * (s.actors.length - 1) + 110 - depth * 12;
        rows.splice(mark, 0, `<rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y - y0}" rx="10" fill="${C.scout}" fill-opacity="0.04" stroke="${C.scout}" stroke-opacity="0.5" stroke-dasharray="5 4"/>` +
          `<rect x="${x0}" y="${y0}" width="${st.loop.length * 7.6 + 26}" height="24" rx="6" fill="${C.scout}"/>` + text(x0 + 12, y0 + 17, [st.loop], { size: 13, color: "#fff", weight: 600 }));
        y += 16;
      } else if ("note" in st) {
        const a = xs.get(st.over[0])!, b = xs.get(st.over[1])!;
        const x0 = Math.min(a, b) - 95, x1 = Math.max(a, b) + 95, h = st.note.length * 19 + 16;
        rows.push(`<rect x="${x0}" y="${y}" width="${x1 - x0}" height="${h}" rx="8" fill="${st.color ?? "#fff7e0"}" stroke="#e2c46b"/>` + text((x0 + x1) / 2, y + 22, st.note, { size: 13.5, anchor: "middle", lh: 19 }));
        y += h + 22;
      } else if ("self" in st) {
        const x = xs.get(st.self)!;
        const lines = st.t.split("\n");
        rows.push(`<path d="M${x},${y} h38 v26 h-34" fill="none" stroke="${st.color ?? C.ink}" stroke-width="1.6" marker-end="url(#arr)"/>` + text(x + 48, y + 6, lines, { size: 13.5, lh: 18, color: st.color ?? C.ink }));
        y += Math.max(40, lines.length * 18 + 18);
      } else {
        const [f, t] = st.m;
        const x0 = xs.get(f)!, x1 = xs.get(t)!;
        const lines = st.t.split("\n");
        const ly = y + (lines.length - 1) * 18;
        rows.push(text((x0 + x1) / 2, y, lines, { size: 13.5, anchor: "middle", lh: 18, color: st.reply ? C.muted : st.color ?? C.ink }));
        rows.push(`<line x1="${x0 + (x1 > x0 ? 6 : -6)}" y1="${ly + 9}" x2="${x1 + (x1 > x0 ? -6 : 6)}" y2="${ly + 9}" stroke="${st.reply ? C.muted : st.color ?? C.ink}" stroke-width="1.7"${st.reply ? ` stroke-dasharray="6 4"` : ""} marker-end="url(#${st.reply ? "arrm" : "arr"})"/>`);
        y = ly + 42;
      }
    }
  };
  run(s.steps, 0);
  const H = y + 40 + (s.foot ? 30 : 0);

  body.push(text(40, 50, [s.title], { size: 24, weight: 600 }));
  body.push(text(40, 78, [s.sub], { size: 15, color: C.muted }));
  for (const [id, name, sub, color] of s.actors) {
    const x = xs.get(id)!;
    body.push(`<line x1="${x}" y1="${top + headH}" x2="${x}" y2="${y + 6}" stroke="${C.line}" stroke-width="1.5" stroke-dasharray="3 5"/>`);
    body.push(`<rect x="${x - 98}" y="${top}" width="196" height="${headH}" rx="12" fill="${color}"/>`);
    body.push(text(x, top + 27, [name], { size: 16, color: "#fff", weight: 600, anchor: "middle" }));
    body.push(text(x, top + 47, [sub], { size: 12.5, color: "#ffffffd9", anchor: "middle" }));
  }
  body.push(...rows);
  if (s.foot) body.push(text(40, H - 26, [s.foot], { size: 13.5, color: C.muted }));
  return svg(W, H, body.join("\n"), s.title);
}

const review: Seq = {
  title: "A weekly review",
  sub: "Friday 07:00 UTC. The model proposes; code checks; nothing in Floe changes.",
  actors: [
    ["cron", "radar-scout review", "Railway cron", C.scout],
    ["floe", "Floe", "architecture model", C.floe],
    ["lv", "Longview", "evidence", C.longview],
    ["claude", "Claude", "the judge, via the AI gateway", C.claude],
    ["check", "The checks", "plain code", "#4b3a8c"],
    ["cp", "DO Notes", "notes", C.commonplace],
    ["site", "Radar site", "pages branch → static site", C.site],
  ],
  steps: [
    { m: ["cron", "floe"], t: "read the landscape" },
    { m: ["floe", "cron"], t: "systems + status, technologies,\nrings, security ratings", reply: true },
    { m: ["cron", "cp"], t: "read each technology's history" },
    { loop: "for each technology", steps: [
      { m: ["cron", "lv"], t: "profile + up to 30 events from the last\n12 months that name it as a whole word" },
      { m: ["lv", "cron"], t: "events go into its EvidenceLog", reply: true },
      { m: ["cron", "claude"], t: "briefing: ring, how it's used,\nevidence, history" },
      { m: ["claude", "cron"], t: "search_longview / entity_dossier\n(at most 4)", reply: true },
      { m: ["cron", "lv"], t: "run the search; log the results" },
      { m: ["claude", "cron"], t: "submit_assessment: ring, confidence,\nheadline, reasons, cited events, watch", reply: true },
      { m: ["cron", "check"], t: "the proposal + its EvidenceLog" },
      { note: ["Drop any citation the judge wasn't shown.", "A ring change with no verified citation becomes \"no change\".", "Flag moves of 2+ rings and disagreements with security."], over: ["claude", "cp"] },
      { m: ["check", "cron"], t: "the checked proposal", reply: true },
    ] },
    { m: ["cron", "cp"], t: "review note: one Approve box per\nchange + history notes", color: C.commonplace },
    { m: ["cron", "site"], t: "radar page, radars.json, index\n(GitHub API, Bearer header)", color: C.site },
  ],
  foot: "Every arrow to Longview passes through the technology's EvidenceLog, so the checks know exactly what the judge saw.",
};

const approve: Seq = {
  title: "Approving a change",
  sub: "Only a person starts this. apply reads the ticks; it never decides anything itself.",
  actors: [
    ["p", "Architect", "a person", C.person],
    ["site", "Radar site", "the evidence", C.site],
    ["cp", "DO Notes", "review note", C.commonplace],
    ["apply", "radar-scout apply", "run by hand", C.scout],
    ["floe", "Floe", "architecture model", C.floe],
  ],
  steps: [
    { m: ["p", "site"], t: "open Why: reasons, confidence,\nevery source with its link" },
    { m: ["p", "cp"], t: "change the ring if needed;\ntick Approve" },
    { m: ["p", "apply"], t: "apply <review note>" },
    { m: ["apply", "cp"], t: "read the ticked, unapplied lines" },
    { loop: "for each ticked change", steps: [
      { m: ["apply", "floe"], t: "set the ring on the landscape's radar" },
      { m: ["apply", "floe"], t: "decision record, linked to every\nsystem that uses the technology" },
      { m: ["floe", "apply"], t: "decision number", reply: true },
      { m: ["apply", "cp"], t: "mark the line applied; add it\nto the technology's history" },
    ] },
    { m: ["apply", "cp"], t: "review status: applied / partly applied" },
  ],
  foot: "Safe to run again: lines already applied are skipped. Unticked boxes change nothing.",
};

const watch: Seq = {
  title: "The weekly watch",
  sub: "Friday 07:30 UTC. Serious news about something in use becomes an alert note for a person.",
  actors: [
    ["cron", "radar-scout watch", "Railway cron", C.scout],
    ["floe", "Floe", "architecture model", C.floe],
    ["lv", "Longview", "evidence", C.longview],
    ["claude", "Claude", "optional advisor, via the gateway", C.claude],
    ["cp", "DO Notes", "alerts + ledger", C.commonplace],
  ],
  steps: [
    { m: ["cron", "floe"], t: "which technologies are in use, and where" },
    { m: ["cron", "cp"], t: "read the ledger of events already raised" },
    { loop: "for each technology in use", steps: [
      { m: ["cron", "lv"], t: "dossier + two searches over the last 8 days" },
      { m: ["lv", "cron"], t: "events", reply: true },
      { self: "cron", t: "triage in code: the warning is in a sentence that names\nit, significance ≥ 0.5, and it's not in the ledger" },
    ] },
    { loop: "for each new alert", steps: [
      { m: ["cron", "claude"], t: "the events + affected systems:\nsuggest an action" },
      { m: ["claude", "cron"], t: "suggested action (checked; standard\nwording if it doesn't hold up)", reply: true },
      { m: ["cron", "cp"], t: "alert note: what happened, affected systems,\nApprove boxes; append to the ledger" },
    ] },
  ],
  foot: "The model only words the advice. Which news counts is decided by code, the same way every time.",
};

writeFileSync(`${OUT}/architecture.svg`, architecture());
writeFileSync(`${OUT}/sequence-review.svg`, sequence(review));
writeFileSync(`${OUT}/sequence-approve.svg`, sequence(approve));
writeFileSync(`${OUT}/sequence-watch.svg`, sequence(watch));
console.log("written");
