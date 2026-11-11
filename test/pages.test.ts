import { describe, expect, test } from "bun:test";
import type { ReviewMeta } from "../src/notes.ts";
import { reviewNote } from "../src/notes.ts";
import { Pages, pageName, pagesConfig } from "../src/pages.ts";
import { indexEntry, radarHtml, type RadarIndexEntry } from "../src/report.ts";
import type { Proposal } from "../src/validate.ts";

const meta: ReviewMeta = { landscape: "Demo", landscapeId: "L1", floeUrl: "https://floe.test/#/l/L1", date: "2026-10-26", model: "claude-opus-5-5", usage: { input: 0, output: 0, cacheRead: 0 } };

const proposal = (p: Partial<Proposal> & Pick<Proposal, "technology">): Proposal => ({
  current: "adopt",
  proposed: "adopt",
  change: "keep",
  flags: [],
  quadrant: "models",
  confidence: "medium",
  headline: `${p.technology} headline`,
  rationale: "",
  watch: "",
  citations: [],
  wanted: null,
  usedBy: [],
  searches: [],
  ...p,
});

const PROPOSALS = [
  proposal({ technology: "GPT-4o", current: "hold", proposed: "retire", change: "move", usedBy: [{ id: "o2", path: "FAQ bot", type: "app", status: "deprecated" }, { id: "o9", path: "Old tool", type: "app", status: "removed" }] }),
  proposal({ technology: "Claude 3 Haiku", current: "retire", proposed: "retire", change: "keep" }),
  proposal({ technology: "Claude Sonnet 5.5" }),
];

describe("retire section", () => {
  test("the page lists what is retiring and what still uses it", () => {
    const html = radarHtml(meta, PROPOSALS);
    const start = html.indexOf('<div class="retire">');
    const section = html.slice(start, html.indexOf("</ul></div>", start));
    expect(section).toContain("Retire: move off these");
    expect(section).toContain("GPT-4o");
    expect(section).toContain("Still used by 1: <span class=\"use\">FAQ bot");
    expect(section).not.toContain("Old tool"); // removed objects don't count
    expect(section).toContain("Claude 3 Haiku</strong> <span class=\"move\">stays in retire");
    expect(section).toContain("take it off the radar");
    expect(section).not.toContain("Claude Sonnet 5.5");
  });

  test("the note has a Retire list, and links the page when there is one", () => {
    const note = reviewNote({ ...meta, radarUrl: "https://pages.test/2026-10-26-demo.html" }, PROPOSALS, "Tech Radar", 0);
    expect(note).toContain("## Retire");
    expect(note).toContain("- **GPT-4o**: Hold → **Retire** (proposed); still used by FAQ bot (app, deprecated).");
    expect(note).toContain("- **Claude 3 Haiku**: stays in retire; nothing uses it any more: take it off the radar.");
    expect(note).toContain("radar_page: https://pages.test/2026-10-26-demo.html\ntags:");
    const link = "**Radar page:** [https://pages.test/2026-10-26-demo.html](https://pages.test/2026-10-26-demo.html), with each technology's reasons and sources ([how this radar works](https://pages.test/how-it-works.html)).";
    expect(note).toContain(link);
    expect(note.indexOf(link)).toBeLessThan(note.indexOf("## Radar")); // near the top, not below the picture
    expect(reviewNote(meta, PROPOSALS, "Tech Radar", 0)).not.toContain("radar_page");
    expect(reviewNote(meta, [PROPOSALS[2]!], "Tech Radar", 0)).not.toContain("## Retire");
  });
});

describe("why each call was made", () => {
  test("a source with missing fields (as Longview can return) still draws the page", () => {
    const cited = proposal({
      technology: "A2A",
      current: "assess",
      proposed: "trial",
      change: "move",
      citations: [{ id: 12, date: null, kind: null, title: null, summary: "", url: "https://x/12", significance: 0.4, why: null } as any],
    });
    const html = radarHtml(meta, [cited]);
    expect(html).toContain('<a href="https://x/12" rel="noopener"></a>');
  });

  test("each technology folds away its reasoning, sources and flags", () => {
    const cited = proposal({
      technology: "LangChain",
      current: "adopt",
      proposed: "hold",
      change: "move",
      flags: ["big-move"],
      rationale: "Agents moved to LangGraph.",
      watch: "The next major release",
      citations: [{ id: 11, date: "2026-09-01", kind: "release", title: "LangChain moves agents to <LangGraph>", summary: "", url: "https://x/11", significance: 0.61, why: "the move itself" }],
    });
    const kept = proposal({ technology: "Pinecone", wanted: "hold", flags: ["evidence-missing"] });
    const html = radarHtml(meta, [cited, kept]);
    expect(html).toContain("<summary>Why · 1 source · medium confidence</summary><p>Agents moved to LangGraph.</p>");
    expect(html).toContain('<a href="https://x/11" rel="noopener">LangChain moves agents to &lt;LangGraph&gt;</a> <span class="meta">2026-09-01 · release · significance 0.61</span><br>the move itself');
    expect(html).toContain("Moves two or more rings: worth discussing");
    expect(html).toContain("The judge's first instinct was <b>hold</b>; the checks kept it in adopt.");
    expect(html).toContain("No sources cited: keeping a ring needs none.");
    expect(html).toContain("· 1 source cited ·");
  });
});

