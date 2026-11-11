import { RINGS, type Ring } from "./floe.ts";
import { QUADRANTS } from "./judge.ts";
import type { ReviewMeta } from "./notes.ts";
import type { Proposal } from "./validate.ts";

/*
 * A one-file HTML radar of a review: each blip sits in its proposed ring, and a moved blip
 * trails a line back to where it was. Deterministic layout (hashing the name), no scripts.
 */

const SIZE = 680;
const C = SIZE / 2;
/** Outer radius of each ring, adopt in the middle. */
const RADII = [78, 140, 196, 250, 300];
/** Degrees per section; section 0 starts at twelve o'clock and they run clockwise. */
const SPAN = 360 / QUADRANTS.length;
/** Room either side of the circle for the section names. */
const PAD = 100;
const VIEWBOX = `${-PAD} 0 ${SIZE + 2 * PAD} ${SIZE}`;

/** The lines between sections. */
function spokes(): { x1: number; y1: number; x2: number; y2: number }[] {
  return QUADRANTS.map((_, i) => {
    const rad = ((-90 + i * SPAN) * Math.PI) / 180;
    return { x1: C, y1: C, x2: C + RADII[4]! * Math.cos(rad), y2: C + RADII[4]! * Math.sin(rad) };
  });
}

/** Where each section's name goes: just outside the circle, halfway round its arc. */
function sectionLabels(): { x: number; y: number; anchor: string }[] {
  return QUADRANTS.map((_, i) => {
    const rad = ((-90 + (i + 0.5) * SPAN) * Math.PI) / 180;
    const cos = Math.cos(rad), sin = Math.sin(rad);
    const r = RADII[4]! + 14;
    return { x: C + r * cos, y: C + r * sin + (sin > 0.3 ? 12 : sin < -0.3 ? -2 : 4), anchor: cos > 0.2 ? "start" : cos < -0.2 ? "end" : "middle" };
  });
}

/** Escapes text for HTML; a missing value (a source with no date, say) becomes empty, never a crash. */
const esc = (s: string | null | undefined) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function hash(s: string, salt: number): number {
  let h = 2166136261 ^ salt;
  for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return ((h >>> 0) % 10000) / 10000;
}

function point(name: string, quadrant: number, ring: Ring, salt = 0): { x: number; y: number } {
  const r = RINGS.indexOf(ring);
  const inner = r === 0 ? 18 : RADII[r - 1]!;
  const outer = RADII[r]!;
  const radius = inner + (outer - inner) * (0.22 + 0.56 * hash(name, 2 + 2 * salt));
  const deg = -90 + quadrant * SPAN + SPAN * 0.1 + SPAN * 0.8 * hash(name, 1 + 2 * salt);
  const rad = (deg * Math.PI) / 180;
  return { x: C + radius * Math.cos(rad), y: C + radius * Math.sin(rad) };
}

type Kind = "in" | "out" | "new" | "same";

function kindOf(p: Proposal): Kind {
  if (p.change === "place") return "new";
  if (p.change !== "move" || !p.current || !p.proposed) return "same";
  return RINGS.indexOf(p.proposed) < RINGS.indexOf(p.current) ? "in" : "out";
}

const KIND_LABEL: Record<Kind, string> = { in: "Moving in", out: "Moving out", new: "New entry", same: "No change" };

/** The technologies on the radar, in list order, and each one's blip number. */
function layout(proposals: Proposal[]) {
  const plotted = proposals.filter((p) => p.proposed && p.quadrant && p.change !== "failed");
  const ordered = QUADRANTS.flatMap((q) => plotted.filter((p) => p.quadrant === q).sort((a, b) => RINGS.indexOf(a.proposed!) - RINGS.indexOf(b.proposed!) || a.technology.localeCompare(b.technology)));
  // Each blip tries hashed spots in its ring and keeps the first well clear of those already
  // placed, or failing that the one furthest from its nearest neighbour.
  const at = new Map<string, { x: number; y: number }>();
  for (const p of ordered) {
    const q = QUADRANTS.indexOf(p.quadrant!);
    let best = { spot: point(p.technology, q, p.proposed!), gap: -1 };
    for (let salt = 0; salt < 40 && best.gap < 30; salt++) {
      const spot = point(p.technology, q, p.proposed!, salt);
      const gap = Math.min(Infinity, ...[...at.values()].map((o) => Math.hypot(o.x - spot.x, o.y - spot.y)));
      if (gap > best.gap) best = { spot, gap };
    }
    at.set(p.technology, best.spot);
  }
  return { ordered, at, number: new Map(ordered.map((p, i) => [p.technology, i + 1])) };
}

/**
 * What the review puts in the retire ring (moving there or staying), with the objects that still
 * use each one: the work of moving off it. Ordered by how much still uses it.
 */
export function retiring(proposals: Proposal[]) {
  return proposals
    .filter((p) => p.proposed === "retire" && p.change !== "failed" && p.change !== "no-signal")
    .sort((a, b) => b.usedBy.length - a.usedBy.length || a.technology.localeCompare(b.technology));
}

const stillUsed = (p: Proposal) => p.usedBy.filter((u) => u.status !== "removed");

/** What each check's flag means, for people reading the page. */
export const FLAG_TEXT: Record<Proposal["flags"][number], string> = {
  "evidence-missing": "Wanted a change, but its evidence didn't check out, so the ring stays",
  "invented-citations": "Cited something it wasn't shown; that citation was dropped",
  "big-move": "Moves two or more rings: worth discussing",
  "guidance-differs": "The security guidance pack rates it differently, and the pack wins in Floe",
  unused: "Nothing in the landscape uses it any more",
};

/** The reasoning and sources behind one call, folded away under "Why". */
function why(p: Proposal): string {
  const n = p.citations.length;
  const sources = n
    ? `<ul class="sources">${p.citations
        .map((c) => `<li>${c.url ? `<a href="${esc(c.url)}" rel="noopener">${esc(c.title)}</a>` : esc(c.title)} <span class="meta">${esc(c.date)} · ${esc(c.kind)}${c.significance !== null ? ` · significance ${c.significance.toFixed(2)}` : ""}</span><br>${esc(c.why)}</li>`)
        .join("")}</ul>`
    : `<p class="meta">${p.change === "keep" ? "No sources cited: keeping a ring needs none." : "No sources cited."}</p>`;
  const first = p.wanted ? `<p>The judge's first instinct was <b>${esc(p.wanted)}</b>; the checks kept it in ${esc(p.proposed ?? "")}.</p>` : "";
  const flags = p.flags.length ? `<p>${p.flags.map((f) => `<span class="flag" title="${esc(f)}">${esc(FLAG_TEXT[f])}</span>`).join("")}</p>` : "";
  return `<details><summary>Why · ${n} source${n === 1 ? "" : "s"}${p.confidence ? ` · ${esc(p.confidence)} confidence` : ""}</summary>${p.rationale ? `<p>${esc(p.rationale)}</p>` : ""}${first}${sources}${p.watch ? `<p><b>Watch for:</b> ${esc(p.watch)}</p>` : ""}${flags}</details>`;
}

