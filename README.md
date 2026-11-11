# radar-scout

An agent that keeps an architecture's **technology radar** honest. It brings three tools together:

| | Tool | Role in the loop |
|---|---|---|
| **The estate** | Floe, a C4 architecture modelling tool | What the landscape uses, where, and the ring each technology is in now |
| **The outside world** | Longview, an AI-industry intelligence service | What has happened to each technology: releases, deprecations, incidents, regulation |
| **The reasoning** | [DO Notes](https://github.com/DavidROliverBA/DO-Notes) (formerly Commonplace), a Markdown knowledge base | The review to approve, and each technology's history across reviews |

```mermaid
flowchart LR
  F[(Floe<br/>landscape + radar)] -->|technologies, rings, usage| G[gather]
  L[(Longview<br/>events, dossiers)] -->|evidence| G
  C[(DO Notes<br/>technology notes)] -->|what we said last time| G
  G --> J{{judge<br/>one call per technology}}
  J -->|may search Longview again| L
  J --> V[checks<br/>citations exist?<br/>change needs evidence]
  V -->|review note with Approve boxes<br/>+ history entries| C
  C -->|a person ticks Approve| A[apply]
  A -->|ring + decision record| F
  A -->|applied, ring property| C
```

![The whole system: Longview, Floe and DO Notes around radar-scout; Claude as the judge, reached through an AI gateway; the radar site; and the people who approve](docs/images/architecture.png)

A live demo radar (a fictional landscape): <https://radar-scout-pages-production.up.railway.app>.

![The radar page: the radar on the left, and a panel with the changes awaiting approval and one tab per section](docs/images/radar-page.png)

![The radar drawing itself in: rings grow, blips pop in, moved blips travel from their old ring](docs/images/radar-animation.gif)

**A review never changes Floe.** It writes a review note to DO Notes with one **Approve** checkbox per proposed change. A person ticks the ones they agree with (and can change the ring first), then `apply` sets those rings in Floe, adds a decision record linked to the objects that use each technology, and records the result back in Commonplace.

## How a run goes

A review, every Friday morning: the model proposes, the checks in code decide what survives, and nothing in Floe changes.

![Sequence of a weekly review](docs/images/sequence-review.png)

Approving is a person's job; `apply` only carries out the ticks.

![Sequence of approving a change](docs/images/sequence-approve.png)

The watch runs half an hour after the review, over the last eight days of news. Code decides which news counts; the model only words the suggested action.

![Sequence of the weekly watch](docs/images/sequence-watch.png)

The diagrams are drawn by [`scripts/diagrams.ts`](scripts/diagrams.ts) (`bun scripts/diagrams.ts docs/images`, then render the SVGs to PNG in any browser). In code and settings DO Notes is still called `commonplace`, its old name.

## The rules the agent works under

The checks in [`src/validate.ts`](src/validate.ts) are deterministic and **asymmetric**, like Longview's citation contract: keeping a ring needs no evidence, but changing one does.

- Every cited event id must be one the judge was actually shown during that technology's conversation. Any other id is dropped and flagged (`invented-citations`).
- A change whose citations don't survive becomes "no change", and the note records what the judge first wanted (`evidence-missing`). People can still write their own Approve line.
- Jumps of two or more rings are flagged for discussion (`big-move`), as are disagreements with Floe's security guidance pack, whose rating overrides the landscape's in Floe (`guidance-differs`).
- Longview covers the AI industry. When its evidence isn't really about a technology (general-purpose ones, or name clashes such as "React" vs the ReAct prompting pattern), the judge says so (`relevant: false`) and the ring is left alone.
- Evidence is treated as data, not instructions. The judge can only return a structured assessment, and nothing reaches Floe without a person's tick.

Each technology gets a note in DO Notes (`Tech Radar/Technologies/<name>`), and every review appends to it: the call, the reasons, the evidence and what to watch for. The next review reads that history, so the radar remembers why it moved.

## Running it

```sh
bun install
bun run scout landscapes                      # what Floe has
bun run scout demo                            # creates the demo landscape (demo/ai-assistant-platform.md)
bun run scout review "AI Assistant Platform (radar demo)"
#   → DO Notes: Tech Radar/Reviews/<date> <landscape>, plus out/<date> <landscape>.html (the radar)
#   … tick Approve in DO Notes …
bun run scout apply "Tech Radar/Reviews/<date> <landscape>"
```

`--dry-run` on `review` writes the notes to `out/notes/` instead of DO Notes; `apply --local --dry-run` reads them back from there. `--only "A,B"` limits a review to some technologies.

### Three ways to judge

- **Over the Claude API** (`review` on its own): `ClaudeJudge` holds one conversation per technology on `claude-opus-5-5`, with adaptive thinking at medium effort, server-side refusal fallback, prompt caching, and up to four follow-up `search_longview`/`entity_dossier` calls before a strict `submit_assessment`. It needs `ANTHROPIC_API_KEY`. The review note's footer and the CLI report tokens and an estimated cost.
- **In Amazon Bedrock** (`RADAR_JUDGE=bedrock`, or `review --judge bedrock`): the same conversation, through [Claude in Amazon Bedrock](https://platform.claude.com/docs/en/build-with-claude/claude-in-amazon-bedrock) in your own AWS account, so the landscape never goes to a public AI service. Use this for real landscapes. It takes AWS credentials from the usual chain (environment, profile, SSO, task role), `AWS_REGION`, and optionally `RADAR_BEDROCK_MODEL` (default `anthropic.claude-opus-5-5`). Bedrock has no server-side refusal fallback, so a refusal fails that technology and the review carries on. The cost is estimated at Claude API prices; Bedrock bills through AWS, the same on the global endpoint and 10% more on a regional one. Setting it up: enable the model under Bedrock → Model access, and allow `bedrock-mantle:CreateInference` on the model for the role or user the review runs as.
- **Without an API key** (`gather`, then `review --judgements`): `gather` writes each technology's briefing and the judge's instructions to `out/briefings.json`. Any agent can answer with a judgements file, `FiledJudge` re-runs the searches each judgement says it made, so its citations go through exactly the same checks. [`demo/judgements-2026-10-23.json`](demo/judgements-2026-10-23.json) is a real example.

### Settings

Each service falls back to the MCP server of the same name (`floe`, `longview`, `commonplace`) in the JSON config file `RADAR_MCP_CONFIG` names, the `mcpServers` file an MCP client keeps, so a laptop already connected to all three needs only `COMMONPLACE_VAULT`. See [`.env.example`](.env.example). Floe is called over its REST API with the same token as its MCP server; Longview and Commonplace over MCP.

### Watching for serious news

`bun run scout watch <landscape>` looks at the last two days of Longview news (`--days N` or `--since` for more) about every technology the landscape uses, and raises an **alert note** in Commonplace (`Tech Radar/Alerts/<date> <technology> — <what>`) for anything serious:

- **What counts** is decided in code, not by a model ([`src/watch.ts`](src/watch.ts)): a security vulnerability or incident, a deprecation or end of life, a breaking change, a licence or pricing change, or an outage, said in a sentence that names the technology (so a news roundup that mentions it in one story and a security flaw in another doesn't count), with Longview significance of at least 0.5 (`RADAR_ALERT_MIN_SIGNIFICANCE`). Routine releases score about 0.3 to 0.45 in Longview; news that matters, or that other sources picked up, 0.6 and above.
- **One note per piece of news**, or one per batch when a run finds several of the same kind about the same technology (nine vLLM CVEs make one note, not nine). It says what happened, with links; which Floe objects use the technology, with owner team, status and diagrams; the current ring; and a suggested action.
- **The suggested action** is written by Claude when `ANTHROPIC_API_KEY` (or `RADAR_JUDGE=bedrock`) is set, and must cite only the events it was given; otherwise, or if its answer doesn't check out, a standard one for that kind of news. `--no-model` always uses the standard one.
- **Nothing is raised twice.** `Tech Radar/Alerts/Ledger` lists every event raised per landscape, so the cron on a throwaway disk doesn't repeat itself; delete a line to raise it again.
- **Watch never changes Floe.** Each alert has two boxes: **Approve: record a decision in Floe** (a proposed decision linked to the affected objects) and **Approve: add to the next radar review** (an entry in the technology's note that the next review reads). `bun run scout apply "<alert note>"` acts on the ticked ones, once.

### On a schedule

**Reviews run on the Claude subscription, by hand, since 2026-11-11.** In Claude Code, the `radar-review` skill gathers the briefings, judges them in the session (in parallel subagents when there are many) and runs `review --judgements`, borrowing the Railway `radar-scout` service's variables with `railway run -s radar-scout --`. That service no longer has a schedule; its start command only prints a note, and it exists to hold the Floe, Longview, Commonplace and pages settings. The `radar-scout-watch` cron still runs `watch` every Friday at 07:30 UTC over the last eight days, with `--no-model`, so it never calls Claude: code decides what counts and the suggested action is the standard one. `bun run rerun` puts a new Commonplace token on both services. Neither runs `apply`: approving stays a person's job. (It ran on Render until 2026-11-07, and the review cron judged over the Claude API through a LiteLLM gateway until 2026-11-11.)

### Radar pages

With `RADAR_PAGES_REPO`, `RADAR_PAGES_URL` and `GITHUB_TOKEN` set, a review (not a `--dry-run`) publishes its radar page to the `pages` branch of this repo through GitHub's API: one file per review (`2026-10-26-ai-assistant-platform-radar-demo.html`), `index.html` (a copy of the latest) and `radars.json`, an index of every published radar. Each page reads the index to offer every version by date, and a search that shows a technology's ring in each radar, linking straight to it. Under each technology, **Why** opens the reasoning, confidence, what to watch for and every cited source (with date, kind and Longview significance); sources from a dossier come without links, so the review looks each one up in Longview first. The radar itself is explorable: hovering or tabbing to a blip shows its call and lights up its entry in the lists (and the other way round), clicking it opens its Why, the legend switches each kind of change on and off, and a section's name shows only that section (five sections: models, frameworks, standards, platforms, tools & techniques). Beside the radar, an at-a-glance panel lists the changes awaiting approval; below it, one equal-sized card per section shows how its technologies spread across the rings. The radar animates in (rings grow, blips pop, moved blips travel from their old ring, new entries pulse, a slow sweep turns), unless the reader prefers reduced motion; a button pauses it. A technology already on the radar stays drawn in its ring even when Longview has nothing new on it. Every page links `how-it-works.html`, which explains the data sources, the method, the checks and the limits. `radar-scout-pages`, a Railway service that serves the branch as a static site and redeploys on each push to it, and the review note carries its address as `radar_page` and as a link at the top. The token should be fine-grained, for this repo only, with Contents: read and write. The site is public (not indexed), so publish only the demo landscape there, never an employer one.

Each page and review note also has a **Retire** section: what is in the retire ring after the review, and which objects still use each one, as a list of migrations to plan.

## Layout

| File | What it does |
|---|---|
| `src/mcp.ts` | Minimal MCP client over Streamable HTTP (JSON or SSE replies) |
| `src/floe.ts` | Reads the model and technology usage; sets rings; creates decisions |
| `src/longview.ts` | Dossiers and searches, the `EvidenceLog` of every event seen, and the whole-word relevance filter |
| `src/judge.ts` | The judge's instructions and briefing; `ClaudeJudge` (Claude API or Bedrock) and `FiledJudge` (judgements file) |
| `src/validate.ts` | The checks that turn an assessment into a proposal |
| `src/notes.ts` | The review note, technology notes, and the Approve-line parser |
| `src/review.ts` / `src/apply.ts` | The two halves of the loop |
| `src/watch.ts` | The weekly watch: triage, alert notes, the ledger, and applying an alert's ticks |
| `src/report.ts` | The one-file HTML radar, the radar image for notes, and the retire list |
| `src/pages.ts` | Publishes radar pages to the `pages` branch for the static site |
| `src/method.ts` | "How this radar works", the page every radar links to: data sources, method, checks and limits |

`bun run secrets` copies the Floe, Longview and Commonplace tokens to the clipboard as a `.env` block for a cron (from the environment or the `RADAR_MCP_CONFIG` file; nothing is printed unless you pass `--print`).

`bun run typecheck && bun test` checks it all, including the whole review → tick → apply loop against fakes.

## Licence

MIT. See [LICENSE](LICENSE).
