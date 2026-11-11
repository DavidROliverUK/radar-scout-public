# radar-scout

Agent that reviews a Floe landscape's technology radar using Longview evidence and records proposals and approvals in Commonplace. See README for the loop.

- bun + TypeScript. Verify with `bun run typecheck && bun test`.
- A review or a watch must never write to Floe; only `apply` does, and only for ticked Approve lines.
- Reviews run only on the Claude subscription, through the `radar-review` skill (`railway run -s radar-scout --` for settings). Never put a schedule or the API judge back on the Railway services without being asked; the watch cron runs with `--no-model`.
- Keep `src/validate.ts` asymmetric: no evidence needed to keep a ring, at least one verified citation to change one. Don't weaken it to get a proposal through.
- Every Longview event a judge may cite must pass through the technology's `EvidenceLog`.
- Claude API code follows the `claude-api` skill: `claude-opus-5-5`, adaptive thinking, `output_config.effort`, `fallbacks: "default"` (Claude API only; Bedrock has no server-side fallback); no forced `tool_choice`. Real (employer) landscapes are judged on Bedrock (`RADAR_JUDGE=bedrock`), never the public API.
- The demo landscape and judgements in `demo/` are fictional. Never put employer data in this repo.
