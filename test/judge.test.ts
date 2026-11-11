import { describe, expect, test } from "bun:test";
import type Anthropic from "@anthropic-ai/sdk";
import { AnthropicBedrockMantle } from "@anthropic-ai/bedrock-sdk";
import { judgeSettings } from "../src/config.ts";
import { ClaudeJudge, judgeClient, type JudgeInput, type MessagesClient } from "../src/judge.ts";
import { type Evidence, EvidenceLog, type Longview } from "../src/longview.ts";
import { costUsd } from "../src/notes.ts";

/*
 * The judge's conversation loop against a fake Messages client, on both platforms: one search,
 * then submit_assessment. No network calls.
 */

const EVENT: Evidence = { id: 7, date: "2026-09-01", kind: "release", title: "LangChain moves agents to LangGraph", summary: "", url: null, significance: 0.6 };

const longview = {
  search: async (_: string, log: EvidenceLog) => [log.add(EVENT)],
  dossier: async () => ({ found: false, name: "", kind: null, history: "", mentions30d: null }),
} as unknown as Longview;

const input: JudgeInput = {
  tech: { name: "LangChain", ring: "adopt", guidance: null, usedBy: [] },
  landscape: { name: "Demo", description: "" },
  dossier: { found: false, name: "LangChain", kind: null, history: "", mentions30d: null },
  evidence: [],
  history: "",
  today: "2026-10-25",
};

function fakeClient() {
  const sent: Anthropic.Beta.MessageCreateParamsNonStreaming[] = [];
  const usage = { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 50, cache_creation_input_tokens: 0 };
  const replies = [
    { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "search_longview", input: { query: "LangChain deprecation" } }], usage },
    {
      stop_reason: "tool_use",
      content: [
        {
          type: "tool_use",
          id: "t2",
          name: "submit_assessment",
          input: { relevant: true, quadrant: "frameworks", ring: "hold", confidence: "medium", headline: "Hold", rationale: "Because.", citations: [{ eventId: 7, why: "moves on" }], watch: "Next release" },
        },
      ],
      usage,
    },
  ];
  const client: MessagesClient = {
    beta: {
      messages: {
        create: async (body) => {
          sent.push(structuredClone(body));
          return replies[sent.length - 1] as unknown as Anthropic.Beta.BetaMessage;
        },
      },
    },
  };
  return { client, sent };
}

describe("judge platforms", () => {
  test("RADAR_JUDGE=bedrock picks Bedrock with an anthropic.-prefixed model", () => {
    expect(judgeSettings(undefined, {})).toEqual({ judge: "api", model: "claude-opus-5-5" });
    expect(judgeSettings("bedrock", {})).toEqual({ judge: "bedrock", model: "anthropic.claude-opus-5-5" });
    expect(judgeSettings("bedrock", { RADAR_BEDROCK_MODEL: "anthropic.claude-sonnet-5-5" }).model).toBe("anthropic.claude-sonnet-5-5");
    expect(() => judgeSettings("openai", {})).toThrow('must be "api" or "bedrock"');
    expect(judgeClient("bedrock", "eu-west-2")).toBeInstanceOf(AnthropicBedrockMantle);
    expect(costUsd("anthropic.claude-opus-5-5", { input: 1_000_000, output: 0, cacheRead: 0 })).toBe(4);
  });

  test("the loop runs on Bedrock without the API-only fallback", async () => {
    const { client, sent } = fakeClient();
    const judge = new ClaudeJudge(longview, "anthropic.claude-opus-5-5", client, "bedrock");
    const log = new EvidenceLog();
    const j = await judge.assess(input, log);

    expect(j.assessment.ring).toBe("hold");
    expect(j.searches).toEqual(["LangChain deprecation"]);
    expect(log.get(7)?.title).toBe(EVENT.title);
    expect(j.usage).toEqual({ input: 300, output: 40, cacheRead: 100 });
    expect(sent).toHaveLength(2);
    for (const body of sent) {
      expect(body.model).toBe("anthropic.claude-opus-5-5");
      expect(body).not.toHaveProperty("fallbacks");
      expect(body).not.toHaveProperty("betas");
      expect(body.thinking).toEqual({ type: "adaptive" });
    }
    const results = sent[1]!.messages.at(-1)!.content as Anthropic.Beta.BetaToolResultBlockParam[];
    expect(String(results[0]!.content)).toContain("[event:7]");
  });

  test("the Claude API keeps the server-side fallback", async () => {
    const { client, sent } = fakeClient();
    await new ClaudeJudge(longview, "claude-opus-5-5", client).assess(input, new EvidenceLog());
    expect(sent[0]).toMatchObject({ model: "claude-opus-5-5", fallbacks: "default", betas: ["server-side-fallback-2026-07-01"] });
  });
});
