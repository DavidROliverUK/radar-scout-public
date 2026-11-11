#!/usr/bin/env bun
/*
 * Puts a new DO Notes (Commonplace) token on both Railway services. Reviews themselves run on the
 * Claude subscription now (the radar-review skill), borrowing these services' settings with
 * `railway run`; the radar-scout service no longer has a schedule or runs a review.
 *
 *   1. In DO Notes, make a new MCP token and copy it.
 *   2. bun scripts/rerun-review.ts
 *
 * The token is read from the clipboard (never printed), checked against DO Notes first,
 * set as COMMONPLACE_TOKEN on radar-scout and radar-scout-watch, and the clipboard is
 * cleared, and the script waits for radar-scout to redeploy with it.
 *
 *   --watch        also run the (model-free) watch afterwards
 *
 * Needs the Railway CLI logged in. It never runs `apply`: approving stays a person's job.
 */
import { spawnSync } from "node:child_process";

const REVIEW = "radar-scout";
const WATCH = "radar-scout-watch";
const PROJECT = "radar-scout";
const ENV = "production";
const args = new Set(process.argv.slice(2));

function railway(cmd: string[], input?: string): string {
  const r = spawnSync("railway", [...cmd, "-p", PROJECT, "-e", ENV], { input, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`railway ${cmd.slice(0, 2).join(" ")} failed: ${(r.stderr || r.stdout).trim()}`);
  return r.stdout;
}
const json = <T>(cmd: string[]): T => JSON.parse(railway([...cmd, "--json"])) as T;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Deployment = { id: string; status: string; createdAt: string };
type Run = { id: string; deploymentId: string; status: string; createdAt: string; completedAt?: string };
const PENDING = new Set(["QUEUED", "WAITING", "INITIALIZING", "BUILDING", "DEPLOYING", "RUNNING", "ACTIVE"]);

async function waitFor<T>(what: string, check: () => T | undefined, minutes: number): Promise<T> {
  const until = Date.now() + minutes * 60_000;
  process.stdout.write(`${what}`);
  while (Date.now() < until) {
    const got = check();
    if (got !== undefined) {
      process.stdout.write(" done\n");
      return got;
    }
    process.stdout.write(".");
    await sleep(15_000);
  }
  throw new Error(`\nGave up waiting after ${minutes} minutes: ${what}`);
}

/** The token in whatever was copied: a bare token, "Bearer …", a KEY=value line or a whole snippet. */
function findToken(text: string): string | undefined {
  const cpm = text.match(/\bcpm_[A-Za-z0-9_\-.]+/);
  if (cpm) return cpm[0];
  const bare = text.trim().replace(/^(Bearer\s+|COMMONPLACE_TOKEN=)/i, "").replace(/^["']|["']$/g, "");
  return bare && !/\s/.test(bare) ? bare : undefined;
}

/** Ask for the token in the terminal without echoing it. */
function ask(): string {
  console.log("The clipboard doesn't hold a token.");
  const r = spawnSync("bash", ["-c", 'read -rs -p "Paste the new DO Notes MCP token (hidden), then Enter: " t </dev/tty; echo >&2; printf %s "$t"'], {
    stdio: ["inherit", "pipe", "inherit"],
    encoding: "utf8",
  });
  return r.stdout ?? "";
}

async function setToken() {
  const token = findToken(spawnSync("pbpaste", { encoding: "utf8" }).stdout) ?? findToken(ask());
  if (!token) throw new Error("No token found. Copy the new DO Notes MCP token (it starts cpm_), then run this again.");

  const vars = json<Record<string, string>>(["variable", "list", "-s", REVIEW]);
  const url = vars.COMMONPLACE_MCP_URL;
  if (!url) throw new Error(`${REVIEW} has no COMMONPLACE_MCP_URL variable`);

  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "radar-scout-rerun", version: "1" } } }),
  });
  if (!res.ok) throw new Error(`DO Notes turned the token down (${res.status}). Nothing was changed.`);
  console.log(`Token accepted by DO Notes (${token.slice(0, 4)}…, ${token.length} characters).`);

  const before = json<Deployment[]>(["deployment", "list", "-s", REVIEW, "--limit", "1"])[0]?.id;
  railway(["variable", "set", "COMMONPLACE_TOKEN", "--stdin", "-s", WATCH], token);
  railway(["variable", "set", "COMMONPLACE_TOKEN", "--stdin", "-s", REVIEW], token);
  spawnSync("pbcopy", { input: "" });
  console.log(`Set COMMONPLACE_TOKEN on ${REVIEW} and ${WATCH}; clipboard cleared.`);

  await waitFor(`Waiting for ${REVIEW} to redeploy`, () => {
    const d = json<Deployment[]>(["deployment", "list", "-s", REVIEW, "--limit", "1"])[0];
    if (!d || d.id === before || PENDING.has(d.status)) return undefined;
    if (d.status === "FAILED") throw new Error(`\nThe redeploy failed: railway logs -s ${REVIEW} --deployment ${d.id}`);
    return d;
  }, 10);
}

async function run(service: string, minutes: number): Promise<boolean> {
  const started = Date.now() - 5_000;
  railway(["cron", "run", "-s", service, "--yes"]);
  const r = await waitFor(`Running ${service}`, () => {
    const latest = json<Run[]>(["cron", "list", "-s", service, "--limit", "1"])[0];
    if (!latest || Date.parse(latest.createdAt) < started || PENDING.has(latest.status)) return undefined;
    return latest;
  }, minutes);
  console.log(`${service}: ${r.status}`);
  const logs = spawnSync("railway", ["logs", "-s", service, "-p", PROJECT, "-e", ENV, "--since", r.createdAt, "--until", r.completedAt ?? new Date().toISOString()], { encoding: "utf8" });
  console.log(logs.stdout.trim().split("\n").slice(-30).join("\n"), "\n");
  return r.status === "EXITED" || r.status === "SUCCESS";
}

await setToken();
let ok = true;
if (args.has("--watch")) ok = await run(WATCH, 20);
console.log(ok ? "Done. To review the radar, ask Claude Code to run the radar-review skill (it judges on the subscription)." : "Something failed; see the log above.");
process.exit(ok ? 0 : 1);
