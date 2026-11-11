import { type Floe, technologiesInUse } from "./floe.ts";
import type { Notebook } from "./notebook.ts";
import { type Approval, approvals, markApplied } from "./notes.ts";
import { technologyPath } from "./review.ts";

/*
 * The second half of the loop: read the ticked approvals in a review note, set the rings in
 * Floe, record each as a decision linked to the objects that use the technology, and write
 * back to Commonplace that it happened. Safe to run again: applied lines are skipped.
 */

export interface ApplyDeps {
  floe: Floe;
  notebook: Notebook;
  folder: string;
  log?: (line: string) => void;
}

export interface ApplyResult {
  applied: Approval[];
  skipped: Approval[];
  pending: number;
}

export async function apply(notePath: string, deps: ApplyDeps, opts: { today: string; dryRun?: boolean; decisions?: boolean }): Promise<ApplyResult> {
  const say = deps.log ?? (() => {});
  const note = await deps.notebook.read(notePath);
  if (note === null) throw new Error(`No review note at ${notePath}`);
  const landscapeId = note.match(/^landscapeId: (\S+)$/m)?.[1];
  const reviewName = notePath.split("/").pop()!.replace(/\.md$/, "");
  if (!landscapeId) throw new Error(`${notePath} has no landscapeId property; is it a radar review?`);

  const ticked = approvals(note);
  const todo = ticked.filter((a) => !a.applied);
  const skipped = ticked.filter((a) => a.applied);
  const boxes = note.match(/^\s*[-*] \[[ xX]\] Approve:/gm)?.length ?? 0;
  if (!todo.length) {
    say(ticked.length ? "Everything ticked has already been applied." : "Nothing is ticked yet.");
    return { applied: [], skipped, pending: boxes - ticked.length };
  }

  const model = await deps.floe.model(landscapeId);
  const techs = technologiesInUse(model);
  const floeUrl = deps.floe.landscapeUrl(landscapeId);
  const applied: Approval[] = [];

  for (const a of todo) {
    const tech = techs.find((t) => t.name.toLowerCase() === a.technology.toLowerCase());
    const from = tech?.ring ?? null;
    const verb = from ? `${from} → ${a.ring}` : `new in ${a.ring}`;
    if (opts.dryRun) {
      say(`  would set ${a.technology}: ${verb}`);
      continue;
    }
    await deps.floe.rate(landscapeId, a.technology, a.ring);
    let decision: { number: number; url: string } | undefined;
    if (opts.decisions !== false) {
      const d = await deps.floe.createDecision(landscapeId, {
        title: `Tech radar: ${a.technology} ${from ? `moves to ${a.ring}` : `enters at ${a.ring}`}`.slice(0, 120),
        status: "accepted",
        date: opts.today,
        body: [
          `${a.technology}: ${verb} on the technology radar.`,
          "",
          `Approved in the radar review "${reviewName}" in Commonplace (${deps.folder}). The reasons and the Longview evidence are in that note and in the technology's note, "${technologyPath(deps.folder, a.technology)}".`,
        ].join("\n"),
        objectIds: (tech?.usedBy ?? []).map((u) => u.id),
      });
      decision = { number: d.number, url: floeUrl };
    }
    await deps.notebook.replace(notePath, a.line, markApplied(a.line, opts.today, decision));
    const techNote = technologyPath(deps.folder, a.technology);
    if ((await deps.notebook.read(techNote)) !== null) {
      await deps.notebook.append(
        techNote,
        `### ${opts.today} · applied\n\nSet to **${a.ring}** in [Floe](${floeUrl})${decision ? ` (decision ${decision.number})` : ""}, as approved in [[${notePath}|${reviewName}]].\n`,
      );
      await deps.notebook.setProperties(techNote, { ring: a.ring });
    }
    say(`  ${a.technology}: ${verb}${decision ? ` (decision ${decision.number})` : ""}`);
    applied.push(a);
  }

  const pending = boxes - ticked.length;
  if (!opts.dryRun) await deps.notebook.setProperties(notePath, { status: pending ? "partly applied" : "applied", applied: opts.today });
  return { applied, skipped, pending };
}