describe("publishing pages", () => {
  test("config needs all three settings, or none", () => {
    expect(pagesConfig({})).toBeNull();
    expect(() => pagesConfig({ GITHUB_TOKEN: "t" })).toThrow("RADAR_PAGES_REPO");
    expect(pagesConfig({ GITHUB_TOKEN: "t", RADAR_PAGES_REPO: "me/repo", RADAR_PAGES_URL: "https://x.test/" })).toEqual({ repo: "me/repo", branch: "pages", token: "t", siteUrl: "https://x.test" });
  });

  test("page names come from the note title", () => {
    expect(pageName("2026-10-26 AI Assistant Platform (radar demo) (2)")).toBe("2026-10-26-ai-assistant-platform-radar-demo-2.html");
  });

  test("writes the page, adds it to radars.json and makes it the index, with the token only in a header", async () => {
    const old = { file: "2026-10-19-demo.html", date: "2026-10-19", landscape: "Demo", changes: 1, entries: [{ technology: "GPT-4o", quadrant: "models", ring: "hold", from: "adopt", kind: "out" }] };
    const files = new Map<string, { content: string; sha: string }>([
      ["2026-10-19-demo.html", { content: "old", sha: "s1" }],
      ["radars.json", { content: JSON.stringify([old]), sha: "s2" }],
      ["index.html", { content: "old", sha: "s3" }],
    ]);
    const calls: { method: string; url: string; auth: string | null }[] = [];
    const http = async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ method, url, auth: new Headers(init?.headers).get("authorization") });
      const path = decodeURIComponent(new URL(url).pathname.replace("/repos/me/repo/contents/", ""));
      if (method === "GET") {
        const f = files.get(path);
        return f ? Response.json({ sha: f.sha, content: Buffer.from(f.content).toString("base64") }) : new Response("", { status: 404 });
      }
      const body = JSON.parse(String(init!.body)) as { content: string; sha?: string; branch: string };
      expect(body.branch).toBe("pages");
      expect(body.sha).toBe(files.get(path)?.sha);
      files.set(path, { content: Buffer.from(body.content, "base64").toString(), sha: "new" });
      return Response.json({});
    };
    const pages = new Pages({ repo: "me/repo", branch: "pages", token: "secret", siteUrl: "https://x.test" }, http);

    const file = pageName("2026-10-26 Demo");
    const html = radarHtml(meta, PROPOSALS, file);
    expect(html).toContain('data-file="2026-10-26-demo.html"');
    expect(html).toContain('id="t-gpt-4o"');
    const url = await pages.publish("2026-10-26 Demo", html, indexEntry(meta, PROPOSALS, file));
    expect(url).toBe("https://x.test/2026-10-26-demo.html");
    expect(files.get("index.html")!.content).toBe(html);
    expect(files.get("how-it-works.html")!.content).toContain("<h1>How this radar works</h1>");
    expect(html).toContain('<a href="how-it-works.html">How this radar works</a>');
    const index = JSON.parse(files.get("radars.json")!.content) as RadarIndexEntry[];
    expect(index.map((r) => r.file)).toEqual(["2026-10-26-demo.html", "2026-10-19-demo.html"]);
    expect(index[0]!.entries.find((e) => e.technology === "GPT-4o")).toEqual({ technology: "GPT-4o", quadrant: "models", ring: "retire", from: "hold", kind: "out" });
    expect(calls.every((c) => c.auth === "Bearer secret" && !c.url.includes("secret"))).toBe(true);

    // Publishing the same review again replaces its entry rather than adding another.
    await pages.publish("2026-10-26 Demo", html, indexEntry(meta, PROPOSALS, file));
    expect((JSON.parse(files.get("radars.json")!.content) as RadarIndexEntry[]).length).toBe(2);
  });

  test("the radar is explorable: blips are keyboard buttons tied to their list entries, and the legend filters", () => {
    const html = radarHtml(meta, PROPOSALS);
    expect(html).toContain('<g class="blip out" data-t="t-gpt-4o" data-kind="out" data-q="0" data-name="GPT-4o" data-move="hold → retire"');
    expect(html).toContain('tabindex="0" role="button" aria-label="3. GPT-4o: hold → retire. GPT-4o headline"');
    expect(html).toContain('<li value="3" id="t-gpt-4o" data-kind="out" style="--k:');
    expect(html).toContain('<button type="button" class="key" data-kind="out" aria-pressed="true"');
    expect(html).not.toContain('data-kind="in" aria-pressed'); // no button for a kind with nothing in it
    expect(html).toContain('class="quad-label" data-q="0" tabindex="0" role="button"');
    expect(html).toContain('<div class="tip" id="tip" role="tooltip" hidden></div>');
    expect(html).toContain(`document.querySelector(".radar")`);
  });

  test("a page opened without a site address has no history script", () => {
    expect(radarHtml(meta, PROPOSALS)).not.toContain("radars.json");
  });
});
