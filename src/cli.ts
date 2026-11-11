#!/usr/bin/env bun
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { apply } from "./apply.ts";
import { judgeSettings, loadConfig } from "./config.ts";
import { Floe } from "./floe.ts";
import { type Assessor, ClaudeJudge, FiledJudge, type FiledJudgement } from "./judge.ts";
import { Longview } from "./longview.ts";
import { McpClient } from "./mcp.ts";
import { CommonplaceNotebook, FolderNotebook, type Notebook } from "./notebook.ts";
import { costUsd } from "./notes.ts";
import { Pages, pageName, pageUrl, pagesConfig } from "./pages.ts";
import { indexEntry, radarHtml } from "./report.ts";
import { gather, review } from "./review.ts";
import { type Advisor, applyAlert, ClaudeAdvisor, DEFAULT_MIN_SIGNIFICANCE, watch } from "./watch.ts";

const HELP = `radar-scout: keeps a Floe landscape's technology radar honest, with evidence from Longview and approval in Commonplace.

  bun run scout landscapes                    List the Floe landscapes you can see
  bun run scout demo                          Create the demo landscape in Floe (demo/ai-assistant-platform.md)
  bun run scout review <landscape>            Review a landscape: proposals go to Commonplace, Floe is not changed
      --only "A,B"                            Only these technologies
      --since YYYY-MM-DD                      Collect events from this date (default: a year ago)
      --dry-run                               Write the notes to ./out/notes instead of Commonplace
      --judgements <file>                     Use judgements made elsewhere instead of calling Claude (see gather)
      --judge api|bedrock                     Call Claude over the Claude API (default) or in Amazon Bedrock
  bun run scout gather <landscape>            Write each technology's briefing to ./out/briefings.json, for an agent
                                              to judge (no API key needed); takes --only and --since
  bun run scout watch <landscape>             Raise an alert note in Commonplace for each serious piece of news (deprecation,
                                              security, breaking change, licence or pricing, outage) about a technology it uses
      --days N                                Look back N days (default 2); or --since YYYY-MM-DD
      --dry-run                               Write the notes to ./out/notes instead of Commonplace
      --no-model                              Use the standard suggested action, even with a model available
  bun run scout apply <review or alert note>  Apply the ticked approvals to Floe and record decisions
      --dry-run                               Say what would change, change nothing
      --local                                 Read the note from ./out/notes (after a dry-run review)
      --no-decisions                          Don't add decision records in Floe

The landscape is a name or an id. The review note is its path in Commonplace, e.g. "Tech Radar/Reviews/2026-10-24 My landscape".
Settings: FLOE_MCP_URL/FLOE_TOKEN, LONGVIEW_MCP_URL/LONGVIEW_TOKEN, COMMONPLACE_MCP_URL/COMMONPLACE_TOKEN, COMMONPLACE_VAULT,
RADAR_FOLDER (default "Tech Radar"), RADAR_ALERT_MIN_SIGNIFICANCE (default ${DEFAULT_MIN_SIGNIFICANCE}), RADAR_MODEL (default claude-opus-5-5), ANTHROPIC_API_KEY. For Bedrock: RADAR_JUDGE=bedrock,
AWS_REGION, AWS credentials from the usual chain, RADAR_BEDROCK_MODEL (default anthropic.<RADAR_MODEL>). MCP servers listed in
the RADAR_MCP_CONFIG file (an MCP client's JSON config) are used when the variables are unset.`;

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Europe/London" });
const yearAgo = () => {
  const d = new Date();
  d.setFullYear(d.getFullYear() - 1);
  return d.toISOString().slice(0, 10);
};

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      "dry-run": { type: "boolean", default: false },
      local: { type: "boolean", default: false },
      only: { type: "string" },
      since: { type: "string" },
      "no-decisions": { type: "boolean", default: false },
      judgements: { type: "string" },
      judge: { type: "string" },
      days: { type: "string" },
      "no-model": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  const [command, ...rest] = positionals;
  const target = rest.join(" ");
  if (!command || values.help) return console.log(HELP);

  const cfg = { ...loadConfig(), ...(values.judge ? judgeSettings(values.judge) : {}) };
  const floe = new Floe(cfg.floe);
  const localNotes = new FolderNotebook(join(process.cwd(), "out", "notes"));
  const notebook = (local: boolean): Notebook => (local ? localNotes : new CommonplaceNotebook(new McpClient(cfg.commonplace), cfg.commonplace.vault || undefined));
  const log = (line: string) => console.log(line);

  switch (command) {
    case "landscapes": {
      for (const l of await floe.landscapes()) console.log(`${l.id}  ${l.name}`);
      return;
    }
    case "demo": {
      const markdown = await readFile(join(import.meta.dir, "..", "demo", "ai-assistant-platform.md"), "utf8");
      const made = await new McpClient(cfg.floe).call<{ id?: string; landscape?: { id: string; name: string } }>("import_markdown", { markdown });
      const id = made.landscape?.id ?? made.id;
      console.log(`Created the demo landscape${id ? `: ${floe.landscapeUrl(id)}` : ""}`);
      return;
    }
    case "gather": {
      if (!target) throw new Error("Which landscape? (radar-scout landscapes lists them)");
      const longview = new Longview(new McpClient(cfg.longview));
      const out = await gather(
        target,
        { floe, longview, notebook: notebook(values["dry-run"]), folder: cfg.folder },
        { today: today(), since: values.since ?? yearAgo(), only: values.only?.split(",").map((s) => s.trim()).filter(Boolean) },
      );
      await mkdir(join(process.cwd(), "out"), { recursive: true });
      const file = join(process.cwd(), "out", "briefings.json");
      await writeFile(file, `${JSON.stringify(out, null, 2)}\n`);
      console.log(`${out.briefings.length} briefings (${out.quiet.length} with nothing in Longview): ${file}`);
      console.log(`Judge each one and write [{ technology, assessment, searches }] to a file, then: bun run scout review "${target}" --judgements <file>`);
      return;
    }
    case "review": {
      if (!target) throw new Error("Which landscape? (radar-scout landscapes lists them)");
      if (!values.judgements && cfg.judge === "api" && !process.env.ANTHROPIC_API_KEY)
        throw new Error("Set ANTHROPIC_API_KEY to judge over the Claude API, RADAR_JUDGE=bedrock to judge in Amazon Bedrock, or use gather and --judgements");
      const longview = new Longview(new McpClient(cfg.longview));
      const judge: Assessor = values.judgements
        ? new FiledJudge(longview, JSON.parse(await readFile(values.judgements, "utf8")) as FiledJudgement[])
        : new ClaudeJudge(longview, cfg.model, undefined, cfg.judge);
      const model = values.judgements ? (process.env.RADAR_JUDGED_BY ?? "an agent") : cfg.model;
      // A dry run publishes nothing, so it doesn't link a page either.
      const pages = values["dry-run"] ? null : pagesConfig();
      const result = await review(
        target,
        { floe, longview, judge, notebook: notebook(values["dry-run"]), folder: cfg.folder, model, log },
        { today: today(), since: values.since ?? yearAgo(), only: values.only?.split(",").map((s) => s.trim()).filter(Boolean), radarUrl: pages ? (title) => pageUrl(pages, title) : undefined },
      );
      await mkdir(join(process.cwd(), "out"), { recursive: true });
      const html = join(process.cwd(), "out", `${result.meta.date} ${result.meta.landscape.replace(/[\\/:]/g, "-")}.html`);
      await writeFile(html, radarHtml(result.meta, result.proposals));
      const changes = result.proposals.filter((p) => p.change === "move" || p.change === "place").length;
      console.log(`\n${changes} change${changes === 1 ? "" : "s"} proposed. Review note: ${notebook(values["dry-run"]).describe(result.notePath)}`);
      console.log(`Radar: ${html}`);
      if (pages) {
        const title = result.notePath.split("/").pop()!;
        const file = pageName(title);
        console.log(`Published: ${await new Pages(pages).publish(title, radarHtml(result.meta, result.proposals, file), indexEntry(result.meta, result.proposals, file))}`);
      }
      if (!values.judgements) console.log(`Cost: about $${costUsd(cfg.model, result.meta.usage).toFixed(2)}${cfg.judge === "bedrock" ? " at Claude API prices (Bedrock bills through AWS; regional endpoints cost 10% more)" : ""}`);
      return;
    }
    case "watch": {
      if (!target) throw new Error("Which landscape? (radar-scout landscapes lists them)");
      const days = Number(values.days ?? 2);
      if (!values.since && !(days > 0)) throw new Error("--days must be a positive number");
      const since = values.since ?? new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
      const canAdvise = !values["no-model"] && (cfg.judge === "bedrock" || !!process.env.ANTHROPIC_API_KEY);
      const advisor: Advisor | undefined = canAdvise ? new ClaudeAdvisor(cfg.model, cfg.judge) : undefined;
      const min = process.env.RADAR_ALERT_MIN_SIGNIFICANCE ? Number(process.env.RADAR_ALERT_MIN_SIGNIFICANCE) : undefined;
      const nb = notebook(values["dry-run"]);
      const result = await watch(target, { floe, longview: new Longview(new McpClient(cfg.longview)), notebook: nb, folder: cfg.folder, advisor, log }, { today: today(), since, minSignificance: min });
      console.log(
        `\n${result.checked} technologies, ${result.seen} events mentioning them since ${since}: ${result.alerts.length} alert${result.alerts.length === 1 ? "" : "s"} raised${result.alreadyRaised ? `, ${result.alreadyRaised} raised before` : ""}.`,
      );
      for (const a of result.alerts) console.log(`  ${nb.describe(a.path)}`);
      return;
    }
    case "apply": {
      if (!target) throw new Error("Which note? Give its path, e.g. \"Tech Radar/Reviews/2026-10-24 My landscape\"");
      const nb = notebook(values.local);
      const note = await nb.read(target);
      if (note && /^type: radar-alert$/m.test(note)) {
        const r = await applyAlert(target, note, { floe, notebook: nb, folder: cfg.folder, log }, { today: today(), dryRun: values["dry-run"] });
        console.log(`${values["dry-run"] ? "Would apply" : "Applied"}: ${[r.decision && "decision", r.review && "next review"].filter(Boolean).join(", ") || "nothing"}; ${r.pending} still unticked.`);
        return;
      }
      const result = await apply(target, { floe, notebook: notebook(values.local), folder: cfg.folder, log }, { today: today(), dryRun: values["dry-run"], decisions: !values["no-decisions"] });
      console.log(`${values["dry-run"] ? "Would apply" : "Applied"} ${values["dry-run"] ? "the ticked approvals" : result.applied.length}; ${result.pending} still unticked.`);
      return;
    }
    default:
      console.log(HELP);
      process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
