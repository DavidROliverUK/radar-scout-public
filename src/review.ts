import { type Floe, type FloeModel, type TechnologyInUse, technologiesInUse } from "./floe.ts";
import { type Assessor, briefing, type JudgeInput, type Quadrant, quadrantOf, SYSTEM } from "./judge.ts";
import { EvidenceLog, type Longview } from "./longview.ts";
import type { Notebook } from "./notebook.ts";
import { historyEntry, historyFor, noteName, type ReviewMeta, reviewNote, reviewTitle, technologyNote } from "./notes.ts";
import { failed, noSignal, type Proposal, validate } from "./validate.ts";

/*
 * One review of one landscape. Reads Floe, gathers Longview evidence, asks the judge,
 * checks every answer, then writes the review note and each technology's history.
 * Floe isn't changed here: that waits for approval (apply.ts).
 */

export interface ReviewDeps {
  floe: Floe;
  longview: Longview;
  judge: Assessor;
  notebook: Notebook;
  folder: string;
  model: string;
  log?: (line: string) => void;
}

export interface ReviewOptions {
  today: string;
  /** Only events first seen on or after this date are collected up front (the judge may look further back). */
  since: string;
  /** Review only these technologies (names, any case). */
  only?: string[];
  concurrency?: number;
  /** Where the radar page for a review note of this title will be published, if anywhere. */
  radarUrl?: (title: string) => string;
}

export interface ReviewResult {
  model: FloeModel;
  proposals: Proposal[];
  meta: ReviewMeta;
  notePath: string;
}

export async function pool<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
  return out;
}

export const technologyPath = (folder: string, tech: string) => `${folder}/Technologies/${noteName(tech)}`;

type Prepared = { kind: "quiet"; quadrant: Quadrant | null } | { kind: "ready"; input: JudgeInput; log: EvidenceLog };

/** The section a technology's note says it was last put in. */
export function noteQuadrant(note: string | null): Quadrant | null {
  const front = note?.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? "";
  return quadrantOf(front.match(/^quadrant:\s*(.+?)\s*$/m)?.[1]);
}

/** The landscape's technologies, filtered by --only. */
async function load(landscapeRef: string, deps: Pick<ReviewDeps, "floe">, only?: string[]) {
  const landscape = await deps.floe.resolve(landscapeRef);
  const model = await deps.floe.model(landscape.id);
  let techs = technologiesInUse(model);
  if (only?.length) {
    const wanted = new Set(only.map((t) => t.toLowerCase()));
    techs = techs.filter((t) => wanted.has(t.name.toLowerCase()));
  }
  return { model, techs };
}

/** Everything the judge is told about one technology, or "quiet" when Longview has nothing on it. */
async function prepare(tech: TechnologyInUse, model: FloeModel, deps: Pick<ReviewDeps, "longview" | "notebook" | "folder">, opts: ReviewOptions): Promise<Prepared> {
  const log = new EvidenceLog();
  const note = await deps.notebook.read(technologyPath(deps.folder, tech.name));
  const dossier = await deps.longview.dossier(tech.name, log);
  const names = [...new Set([tech.name, dossier.name])];
  const evidence = await deps.longview.search(tech.name, log, { since: opts.since, names, limit: 30 });
  // Nothing in Longview: no judge call, unless the technology is on the radar and no review has
  // said which section it belongs in yet. Then the judge places it once (it may search too).
  const quadrant = noteQuadrant(note);
  if (!dossier.found && evidence.length === 0 && (quadrant || !tech.ring)) return { kind: "quiet", quadrant };
  return { kind: "ready", log, input: { tech, landscape: model.landscape, dossier, evidence, history: note ? historyFor(note) : "", today: opts.today } };
}

export interface Briefing {
  technology: string;
  currentRing: string | null;
  briefing: string;
}

/**
 * The briefings without the judging, for an agent working outside this program. It answers with a judgements file, which `review --judgements` checks and writes up.
 */
