#!/usr/bin/env bun
/*
 * Finds the Floe, Longview and Commonplace tokens radar-scout uses (env vars, else the MCP
 * servers in the RADAR_MCP_CONFIG file) and copies them to the clipboard as a
 * .env block, ready to paste into a host's variables (Railway: the service → Variables → Raw Editor).
 *
 *   bun scripts/secrets.ts            copy to the clipboard, print only the names
 *   bun scripts/secrets.ts --print    print the block instead (it lands in scrollback)
 *
 * ANTHROPIC_API_KEY is included only when it is set in the environment.
 */
import { spawnSync } from "node:child_process";
import { loadConfig } from "../src/config.ts";

const cfg = loadConfig();
const token = (auth: string) => auth.replace(/^Bearer\s+/i, "");

const secrets: [string, string][] = [
  ["FLOE_TOKEN", token(cfg.floe.auth)],
  ["LONGVIEW_TOKEN", token(cfg.longview.auth)],
  ["COMMONPLACE_TOKEN", token(cfg.commonplace.auth)],
];
if (process.env.ANTHROPIC_API_KEY) secrets.push(["ANTHROPIC_API_KEY", process.env.ANTHROPIC_API_KEY]);

const block = `${secrets.map(([k, v]) => `${k}=${v}`).join("\n")}\n`;
const masked = secrets.map(([k, v]) => `  ${k}  (${v.slice(0, 4)}…, ${v.length} characters)`).join("\n");

if (process.argv.includes("--print")) {
  process.stdout.write(block);
} else {
  const copied = spawnSync("pbcopy", { input: block });
  if (copied.status !== 0) throw new Error("pbcopy failed; run with --print instead");
  console.log(`Copied to the clipboard:\n${masked}`);
  console.log("\nPaste it into each cron's variables (Railway: Variables → Raw Editor), then deploy.");
}
if (!process.env.ANTHROPIC_API_KEY) console.log("ANTHROPIC_API_KEY isn't set here: add it by hand (a gateway key with ANTHROPIC_BASE_URL, or one from console.anthropic.com).");