/** Mid-tone colours that read on a light or a dark note, since an image can't use the note's theme. */
const NOTE_COLOURS: Record<Kind, string> = { in: "#3f9a64", out: "#d0703f", new: "#4a7fd0", same: "#8a8880" };

/*
 * The radar for a Commonplace note, as a Markdown image with a data: URL. The editor shows raw
 * HTML as text but draws images, and an MCP token can't upload a file, so the SVG travels inside
 * the link. Neutral parts use currentColor, which the SVG's own style sets for light and dark.
 */
export function radarSvg(proposals: Proposal[]): string {
  const { ordered, at: spots, number } = layout(proposals);
  const f = (n: number) => n.toFixed(1);
  const lines = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${VIEWBOX}" width="${SIZE + 2 * PAD}" height="${SIZE}" role="img" aria-label="Technology radar with ${ordered.length} technologies" font-family="system-ui, sans-serif">`, "<style>svg{color:#2a2a27}@media (prefers-color-scheme:dark){svg{color:#e6e5e0}}</style>"];
  [...RADII].reverse().forEach((r, i) => lines.push(`<circle cx="${C}" cy="${C}" r="${r}" fill="currentColor" fill-opacity="${(0.03 + 0.015 * (RINGS.length - 1 - i)).toFixed(3)}" stroke="currentColor" stroke-opacity="0.25"/>`));
  for (const l of spokes()) lines.push(`<line x1="${f(l.x1)}" y1="${f(l.y1)}" x2="${f(l.x2)}" y2="${f(l.y2)}" stroke="currentColor" stroke-opacity="0.3"/>`);
  RINGS.forEach((ring, i) => {
    const r = (i === 0 ? 0 : RADII[i - 1]!) + (RADII[i]! - (i === 0 ? 0 : RADII[i - 1]!)) / 2;
    lines.push(`<text x="${C}" y="${C - r + 4}" text-anchor="middle" font-size="10" font-weight="600" letter-spacing="1.2" fill="currentColor" fill-opacity="0.6">${ring.toUpperCase()}</text>`);
  });
  const labels = sectionLabels();
  QUADRANTS.forEach((q, i) => lines.push(`<text x="${f(labels[i]!.x)}" y="${f(labels[i]!.y)}" text-anchor="${labels[i]!.anchor}" font-size="13" font-weight="600" fill="currentColor">${esc(q.replace(/^./, (c) => c.toUpperCase()))}</text>`));
  for (const p of ordered) {
    const q = QUADRANTS.indexOf(p.quadrant!);
    const at = spots.get(p.technology)!;
    const kind = kindOf(p);
    if (kind === "in" || kind === "out") {
      const from = point(p.technology, q, p.current!);
      lines.push(`<line x1="${f(from.x)}" y1="${f(from.y)}" x2="${f(at.x)}" y2="${f(at.y)}" stroke="${NOTE_COLOURS[kind]}" stroke-width="2" stroke-dasharray="4 3"/><circle cx="${f(from.x)}" cy="${f(from.y)}" r="4" fill="none" stroke="currentColor" stroke-opacity="0.5" stroke-width="1.5"/>`);
    }
    lines.push(
      `<g><title>${esc(`${p.technology}: ${p.current ?? "new"} → ${p.proposed}`)}</title><circle cx="${f(at.x)}" cy="${f(at.y)}" r="11" fill="${NOTE_COLOURS[kind]}"/><text x="${f(at.x)}" y="${f(at.y + 4)}" text-anchor="middle" font-size="10" font-weight="700" fill="#ffffff">${number.get(p.technology)}</text></g>`,
    );
  }
  lines.push("</svg>");
  const key = ordered.map((p) => `${number.get(p.technology)}. ${p.technology}`).join(" · ");
  const src = `data:image/svg+xml;base64,${Buffer.from(lines.join("")).toString("base64")}`;
  return `![Tech radar](${src})\n\n🟢 moving in · 🟠 moving out · 🔵 new · ⚪ no change · ○ where it was\n\n${key}`;
}

/** Anchor for a technology on a radar page, so other versions can link straight to it. */
export const techAnchor = (name: string) => `t-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;

/** One published radar, as the pages site's index (radars.json) keeps it for the history search. */
export interface RadarIndexEntry {
  file: string;
  date: string;
  landscape: string;
  changes: number;
  entries: { technology: string; quadrant: string; ring: Ring; from: Ring | null; kind: Kind }[];
}

export function indexEntry(meta: ReviewMeta, proposals: Proposal[], file: string): RadarIndexEntry {
  return {
    file,
    date: meta.date,
    landscape: meta.landscape,
    changes: proposals.filter((p) => p.change === "move" || p.change === "place").length,
    entries: layout(proposals).ordered.map((p) => ({ technology: p.technology, quadrant: p.quadrant!, ring: p.proposed!, from: p.current, kind: kindOf(p) })),
  };
}

/** The pages' shared stylesheet: tokens for light and dark, then components. */
export const CSS = `:root{--sans:"IBM Plex Sans",system-ui,-apple-system,"Segoe UI",sans-serif;--mono:"IBM Plex Mono",ui-monospace,Menlo,monospace;--bg:#fbfaf7;--fg:#1d1d1b;--muted:#6b6a65;--line:#d9d6ce;--ring0:#eef3ec;--ring1:#f2f4ee;--ring2:#f6f5f0;--ring3:#f8f4ee;--ring4:#f9f0ec;--in:#2f7d4f;--out:#b4552d;--new:#2f5fa8;--same:#8a8880;--card:#ffffff;--q0:#2f5fa8;--q1:#7a4fb0;--q2:#1f8a86;--q3:#b07a1c;--q4:#b4476a;--r0:#2f7d4f;--r1:#4f9a7c;--r2:#c9a23a;--r3:#c97a3a;--r4:#b4473a}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#161615;--fg:#ecebe6;--muted:#a3a29b;--line:#3a3935;--ring0:#1d2620;--ring1:#1f231d;--ring2:#21211d;--ring3:#24211c;--ring4:#271e1b;--in:#5fbf86;--out:#e08a62;--new:#7aa6e8;--same:#8e8c85;--card:#1e1e1c;--q0:#7aa6e8;--q1:#b493e0;--q2:#5cc7c0;--q3:#e0b45c;--q4:#e886a5;--r0:#5fbf86;--r1:#6fbfa0;--r2:#e3c565;--r3:#e8a06a;--r4:#e07a6a;color-scheme:dark}}
:root[data-theme="dark"]{--bg:#161615;--fg:#ecebe6;--muted:#a3a29b;--line:#3a3935;--ring0:#1d2620;--ring1:#1f231d;--ring2:#21211d;--ring3:#24211c;--ring4:#271e1b;--in:#5fbf86;--out:#e08a62;--new:#7aa6e8;--same:#8e8c85;--card:#1e1e1c;--q0:#7aa6e8;--q1:#b493e0;--q2:#5cc7c0;--q3:#e0b45c;--q4:#e886a5;--r0:#5fbf86;--r1:#6fbfa0;--r2:#e3c565;--r3:#e8a06a;--r4:#e07a6a;color-scheme:dark}
*{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 var(--sans)}
main{max-width:1600px;margin:0 auto;padding-block:18px 18px;padding-left:max(16px,env(safe-area-inset-left,0px));padding-right:max(16px,env(safe-area-inset-right,0px))}
.layout>div{min-width:0}
h1{font-size:22px;margin:0 0 2px;letter-spacing:-.01em;text-wrap:balance}
.sub{color:var(--muted);margin:0 0 24px}
.pagehead{display:flex;flex-wrap:wrap;gap:10px 24px;align-items:center;justify-content:space-between;margin:0 0 14px;position:relative}
.pagehead .sub{margin:0;font-size:14px}
.pagehead .history{margin:0;padding:6px 10px;flex:0 1 560px}
.pagehead .history label{flex-direction:row;align-items:center;gap:8px}
.pagehead .results{position:absolute;right:0;top:100%;z-index:10;width:min(640px,100%);max-height:50vh;overflow:auto;margin:6px 0 0;padding:8px;background:var(--bg);border:1px solid var(--line);border-radius:10px;box-shadow:0 10px 30px color-mix(in srgb,var(--fg) 16%,transparent)}
.layout{display:grid;grid-template-columns:minmax(0,620px) minmax(0,1fr);gap:32px;align-items:start}
@media (max-width:900px){.layout{grid-template-columns:1fr}}
/* One screen: the radar on the left, a tabbed panel on the right (Changes, then one tab per section). */
.top{display:grid;grid-template-columns:minmax(0,1fr) minmax(420px,40%);gap:24px;align-items:stretch}
@media (max-width:1000px){.top{grid-template-columns:1fr}}
.chart{display:flex;flex-direction:column;min-height:0}
.chart .radar{flex:1;min-height:0}
.chart .legend{margin-top:8px}
.panel{display:flex;flex-direction:column;min-height:0;background:var(--card);border:1px solid var(--line);border-radius:12px;overflow:hidden}
.tabs{display:flex;flex-wrap:wrap;gap:2px;padding:8px 8px 0;border-bottom:1px solid var(--line);flex:none}
.tab{font:600 13px var(--sans);color:var(--muted);background:none;border:0;border-bottom:3px solid transparent;border-radius:6px 6px 0 0;padding:7px 10px 6px;cursor:pointer;display:inline-flex;align-items:center;gap:6px;text-transform:capitalize;transition:color .2s,background .2s,border-color .25s}
.tab:hover{color:var(--fg);background:color-mix(in srgb,var(--qc,var(--new)) 8%,transparent)}
.tab[aria-selected="true"]{color:var(--qc,var(--fg));border-bottom-color:var(--qc,var(--fg));background:color-mix(in srgb,var(--qc,var(--new)) 10%,transparent)}
.tab:focus-visible{outline:2px solid var(--new);outline-offset:-2px}
.panes{flex:1;min-height:0;position:relative}
.pane{height:100%;overflow-y:auto;padding:14px 18px 20px;scrollbar-width:thin}
.panes section{background:none;border:0;border-radius:0;margin:0}
.count{font:600 11px var(--mono);color:var(--muted);background:var(--bg);border:1px solid var(--line);border-radius:999px;padding:0 7px}
.paneinfo{display:flex;align-items:center;gap:12px;margin:0 0 12px;color:var(--muted);font-size:13px}
.strip{display:flex;gap:2px;height:8px;flex:1;border-radius:4px;overflow:hidden;background:var(--line)}
.seg{display:block;min-width:6px}
.seg-0{background:var(--r0)}.seg-1{background:var(--r1)}.seg-2{background:var(--r2)}.seg-3{background:var(--r3)}.seg-4{background:var(--r4)}
.pane ol.items{margin:0;padding-left:28px}
.pane ol.items li{margin:0 0 14px}
.pane .line{display:flex;flex-wrap:wrap;align-items:center;gap:2px 8px}
.pane .line .move{margin:0}
.pane .empty{color:var(--muted);font-size:14px}
.stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin:0 0 16px}
.stats div{background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:8px 10px}
.stats b{display:block;font:700 24px/1.1 var(--sans);font-variant-numeric:tabular-nums}
.stats span{color:var(--muted);font-size:10.5px;text-transform:uppercase;letter-spacing:.05em;font-weight:600}
.pane h2{font-size:14px;margin:0 0 6px}
.todo{list-style:none;padding:0;margin:0 0 14px;display:grid;gap:2px}
.todo li{margin:0}
.todo a{display:flex;align-items:center;gap:8px;padding:5px 8px;border-radius:6px;color:var(--fg);text-decoration:none;font-size:14px}
.todo a:hover,.todo a:focus-visible{background:color-mix(in srgb,var(--new) 12%,transparent);outline:none}
.todo .sec{font:500 11px var(--mono);color:var(--muted);text-transform:capitalize}
.todo .move{margin-left:auto;white-space:nowrap}
.ringkey{display:flex;flex-wrap:wrap;gap:4px 12px;font:600 11px var(--mono);color:var(--muted);text-transform:uppercase;letter-spacing:.06em;margin:0 0 10px}
.ringkey span{display:inline-flex;align-items:center;gap:5px}
.ringkey i{width:10px;height:10px;border-radius:3px;display:inline-block}
.pane .hint{color:var(--muted);font-size:13px;margin:0 0 14px}
.pane .retire{margin:6px 0 16px;padding:10px 0 0 14px;border-left:4px solid var(--out)}
.pane .retire ul{grid-template-columns:1fr}
.tab[data-tab="0"],.pane[data-q="0"],.quad-label[data-q="0"]{--qc:var(--q0)}.tab[data-tab="1"],.pane[data-q="1"],.quad-label[data-q="1"]{--qc:var(--q1)}.tab[data-tab="2"],.pane[data-q="2"],.quad-label[data-q="2"]{--qc:var(--q2)}.tab[data-tab="3"],.pane[data-q="3"],.quad-label[data-q="3"]{--qc:var(--q3)}.tab[data-tab="4"],.pane[data-q="4"],.quad-label[data-q="4"]{--qc:var(--q4)}
.blip.dim{opacity:.18}
/* On a big enough screen the page is exactly one screen tall: nothing scrolls but the panel. */
@media (min-width:1001px) and (min-height:620px){
html,body{height:100%}
main{height:100%;display:flex;flex-direction:column}
.top{flex:1;min-height:0}
.chart,.panel{height:100%}
}
@media (max-width:1000px){.panel{height:min(78vh,720px)}}
.sweep{pointer-events:none}.sweep stop{stop-color:var(--new)}.sweep .edge{stroke:var(--new);stroke-opacity:.35;stroke-width:1.5}
.halo{fill:none;stroke:var(--new);stroke-width:2;opacity:0}
.pop{transform-box:fill-box;transform-origin:center;transition:transform .18s ease}
.blip:hover .pop,.blip:focus-visible .pop,.blip.hot .pop{transform:scale(1.25)}
.key.motion[aria-pressed]{opacity:1;text-decoration:none}
@keyframes rr-grow{from{transform:scale(.15);opacity:0}}
@keyframes rr-fade{from{opacity:0}}
@keyframes rr-pop{0%{transform:scale(0)}65%{transform:scale(1.22)}100%{transform:scale(1)}}
@keyframes rr-travel{from{transform:translate(var(--dx),var(--dy))}}
@keyframes rr-spin{to{transform:rotate(360deg)}}
@keyframes rr-ping{0%{transform:scale(1);opacity:.6}100%{transform:scale(2.5);opacity:0}}
@keyframes rr-rise{from{transform:translateY(16px);opacity:0}}
@media (prefers-reduced-motion:no-preference){
.ring{transform-box:fill-box;transform-origin:center;animation:rr-grow .8s cubic-bezier(.2,.8,.2,1) backwards;animation-delay:calc(var(--r) * 90ms)}
.axis,.ring-label,.quad-label{animation:rr-fade .7s .5s backwards}
.blip .pop{animation:rr-pop .5s cubic-bezier(.3,1.3,.5,1) backwards;animation-delay:calc(650ms + var(--n) * 30ms)}
.blip.in .pop,.blip.out .pop{animation:rr-travel 1.3s cubic-bezier(.65,0,.25,1) backwards;animation-delay:calc(1000ms + var(--n) * 30ms)}
.trail,.ghost{animation:rr-fade .6s backwards;animation-delay:calc(1900ms + var(--n) * 30ms)}
.halo{transform-box:fill-box;transform-origin:center;animation:rr-ping 2.4s ease-out infinite;animation-delay:calc(1400ms + var(--n) * 30ms)}
.sweep .arm{transform-box:fill-box;transform-origin:center;animation:rr-spin 12s linear infinite}
.sweep{animation:rr-fade 1.2s 1.2s backwards}
.panel{animation:rr-rise .6s .2s cubic-bezier(.2,.8,.2,1) backwards}
.pane ol.items>li,.todo>li{animation:rr-rise .45s cubic-bezier(.2,.8,.2,1) backwards;animation-delay:calc(var(--k,0) * 35ms)}
.still .sweep .arm,.still .halo{animation-play-state:paused}
}
@media (prefers-reduced-motion:reduce){.sweep,.halo,.motion{display:none}}
li:target{background:color-mix(in srgb,var(--new) 14%,transparent);border-radius:6px;outline:6px solid color-mix(in srgb,var(--new) 14%,transparent)}
.history{display:flex;flex-wrap:wrap;gap:10px 20px;align-items:end;margin:0 0 20px;padding:12px 14px;background:var(--card);border:1px solid var(--line);border-radius:10px}
.history label{display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--muted);font-weight:600;letter-spacing:.04em;text-transform:uppercase}
.history select,.history input{font:15px var(--sans);color:var(--fg);background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:6px 8px;min-width:0}
.history .search{flex:1 1 260px}
.history .search input{width:100%}
.history .note{font-size:13px;color:var(--muted);align-self:center}
.history a,.results a{color:var(--new)}
.results{margin:-8px 0 20px;display:grid;gap:8px}
.results .row{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:baseline;padding:8px 12px;background:var(--card);border:1px solid var(--line);border-radius:8px}
.results .row strong{min-width:160px}
.chip{font:500 12px var(--mono);padding:1px 7px;border-radius:999px;border:1px solid var(--line);text-decoration:none}
.chip.in{border-color:var(--in)}.chip.out{border-color:var(--out)}.chip.new{border-color:var(--new)}
.results .empty{color:var(--muted);font-size:13px}
.date{font:600 13px var(--mono);background:var(--card);border:1px solid var(--line);border-radius:6px;padding:1px 6px}
.radar{width:100%;height:auto;display:block}
.legend svg{width:14px;height:14px;flex:none}
.ring{stroke:var(--line);stroke-width:1}
.ring-0{fill:var(--ring0)}.ring-1{fill:var(--ring1)}.ring-2{fill:var(--ring2)}.ring-3{fill:var(--ring3)}.ring-4{fill:var(--ring4)}
.axis{stroke:var(--line);stroke-width:1.5}
.ring-label{font-family:var(--mono);font-size:10px;letter-spacing:.12em;fill:var(--muted);text-anchor:middle;font-weight:600}
.quad-label{font-size:13px;font-weight:650;fill:var(--qc,var(--fg));text-transform:capitalize;cursor:pointer;outline:none}
.quad-label:hover,.quad-label:focus-visible,.quad-label.on{text-decoration:underline}
.blip{cursor:pointer;outline:none;transition:opacity .15s}
.blip .b{stroke:var(--bg);stroke-width:2}
.blip:hover .b,.blip:focus-visible .b,.blip.hot .b{stroke:var(--fg);stroke-width:3}
.radar.focus .blip:not(.hot){opacity:.3}
.blip.off,.lists li.off,.lists section.off{display:none}
.blip text{font-family:var(--mono);font-size:10px;font-weight:700;text-anchor:middle;pointer-events:none}
.blip text{fill:var(--bg)}
.blip.in .b{fill:var(--in)}.blip.out .b{fill:var(--out)}.blip.new .b{fill:var(--new)}.blip.same .b{fill:var(--same)}
.trail{stroke-width:2;stroke-dasharray:4 3;pointer-events:none}.trail.in{stroke:var(--in)}.trail.out{stroke:var(--out)}
.ghost{fill:none;stroke:var(--muted);stroke-width:1.5;pointer-events:none}
.legend{display:flex;flex-wrap:wrap;gap:16px;margin:12px 0 0;color:var(--muted);font-size:13px}
.legend>span,.key{display:inline-flex;align-items:center;gap:6px}
.key{font:inherit;color:inherit;background:none;border:1px solid var(--line);border-radius:999px;padding:2px 10px;cursor:pointer}
.key:hover{border-color:var(--muted)}.key:focus-visible{outline:2px solid var(--new);outline-offset:2px}
.key[aria-pressed="false"]{opacity:.45;text-decoration:line-through}
.chart{position:relative}
.tip{position:absolute;z-index:5;width:max-content;max-width:min(280px,100%);background:var(--card);color:var(--fg);border:1px solid var(--line);border-radius:8px;padding:8px 10px;font-size:13px;line-height:1.4;box-shadow:0 6px 20px color-mix(in srgb,var(--fg) 14%,transparent);pointer-events:none}
.tip p{margin:4px 0}
.filters{display:flex;flex-wrap:wrap;gap:6px 12px;align-items:center;margin:10px 0 0;font-size:13px;color:var(--muted)}
.filters button{font:inherit;color:var(--new);background:none;border:0;padding:0;cursor:pointer;text-decoration:underline}
.lists li.hot,.lists li.picked{background:color-mix(in srgb,var(--new) 14%,transparent);border-radius:6px;outline:6px solid color-mix(in srgb,var(--new) 14%,transparent)}
.dot{display:inline-block;width:10px;height:10px;border-radius:50%;flex:none}
.dot.in{background:var(--in)}.dot.out{background:var(--out)}.dot.new{background:var(--new)}.dot.same{background:var(--same)}
section{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px 16px;margin:0 0 14px}
h3{margin:0 0 8px;font-size:14px;text-transform:capitalize}
ol{margin:0;padding-left:22px}
li{margin:0 0 10px}
li .dot{margin-right:6px;vertical-align:1px}
.move{color:var(--muted);font:500 12px var(--mono);margin-left:4px}
li p{margin:2px 0 0;color:var(--muted);font-size:13px}
.foot{color:var(--muted);font-size:13px;margin-top:20px}
.foot a{color:inherit}
.retire{margin-top:28px;border-left:4px solid var(--out)}
.retire h2{font-size:17px;margin:0 0 2px}
.retire .hint{color:var(--muted);font-size:13px;margin:0 0 12px}
.retire ul{list-style:none;padding:0;margin:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:14px 24px}
.retire li{margin:0}
.uses{font-size:13px}
.use .move{white-space:nowrap}
.use{display:inline-block;background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:1px 6px;margin:4px 4px 0 0}
.sub a{color:var(--new)}
details{margin:6px 0 0;font-size:13px}
summary{cursor:pointer;color:var(--new);font-weight:600;width:max-content;max-width:100%}
details[open] summary{margin-bottom:6px}
details p{margin:4px 0;color:var(--fg)}
.sources{list-style:none;padding:0;margin:6px 0}
.sources li{margin:0 0 6px;padding-left:10px;border-left:2px solid var(--line)}
.sources a{color:var(--fg)}
.meta{color:var(--muted);font:500 11px var(--mono)}
.flag{display:inline-block;font:500 11px var(--mono);padding:0 6px;margin:2px 4px 0 0;border-radius:4px;background:color-mix(in srgb,var(--out) 14%,transparent);color:var(--fg)}
.doc{max-width:760px}
.doc h2{font-size:19px;margin:32px 0 8px}
.doc p,.doc li{line-height:1.6}
.doc ol>li,.doc ul>li{margin:0 0 8px}
.doc table{border-collapse:collapse;width:100%;font-size:14px}
.doc th,.doc td{border-bottom:1px solid var(--line);padding:8px 10px 8px 0;text-align:left;vertical-align:top}
.doc .back{font-size:14px}
.doc .back a,.doc a{color:var(--new)}
.ringname{font:600 12px var(--mono);text-transform:uppercase;letter-spacing:.08em}`;

/*
 * Makes the radar explorable, on the pages site and as a plain file: hovering or focusing a blip
 * shows its call and lights up its list entry (and the other way round); clicking it opens its
 * Why; the legend toggles each kind of change and a quadrant's name shows only that quadrant.
 * Builds DOM nodes, never HTML strings.
 */
const RADAR_SCRIPT = `(() => {
  const svg = document.querySelector(".radar");
  if (!svg) return;
  const chart = svg.parentElement, tip = document.getElementById("tip"), status = document.getElementById("filters");
  const blips = [...svg.querySelectorAll(".blip")];
  const items = [...document.querySelectorAll(".lists li[id]")];
  const keys = [...document.querySelectorAll(".key")];
  const quads = [...svg.querySelectorAll(".quad-label")];
  const el = (tag, props, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
  const itemOf = (b) => document.getElementById(b.dataset.t);
  const blipOf = (li) => blips.find((b) => b.dataset.t === li.id);
  const smooth = !matchMedia("(prefers-reduced-motion: reduce)").matches;

  const light = (b, on) => {
    svg.classList.toggle("focus", on);
    b.classList.toggle("hot", on);
    itemOf(b)?.classList.toggle("hot", on);
  };
  const show = (b) => {
    light(b, true);
    const d = b.dataset, n = Number(d.src);
    tip.replaceChildren(
      el("strong", { textContent: d.name }), " ", el("span", { className: "move", textContent: d.move }),
      el("p", { textContent: d.head }),
      el("span", { className: "meta", textContent: d.conf + " confidence · " + n + " source" + (n === 1 ? "" : "s") + " · click for why" }));
    tip.hidden = false;
    const c = b.querySelector(".b").getBoundingClientRect(), box = chart.getBoundingClientRect();
    const x = c.left - box.left + c.width / 2, top = c.top - box.top;
    tip.style.left = Math.max(0, Math.min(x - tip.offsetWidth / 2, box.width - tip.offsetWidth)) + "px";
    tip.style.top = (top - tip.offsetHeight - 8 >= 0 ? top - tip.offsetHeight - 8 : top + c.height + 8) + "px";
  };
  const hide = (b) => { light(b, false); tip.hidden = true; };
  const pick = (li) => {
    if (!li) return;
    for (const x of items) x.classList.toggle("picked", x === li);
    li.querySelector("details")?.setAttribute("open", "");
    history.replaceState(null, "", "#" + li.id);
    li.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "center" });
  };

  for (const b of blips) {
    b.addEventListener("mouseenter", () => show(b));
    b.addEventListener("mouseleave", () => hide(b));
    b.addEventListener("focus", () => show(b));
    b.addEventListener("blur", () => hide(b));
    b.addEventListener("click", () => { hide(b); open(itemOf(b)); });
    b.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); hide(b); open(itemOf(b)); } });
  }
  for (const li of items) {
    const b = blipOf(li);
    if (!b) continue;
    li.addEventListener("mouseenter", () => light(b, true));
    li.addEventListener("mouseleave", () => light(b, false));
  }

  // Tabs: Changes, then one per section. Choosing a section dims the rest of the radar.
  const tabs = [...document.querySelectorAll('[role="tab"]')];
  const select = (id, focus) => {
    for (const t of tabs) {
      const on = t.dataset.tab === id;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute("aria-controls")).hidden = !on;
      if (on && focus) t.focus();
    }
    for (const b of blips) b.classList.toggle("dim", id !== "c" && b.dataset.q !== id);
    for (const q of quads) q.classList.toggle("on", q.dataset.q === id);
  };
  for (const t of tabs) {
    t.addEventListener("click", () => select(t.dataset.tab));
    t.addEventListener("keydown", (e) => {
      const i = tabs.indexOf(t), n = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (n) { e.preventDefault(); select(tabs[(i + n + tabs.length) % tabs.length].dataset.tab, true); }
    });
  }
  const sectionOf = (li) => li.closest("[data-q]")?.dataset.q;
  const open = (li) => { if (!li) return; select(sectionOf(li)); pick(li); };
  for (const q of quads) {
    const go = () => select(q.classList.contains("on") ? "c" : q.dataset.q);
    q.addEventListener("click", go);
    q.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
  }

  // Filters: kinds switched off in the legend.
  const off = new Set();
  const apply = () => {
    for (const b of blips) b.classList.toggle("off", off.has(b.dataset.kind));
    for (const li of items) li.classList.toggle("off", off.has(li.dataset.kind));
    for (const k of keys) k.setAttribute("aria-pressed", String(!off.has(k.dataset.kind)));
    const shown = blips.filter((b) => !b.classList.contains("off")).length;
    status.hidden = !off.size;
    if (status.hidden) return;
    const all = el("button", { type: "button", textContent: "Show everything" });
    all.onclick = () => { off.clear(); apply(); };
    status.replaceChildren(el("span", { textContent: "Showing " + shown + " of " + blips.length }), all);
  };
  for (const k of keys) k.onclick = () => { off.has(k.dataset.kind) ? off.delete(k.dataset.kind) : off.add(k.dataset.kind); apply(); };

  // The approval list picks a technology in its section and lights its blip.
  for (const a of document.querySelectorAll(".todo a")) {
    const li = document.getElementById(a.dataset.t), b = li && blipOf(li);
    a.addEventListener("click", (e) => { e.preventDefault(); open(li); });
    if (b) {
      a.addEventListener("mouseenter", () => light(b, true));
      a.addEventListener("mouseleave", () => light(b, false));
    }
  }

  // Numbers in the side panel count up as the radar draws.
  if (smooth) for (const n of document.querySelectorAll("[data-count]")) {
    const end = Number(n.dataset.count), t0 = performance.now();
    const step = (t) => { const k = Math.min(1, (t - t0) / 1100); n.textContent = String(Math.round(end * (1 - Math.pow(1 - k, 3)))); if (k < 1) requestAnimationFrame(step); };
    n.textContent = "0";
    requestAnimationFrame(step);
  }

  // The sweep and the pulses can be paused, and stay paused on the next visit.
  const motion = document.querySelector(".motion");
  const still = (on) => {
    document.documentElement.classList.toggle("still", on);
    if (motion) { motion.setAttribute("aria-pressed", String(on)); motion.textContent = on ? "Play motion" : "Pause motion"; }
  };
  try { if (localStorage.getItem("radar-still") === "1") still(true); } catch {}
  if (motion) motion.onclick = () => {
    const on = !document.documentElement.classList.contains("still");
    still(on);
    try { localStorage.setItem("radar-still", on ? "1" : "0"); } catch {}
  };

  // A link to one technology (from search, or shared) opens its Why.
  const linked = location.hash && document.getElementById(decodeURIComponent(location.hash.slice(1)));
  if (linked && items.includes(linked)) { select(sectionOf(linked)); linked.querySelector("details")?.setAttribute("open", ""); requestAnimationFrame(() => linked.scrollIntoView({ block: "center" })); }
})();`;

/*
 * Runs on the pages site: reads radars.json (every published radar, newest first), fills the
 * version picker, and searches technologies across all versions. Builds DOM nodes from the data,
 * never HTML strings.
 */
const HISTORY_SCRIPT = `(async () => {
  const here = document.body.dataset.file;
  let list;
  try { const r = await fetch("radars.json", { cache: "no-cache" }); if (!r.ok) return; list = await r.json(); } catch { return; }
  if (!Array.isArray(list) || !list.length) return;
  const $ = (id) => document.getElementById(id);
  const el = (tag, props, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
  const pick = $("version");
  for (const r of list) pick.append(el("option", { value: r.file, selected: r.file === here, textContent: r.date + " · " + r.changes + " change" + (r.changes === 1 ? "" : "s") }));
  pick.onchange = () => { location.href = pick.value; };
  if (list[0].file !== here) $("note").append("An earlier radar. ", el("a", { href: list[0].file, textContent: "Latest: " + list[0].date }));
  else $("note").textContent = list.length > 1 ? list.length + " radars so far" : "The first radar";
  document.querySelector(".history").hidden = false;
  const results = $("results");
  const anchor = (n) => "t-" + n.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  $("q").oninput = (e) => {
    const q = e.target.value.trim().toLowerCase();
    results.replaceChildren();
    results.hidden = q.length < 2;
    if (results.hidden) return;
    const found = new Map();
    for (const r of [...list].reverse()) for (const t of r.entries) if (t.technology.toLowerCase().includes(q)) {
      if (!found.has(t.technology)) found.set(t.technology, []);
      found.get(t.technology).push([r, t]);
    }
    if (!found.size) return results.append(el("p", { className: "empty", textContent: "No technology matching that in any radar." }));
    for (const [name, seen] of [...found].slice(0, 20)) {
      const row = el("div", { className: "row" }, el("strong", { textContent: name }));
      for (const [r, t] of seen) row.append(el("a", { className: "chip " + t.kind, href: r.file + "#" + anchor(name), title: t.quadrant, textContent: r.date + " " + (t.kind === "in" || t.kind === "out" ? t.from + "→" : t.kind === "new" ? "new→" : "") + t.ring }));
      results.append(row);
    }
  };
})();`;

/**
 * The page for one review. `file` is its name on the pages site: with it, the page loads the
 * site's radars.json to offer every version by date and a search across them. Opened as a plain
 * file, that part stays hidden.
 */
export function radarHtml(meta: ReviewMeta, proposals: Proposal[], file?: string): string {
  const { ordered, at: spots, number } = layout(proposals);

  const rings = [...RADII]
    .reverse()
    .map((r, i) => `<circle cx="${C}" cy="${C}" r="${r}" class="ring ring-${RINGS.length - 1 - i}" style="--r:${i}"/>`)
    .join("");
  const ringLabels = RINGS.map((ring, i) => {
    const r = (i === 0 ? 0 : RADII[i - 1]!) + (RADII[i]! - (i === 0 ? 0 : RADII[i - 1]!)) / 2;
    return `<text x="${C}" y="${C - r + 4}" class="ring-label">${ring.toUpperCase()}</text>`;
  }).join("");
  const axes = spokes().map((l) => `<line x1="${l.x1.toFixed(1)}" y1="${l.y1.toFixed(1)}" x2="${l.x2.toFixed(1)}" y2="${l.y2.toFixed(1)}" class="axis"/>`).join("");
  const labels = sectionLabels();
  const quadLabels = QUADRANTS.map((q, i) => `<text x="${labels[i]!.x.toFixed(1)}" y="${labels[i]!.y.toFixed(1)}" text-anchor="${labels[i]!.anchor}" class="quad-label" data-q="${i}" tabindex="0" role="button" aria-label="Show only ${esc(q)}">${esc(q)}</text>`).join("");

  // A radar sweep: a 40° wedge that fades in towards its leading edge, turning slowly.
  const R = RADII[4]!;
  const at = (deg: number, r = R) => [C + r * Math.cos((deg * Math.PI) / 180), C + r * Math.sin((deg * Math.PI) / 180)].map((v) => v.toFixed(1));
  const [ax, ay] = at(-130), [bx, by] = at(-90), [gx, gy] = at(-130, R * 0.7), [hx, hy] = at(-90, R * 0.7);
  const sweep = `<defs><linearGradient id="sweep-fill" gradientUnits="userSpaceOnUse" x1="${gx}" y1="${gy}" x2="${hx}" y2="${hy}"><stop offset="0" stop-opacity="0"/><stop offset="1" stop-opacity=".2"/></linearGradient></defs><g class="sweep" aria-hidden="true"><g class="arm"><circle cx="${C}" cy="${C}" r="${R}" fill="none"/><path d="M${C} ${C}L${ax} ${ay}A${R} ${R} 0 0 1 ${bx} ${by}Z" fill="url(#sweep-fill)"/><line class="edge" x1="${C}" y1="${C}" x2="${bx}" y2="${by}"/></g></g>`;

  const blips = ordered
    .map((p, idx) => {
      const q = QUADRANTS.indexOf(p.quadrant!);
      const at = spots.get(p.technology)!;
      const kind = kindOf(p);
      const n = number.get(p.technology)!;
      const from = kind === "in" || kind === "out" ? point(p.technology, q, p.current!) : at;
      const trail =
        kind === "in" || kind === "out"
          ? (() => {
              return `<line x1="${from.x.toFixed(1)}" y1="${from.y.toFixed(1)}" x2="${at.x.toFixed(1)}" y2="${at.y.toFixed(1)}" class="trail ${kind}"/><circle cx="${from.x.toFixed(1)}" cy="${from.y.toFixed(1)}" r="4" class="ghost"/>`;
            })()
          : "";
      const move = `${p.current ?? "new"} → ${p.proposed}`;
      const data = `data-t="${techAnchor(p.technology)}" data-kind="${kind}" data-q="${q}" data-name="${esc(p.technology)}" data-move="${esc(move)}" data-head="${esc(p.headline)}" data-conf="${p.confidence}" data-src="${p.citations.length}"`;
      const shift = `--dx:${(from.x - at.x).toFixed(1)}px;--dy:${(from.y - at.y).toFixed(1)}px`;
      const halo = kind === "new" ? `<circle class="halo" cx="${at.x.toFixed(1)}" cy="${at.y.toFixed(1)}" r="11"/>` : "";
      return `<g class="blip ${kind}" ${data} style="--n:${Math.min(idx, 40)}" tabindex="0" role="button" aria-label="${esc(`${n}. ${p.technology}: ${move}. ${p.headline}`)}">${trail}<g class="pop" style="${shift}">${halo}<circle class="b" cx="${at.x.toFixed(1)}" cy="${at.y.toFixed(1)}" r="11"/><text x="${at.x.toFixed(1)}" y="${(at.y + 4).toFixed(1)}">${n}</text></g></g>`;
    })
    .join("");

  const moveText = (p: Proposal) => {
    const kind = kindOf(p);
    return kind === "same" ? `${p.proposed}` : kind === "new" ? `new → <b>${p.proposed}</b>` : `${p.current} → <b>${p.proposed}</b>`;
  };
  // One tab per section: how its technologies spread across the rings, then the list.
  const panes = QUADRANTS.map((q, qi) => {
    const items = ordered.filter((p) => p.quadrant === q);
    const counts = RINGS.map((r) => items.filter((p) => p.proposed === r).length);
    const spread = RINGS.map((r, i) => (counts[i] ? `${counts[i]} ${r}` : "")).filter(Boolean).join(" · ");
    const strip = `<div class="strip" role="img" aria-label="${esc(spread)}">${RINGS.map((r, i) => (counts[i] ? `<span class="seg seg-${i}" style="flex:${counts[i]}" title="${r}: ${counts[i]}"></span>` : "")).join("")}</div>`;
    const body = items.length
      ? `<div class="paneinfo"><span>${esc(spread)}</span>${strip}</div><ol class="items">${items
          .map((p, k) => {
            const kind = kindOf(p);
            return `<li value="${number.get(p.technology)}" id="${techAnchor(p.technology)}" data-kind="${kind}" style="--k:${Math.min(k, 20)}"><div class="line"><span class="dot ${kind}"></span><strong>${esc(p.technology)}</strong><span class="move">${moveText(p)}</span></div><p class="head">${esc(p.headline)}</p>${why(p)}</li>`;
          })
          .join("")}</ol>`
      : `<p class="empty">Nothing in this section yet.</p>`;
    return { q, qi, n: items.length, html: `<section class="pane" id="p-${qi}" role="tabpanel" aria-labelledby="tab-${qi}" data-q="${qi}" tabindex="0" hidden>${body}</section>` };
  });

  const quiet = proposals.filter((p) => p.change === "no-signal" && !(p.proposed && p.quadrant)).map((p) => esc(p.technology));
  const changed = ordered.filter((p) => p.change === "move" || p.change === "place");
  const fresh = ordered.filter((p) => p.change === "place").length;
  const sources = proposals.reduce((n, p) => n + p.citations.length, 0);
  const stat = (n: number, label: string) => `<div><b data-count="${n}">${n}</b><span>${label}</span></div>`;
  const retire = retiring(proposals);
  const retireList = retire.length
    ? `<div class="retire"><h2>Retire: move off these</h2><p class="hint">With what still uses ${retire.length === 1 ? "it" : "them"}. Plan each migration, then take it off the radar.</p><ul>${retire
        .map((p) => {
          const users = stillUsed(p);
          const move = p.current === "retire" ? "stays in retire" : `${p.current ?? "new"} → <b>retire</b>`;
          const use = users.length
            ? `Still used by ${users.length}: ${users.map((u) => `<span class="use">${esc(u.path)} <span class="move">${esc(u.type)}, ${esc(u.status)}</span></span>`).join("")}`
            : "Nothing in the landscape uses it any more: take it off the radar.";
          return `<li><span class="dot ${kindOf(p)}"></span><strong>${esc(p.technology)}</strong> <span class="move">${move}</span><p class="uses">${use}</p></li>`;
        })
        .join("")}</ul></div>`
    : "";
  const changesPane = `<section class="pane" id="p-c" role="tabpanel" aria-labelledby="tab-c" tabindex="0"><div class="stats">${stat(ordered.length, "on the radar")}${stat(changed.length, "changes")}${stat(fresh, "new entries")}${stat(sources, "sources")}</div><h2>Awaiting approval</h2>${
    changed.length
      ? `<ol class="todo">${changed.map((p, k) => `<li style="--k:${k}"><a href="#${techAnchor(p.technology)}" data-t="${techAnchor(p.technology)}"><span class="dot ${kindOf(p)}"></span><span>${esc(p.technology)} <span class="sec">· ${esc(p.quadrant)}</span></span><span class="move">${moveText(p)}</span></a></li>`).join("")}</ol>`
      : `<p class="hint">No changes this time.</p>`
  }<p class="hint">Tick Approve in the review note to accept a change.${quiet.length ? ` Nothing in Longview, so left as they are: ${quiet.join(", ")}.` : ""}</p>${retireList}<div class="ringkey">${RINGS.map((r, i) => `<span><i class="seg-${i}"></i>${r}</span>`).join("")}</div></section>`;
  const tabs = `<div class="tabs" role="tablist" aria-label="Changes and sections"><button type="button" class="tab" role="tab" id="tab-c" data-tab="c" aria-controls="p-c" aria-selected="true">Changes <span class="count">${changed.length}</span></button>${panes
    .map((x) => `<button type="button" class="tab" role="tab" id="tab-${x.qi}" data-tab="${x.qi}" aria-controls="p-${x.qi}" aria-selected="false" tabindex="-1">${esc(x.q)} <span class="count">${x.n}</span></button>`)
    .join("")}</div>`;
  const panel = `<div class="panel">${tabs}<div class="panes lists">${changesPane}${panes.map((x) => x.html).join("")}</div></div>`;
  const legend = (Object.keys(KIND_LABEL) as Kind[])
    .map((k) => [k, ordered.filter((p) => kindOf(p) === k).length] as const)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => `<button type="button" class="key" data-kind="${k}" aria-pressed="true" title="Show or hide: ${KIND_LABEL[k].toLowerCase()}"><span class="dot ${k}"></span>${KIND_LABEL[k]} · ${n}</button>`)
    .join("");
  const changes = proposals.filter((p) => p.change === "move" || p.change === "place").length;

  const cited = sources;

  return `<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="darkreader-lock">
<title>${esc(meta.landscape.replace(/\s*\(.*\)\s*$/, ""))} Radar</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;600;700&family=IBM+Plex+Mono:wght@500;600&display=swap">
<style>
${CSS}
</style>
</head>
<body${file ? ` data-file="${esc(file)}"` : ""}>
<main>
<header class="pagehead"><div>
<h1>Tech radar review: ${esc(meta.landscape)}</h1>
<p class="sub"><span class="date">${esc(meta.date)}</span> · ${changes} proposed change${changes === 1 ? "" : "s"} awaiting approval · evidence from Longview, judged by ${esc(meta.model)} · ${cited} source${cited === 1 ? "" : "s"} cited · <a href="how-it-works.html">How this radar works</a></p></div>
<nav class="history" aria-label="Radar history" hidden>
<label>Radar from <select id="version"></select></label>
<label class="search">Search every radar <input id="q" type="search" placeholder="A technology, e.g. GPT-4o" autocomplete="off"></label>
<span class="note" id="note"></span>
</nav>
<div class="results" id="results" aria-live="polite" hidden></div>
</header>
<div class="top">
<div class="chart">
<svg class="radar" viewBox="${VIEWBOX}" role="img" aria-label="Technology radar with ${ordered.length} technologies">${rings}${sweep}${axes}${ringLabels}${quadLabels}${blips}</svg>
<div class="tip" id="tip" role="tooltip" hidden></div>
<div class="legend">${legend}<span><svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="4" class="ghost"/></svg>Where it was</span><button type="button" class="key motion" aria-pressed="false">Pause motion</button></div>
<p class="filters" id="filters" aria-live="polite" hidden></p>
</div>
${panel}
</div>
</main>
<script>${RADAR_SCRIPT}</script>
${file ? `<script>${HISTORY_SCRIPT}</script>` : ""}
</body>
</html>
`;
}