export async function gather(landscapeRef: string, deps: Pick<ReviewDeps, "floe" | "longview" | "notebook" | "folder">, opts: ReviewOptions) {
  const { model, techs } = await load(landscapeRef, deps, opts.only);
  const prepared = await pool(techs, opts.concurrency ?? 3, (t) => prepare(t, model, deps, opts));
  const briefings: Briefing[] = [];
  const quiet: string[] = [];
  techs.forEach((t, i) => {
    const p = prepared[i]!;
    if (p.kind === "quiet") quiet.push(t.name);
    else briefings.push({ technology: t.name, currentRing: t.ring, briefing: briefing(p.input) });
  });
  return { landscape: model.landscape.name, landscapeId: model.landscape.id, today: opts.today, instructions: SYSTEM, briefings, quiet };
}

export async function review(landscapeRef: string, deps: ReviewDeps, opts: ReviewOptions): Promise<ReviewResult> {
  const say = deps.log ?? (() => {});
  const { model, techs } = await load(landscapeRef, deps, opts.only);
  say(`${model.landscape.name}: ${techs.length} technologies`);

  const usage = { input: 0, output: 0, cacheRead: 0 };
  let searches = 0;

  const assessOne = async (tech: TechnologyInUse): Promise<Proposal> => {
    try {
      const prep = await prepare(tech, model, deps, opts);
      if (prep.kind === "quiet") {
        say(`  ${tech.name}: no signal`);
        return noSignal(tech, prep.quadrant);
      }
      const { log } = prep;
      const j = await deps.judge.assess(prep.input, log);
      usage.input += j.usage.input;
      usage.output += j.usage.output;
      usage.cacheRead += j.usage.cacheRead;
      searches += j.searches.length;
      const p = validate(tech, j.assessment, log, j.searches);
      say(`  ${tech.name}: ${p.current ?? "—"} → ${p.proposed ?? "—"} (${p.change}${p.flags.length ? `; ${p.flags.join(", ")}` : ""})`);
      return p;
    } catch (err) {
      say(`  ${tech.name}: failed (${String(err).slice(0, 120)})`);
      return failed(tech, err);
    }
  };

  const proposals = await pool(techs, opts.concurrency ?? 3, assessOne);

  // Every judgement failing means the judge is broken (bad key, outage), not that the radar is
  // fine: write nothing, so an unattended run doesn't leave a review note full of failures.
  const judged = proposals.filter((p) => p.change !== "no-signal");
  if (judged.length && judged.every((p) => p.change === "failed"))
    throw new Error(`Every judgement failed, so no review was written. ${judged[0]!.headline}`);

  // Sources from a dossier come without links; find them, so readers can open what was cited.
  const unlinked = proposals.flatMap((p) => p.citations.filter((c) => !c.url));
  await pool(unlinked, opts.concurrency ?? 3, async (c) => {
    c.url = await deps.longview.linkFor(c).catch(() => null);
  });
  if (unlinked.length) say(`Found links for ${unlinked.filter((c) => c.url).length} of ${unlinked.length} cited sources that had none`);
  // Longview can return a source with a field missing (2026-11-07: one crashed the radar page). Say
  // which, so it can be fixed at the source; the page draws a missing field as empty.
  for (const p of proposals)
    for (const c of p.citations) {
      const missing = (["title", "date", "kind", "why"] as const).filter((k) => c[k] == null || c[k] === "");
      if (missing.length) say(`  ${p.technology}: cited source ${c.id} has no ${missing.join(", ")}`);
    }

  const meta: ReviewMeta = {
    landscape: model.landscape.name,
    landscapeId: model.landscape.id,
    floeUrl: deps.floe.landscapeUrl(model.landscape.id),
    date: opts.today,
    model: deps.model,
    usage,
  };

  // A second review on the same day gets its own note rather than overwriting the first.
  const base = `${deps.folder}/Reviews/${noteName(reviewTitle(opts.today, model.landscape.name))}`;
  let notePath = base;
  for (let n = 2; (await deps.notebook.read(notePath)) !== null; n++) notePath = `${base} (${n})`;
  if (opts.radarUrl) meta.radarUrl = opts.radarUrl(notePath.split("/").pop()!);
  await deps.notebook.create(notePath, reviewNote(meta, proposals, deps.folder, searches));

  for (const p of proposals) {
    if (p.change === "failed") continue;
    const path = technologyPath(deps.folder, p.technology);
    if ((await deps.notebook.read(path)) === null) await deps.notebook.create(path, technologyNote(p));
    await deps.notebook.append(path, historyEntry(p, meta, notePath));
  }

  return { model, proposals, meta, notePath };
}
