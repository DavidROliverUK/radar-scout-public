import { readFileSync } from "node:fs";

/*
 * Where the three services live and how to reach them. Environment variables win; anything
 * missing falls back to the MCP servers listed in an MCP client's JSON config file
 * (RADAR_MCP_CONFIG, under "mcpServers"), so a laptop that can already talk to Floe, Longview
 * and Commonplace needs no extra setup.
 * Tokens are read at run time and never written anywhere.
 */

export interface Service {
  /** Base URL of the MCP endpoint, e.g. https://floe.example/mcp */
  mcpUrl: string;
  /** The full Authorization header value ("Bearer …"). */
  auth: string;
}

export interface Config {
  floe: Service & { apiUrl: string };
  longview: Service;
  commonplace: Service & { vault: string };
  model: string;
  /** Where the judge runs: the Claude API, or Claude in Amazon Bedrock (RADAR_JUDGE=bedrock). */
  judge: "api" | "bedrock";
  /** Folder in the Commonplace vault that holds reviews and technology notes. */
  folder: string;
}

interface McpEntry {
  url?: string;
  headers?: Record<string, string>;
}

function registeredServers(file: string | undefined): Map<string, McpEntry> {
  const found = new Map<string, McpEntry>();
  if (!file) return found;
  try {
    const raw = JSON.parse(readFileSync(file.replace(/^~(?=\/)/, process.env.HOME ?? "~"), "utf8")) as {
      mcpServers?: Record<string, McpEntry>;
      projects?: Record<string, { mcpServers?: Record<string, McpEntry> }>;
    };
    for (const [name, entry] of Object.entries(raw.mcpServers ?? {})) found.set(name, entry);
    for (const project of Object.values(raw.projects ?? {}))
      for (const [name, entry] of Object.entries(project.mcpServers ?? {})) if (!found.has(name)) found.set(name, entry);
  } catch {
    // No readable config: environment variables only.
  }
  return found;
}

function service(name: string, env: NodeJS.ProcessEnv, registered: Map<string, McpEntry>): Service {
  const prefix = name.toUpperCase();
  const entry = registered.get(name);
  const mcpUrl = env[`${prefix}_MCP_URL`] ?? entry?.url;
  const token = env[`${prefix}_TOKEN`];
  const auth = token ? `Bearer ${token}` : entry?.headers?.Authorization ?? entry?.headers?.authorization;
  if (!mcpUrl || !auth) throw new Error(`Set ${prefix}_MCP_URL and ${prefix}_TOKEN (or list the "${name}" MCP server in the RADAR_MCP_CONFIG file)`);
  return { mcpUrl, auth };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const registered = registeredServers(env.RADAR_MCP_CONFIG);
  const floe = service("floe", env, registered);
  return {
    floe: { ...floe, apiUrl: env.FLOE_API_URL ?? floe.mcpUrl.replace(/\/mcp\/?$/, "/api") },
    longview: service("longview", env, registered),
    commonplace: { ...service("commonplace", env, registered), vault: env.COMMONPLACE_VAULT ?? "" },
    ...judgeSettings(env.RADAR_JUDGE, env),
    folder: env.RADAR_FOLDER ?? "Tech Radar",
  };
}

/** The judge's platform and model. Bedrock model ids carry an "anthropic." prefix. */
export function judgeSettings(judge: string | undefined, env: NodeJS.ProcessEnv = process.env): Pick<Config, "judge" | "model"> {
  const model = env.RADAR_MODEL ?? "claude-opus-5-5";
  if (!judge || judge === "api") return { judge: "api", model };
  if (judge === "bedrock") return { judge: "bedrock", model: env.RADAR_BEDROCK_MODEL ?? `anthropic.${model}` };
  throw new Error(`RADAR_JUDGE (or --judge) must be "api" or "bedrock", not "${judge}"`);
}
