import type { Service } from "./config.ts";

/*
 * A small MCP client over Streamable HTTP: initialize once, then tools/call. Enough for
 * calling the tools of Floe, Longview and Commonplace from code; it answers JSON or SSE
 * responses and keeps the session id the server hands out.
 */

const PROTOCOL_VERSION = "2025-06-18";

export class McpError extends Error {}

interface RpcResponse {
  id?: number;
  result?: unknown;
  error?: { code: number; message: string };
}

interface ToolResult {
  content?: { type: string; text?: string }[];
  structuredContent?: unknown;
  isError?: boolean;
}

export class McpClient {
  private session: string | undefined;
  private ready: Promise<void> | undefined;
  private nextId = 1;

  constructor(
    private readonly service: Service,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  /** Calls a tool and returns its result: structured content, else the text parsed as JSON, else the text. */
  async call<T = unknown>(tool: string, args: Record<string, unknown> = {}): Promise<T> {
    await this.connect();
    const result = (await this.rpc("tools/call", { name: tool, arguments: args })) as ToolResult;
    const text = (result.content ?? []).flatMap((c) => (c.type === "text" && c.text ? [c.text] : [])).join("\n");
    if (result.isError) throw new McpError(`${tool}: ${text || "failed"}`);
    if (result.structuredContent !== undefined) return result.structuredContent as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      return text as T;
    }
  }

  private connect(): Promise<void> {
    this.ready ??= (async () => {
      await this.rpc("initialize", {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "radar-scout", version: "0.1.0" },
      });
      await this.post({ jsonrpc: "2.0", method: "notifications/initialized" });
    })();
    return this.ready;
  }

  private async rpc(method: string, params: unknown): Promise<unknown> {
    const id = this.nextId++;
    const res = await this.post({ jsonrpc: "2.0", id, method, params });
    const message = await readResponse(res, id);
    if (message.error) throw new McpError(`${method}: ${message.error.message}`);
    return message.result;
  }

  private async post(body: object): Promise<Response> {
    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: this.service.auth,
      "mcp-protocol-version": PROTOCOL_VERSION,
    };
    if (this.session) headers["mcp-session-id"] = this.session;
    const res = await this.fetchImpl(this.service.mcpUrl, { method: "POST", headers, body: JSON.stringify(body) });
    if (!res.ok && res.status !== 202) throw new McpError(`${new URL(this.service.mcpUrl).host} answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
    this.session = res.headers.get("mcp-session-id") ?? this.session;
    return res;
  }
}

/** Reads the JSON-RPC reply with this id from a JSON or an SSE body. */
export async function readResponse(res: Response, id: number): Promise<RpcResponse> {
  const type = res.headers.get("content-type") ?? "";
  const body = await res.text();
  if (!type.includes("text/event-stream")) return JSON.parse(body) as RpcResponse;
  for (const event of body.split(/\r?\n\r?\n/)) {
    const data = event
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n");
    if (!data) continue;
    const message = JSON.parse(data) as RpcResponse;
    if (message.id === id) return message;
  }
  throw new McpError(`No reply to request ${id} in the event stream`);
}
