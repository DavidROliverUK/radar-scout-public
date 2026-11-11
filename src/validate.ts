import { RINGS, type Ring, type TechnologyInUse } from "./floe.ts";
import { type Assessment, quadrantOf } from "./judge.ts";
import type { Evidence, EvidenceLog } from "./longview.ts";

/*
 * The checks between Claude's call and a person's inbox. Like Longview's citation contract,
 * they are asymmetric: staying put needs no evidence, but every change does. A move whose
 * citations don't survive is turned back into "keep" and says why.
 */

export type Change = "move" | "place" | "keep" | "no-signal" | "failed";

export type Flag =
  /** Claude wanted a change but cited nothing we can find. */
  | "evidence-missing"
  /** Claude cited event ids it never saw. */
  | "invented-citations"
  /** Two or more rings in one review. */
  | "big-move"
  /** Floe's security guidance pack sets a different ring, which wins in Floe. */
  | "guidance-differs"
  /** Nothing in the model uses it any more. */
  | "unused";

export interface Proposal {
  technology: string;
  current: Ring | null;
  proposed: Ring | null;
  change: Change;
  flags: Flag[];
  quadrant: Assessment["quadrant"] | null;
  confidence: Assessment["confidence"] | null;
  headline: string;
  rationale: string;
  watch: string;
  citations: (Evidence & { why: string })[];
  /** Claude's first choice when the checks turned a change into "keep". */
  wanted: Ring | null;
  usedBy: TechnologyInUse["usedBy"];
  searches: string[];
}

export const ringDistance = (a: Ring, b: Ring) => Math.abs(RINGS.indexOf(a) - RINGS.indexOf(b));

export function validate(tech: TechnologyInUse, a: Assessment, log: EvidenceLog, searches: string[] = []): Proposal {
  if (!a.relevant) return { ...noSignal(tech, quadrantOf(a.quadrant)), headline: a.headline, searches };
  const flags: Flag[] = [];
  const cited = a.citations.flatMap((c) => {
    const e = log.get(c.eventId);
    return e ? [{ ...e, why: c.why }] : [];
  });
  // De-duplicate repeated citations of the same event.
  const citations = cited.filter((c, i) => cited.findIndex((x) => x.id === c.id) === i);
  if (a.citations.some((c) => !log.has(c.eventId))) flags.push("invented-citations");

  let proposed: Ring | null = a.ring;
  let wanted: Ring | null = null;
  const changing = tech.ring !== a.ring;
  if (changing && citations.length === 0) {
    flags.push("evidence-missing");
    wanted = a.ring;
    proposed = tech.ring;
  }
  if (tech.ring && proposed && ringDistance(tech.ring, proposed) >= 2) flags.push("big-move");
  if (tech.guidance && proposed && tech.guidance.ring !== proposed) flags.push("guidance-differs");
  if (!tech.usedBy.length) flags.push("unused");

  const change: Change = proposed === tech.ring ? "keep" : tech.ring === null ? (proposed ? "place" : "keep") : "move";
  return {
    technology: tech.name,
    current: tech.ring,
    proposed,
    change,
    flags,
    quadrant: quadrantOf(a.quadrant),
    confidence: a.confidence,
    headline: a.headline,
    rationale: a.rationale,
    watch: a.watch,
    citations,
    wanted,
    usedBy: tech.usedBy,
    searches,
  };
}

/**
 * For technologies Longview knows nothing about: no change. One already on the radar stays
 * drawn in its ring, in the section it was last given (null when that isn't known).
 */
export function noSignal(tech: TechnologyInUse, quadrant: Proposal["quadrant"] = null): Proposal {
  return {
    technology: tech.name,
    current: tech.ring,
    proposed: tech.ring,
    change: "no-signal",
    flags: tech.usedBy.length ? [] : ["unused"],
    quadrant,
    confidence: null,
    headline: "Longview has nothing on it, so the ring stays as it is.",
    rationale: "",
    watch: "",
    citations: [],
    wanted: null,
    usedBy: tech.usedBy,
    searches: [],
  };
}

export function failed(tech: TechnologyInUse, error: unknown): Proposal {
  return { ...noSignal(tech), change: "failed", headline: `The review failed: ${String(error instanceof Error ? error.message : error).slice(0, 200)}` };
}
