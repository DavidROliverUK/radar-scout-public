---
name: radar-review
description: Review a Floe landscape's technology radar with Longview evidence, acting as radar-scout's judge (no Anthropic API key needed), and leave the proposals in Commonplace for approval. Use when asked to review, refresh or check a tech radar, or to apply an approved radar review.
---

# Radar review

You are the judge for radar-scout. The program gathers evidence and checks your answers; you make the calls. This is the only way reviews run: on the Claude subscription, never the paid API (the Railway `radar-scout` service has no schedule and its start command does nothing).

**Settings:** this Mac doesn't hold the Floe, DO Notes or pages tokens. Prefix every `bun run scout …` below with `railway run -s radar-scout --` (from the repo, linked to project radar-scout) so the program borrows that service's variables without printing them. If DO Notes answers 401, the person needs a new token: `bun run rerun` (scripts/rerun-review.ts) puts it on both services.

**Many technologies:** split `out/briefings.json` into about four balanced batches (by briefing length) and give each to a parallel subagent with the instructions, the citation rules below and the output format; merge their files into `out/judgements.json` and check every technology has exactly one entry.

## Review

1. `bun run scout landscapes` and pick the landscape (name or id).
2. `bun run scout gather "<landscape>"`. This writes `out/briefings.json`: the judge's `instructions`, then one `briefing` per technology. Technologies with nothing in Longview are listed under `quiet` and need no call.
3. Read `instructions` and follow them for every briefing. You may use the Longview MCP tools (`search_intelligence` with `limit: 15` and no date filter, `get_entity_dossier`) to fill gaps. Record each search as a string in that technology's `searches`: the query text, or `dossier: <Entity>`.
4. Write `out/judgements.json`: an array of `{ technology, assessment, searches }`, where `assessment` is `{ relevant, quadrant, ring, confidence, headline, rationale, citations: [{ eventId, why }], watch }`. Use the schema from `src/judge.ts` (`Assessment`) and see `demo/judgements-*.json` for a real example.
   - Cite only event ids that appear in that technology's briefing or in the results of the searches you recorded for it. Anything else is dropped and flagged.
   - A change of ring needs at least one such citation, or it is turned back into "no change".
   - Use `relevant: false` when the evidence isn't really about the technology.
5. Check the result with `bun run scout review "<landscape>" --judgements out/judgements.json --dry-run` and read `out/notes/`. Fix any `invented-citations` you didn't intend.
   The dry run reads technology notes from `out/notes/`, not DO Notes, so a technology that is quiet for real can look unjudged there; add a no-change judgement for it rather than worry.
6. Run it for real without `--dry-run`, with `RADAR_JUDGED_BY="Claude <model> (subscription)"` set. The review note goes to Commonplace and the radar page is published to the pages site (its address is printed).

Tell the person the review note's path and the headline changes. Don't tick any Approve boxes yourself.

## Apply

Only after the person has ticked boxes in the review note: `bun run scout apply "<review note path>" --dry-run`, show them what would change, then run it without `--dry-run`.
