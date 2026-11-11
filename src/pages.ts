import { howItWorksHtml } from "./method.ts";
import type { RadarIndexEntry } from "./report.ts";

/*
 * Publishes radar pages to a branch of a GitHub repo, which a Render static site serves. The
 * cron's disk is thrown away after each run, so the branch is where the pages live: one file per
 * review (`2026-10-26-ai-assistant-platform.html`), `index.html` (a copy of the latest), and
 * `radars.json`, the index the pages use for their version picker and history search, and
 * `how-it-works.html`, which explains the method and data sources.
 */

const INDEX = "radars.json";
/** The page every radar links to, explaining the method and the data sources. */
const METHOD = "how-it-works.html";

export interface PagesConfig {
  /** owner/name */
  repo: string;
  branch: string;
  token: string;
  /** The static site's address, e.g. https://radar-scout-pages-production.up.railway.app */
  siteUrl: string;
}

export function pagesConfig(env: Record<string, string | undefined> = process.env): PagesConfig | null {
  const { RADAR_PAGES_REPO: repo, RADAR_PAGES_URL: siteUrl, GITHUB_TOKEN: token } = env;
  if (!repo && !siteUrl && !token) return null;
  if (!repo || !siteUrl || !token) throw new Error("To publish radar pages, set all of RADAR_PAGES_REPO, RADAR_PAGES_URL and GITHUB_TOKEN");
  return { repo, branch: env.RADAR_PAGES_BRANCH || "pages", token, siteUrl: siteUrl.replace(/\/+$/, "") };
}

/** The page's file name, from the review note's title ("2026-10-26 AI Assistant Platform (2)"). */
export const pageName = (title: string) =>
  `${title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")}.html`;

export const pageUrl = (cfg: PagesConfig, title: string) => `${cfg.siteUrl}/${pageName(title)}`;

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export class Pages {
  constructor(
    private readonly cfg: PagesConfig,
    private readonly http: Fetch = fetch,
  ) {}

  private async call(method: string, path: string, body?: unknown): Promise<Response> {
    return this.http(`https://api.github.com/repos/${this.cfg.repo}/contents/${encodeURIComponent(path)}${method === "GET" ? `?ref=${encodeURIComponent(this.cfg.branch)}` : ""}`, {
      method,
      headers: { Authorization: `Bearer ${this.cfg.token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  }

  /** The site's index of published radars (radars.json), newest first; empty before the first. */
  async index(): Promise<RadarIndexEntry[]> {
    const r = await this.call("GET", INDEX);
    if (r.status === 404) return [];
    if (!r.ok) throw new Error(`GitHub: reading ${INDEX} from ${this.cfg.repo}@${this.cfg.branch} failed (${r.status} ${await r.text()})`);
    const { content } = (await r.json()) as { content: string };
    return JSON.parse(Buffer.from(content, "base64").toString("utf8")) as RadarIndexEntry[];
  }

  /** Creates or replaces one file on the branch; an unchanged file is left alone (no empty commit). */
  async put(path: string, content: string, message: string): Promise<void> {
    const existing = await this.call("GET", path);
    const current = existing.ok ? ((await existing.json()) as { sha: string; content?: string }) : undefined;
    if (current?.content && Buffer.from(current.content, "base64").toString("utf8") === content) return;
    const sha = current?.sha;
    const r = await this.call("PUT", path, { message, content: Buffer.from(content).toString("base64"), branch: this.cfg.branch, ...(sha ? { sha } : {}) });
    if (!r.ok) throw new Error(`GitHub: writing ${path} to ${this.cfg.repo}@${this.cfg.branch} failed (${r.status} ${await r.text()})`);
  }

  /**
   * Publishes a review's page, records it in radars.json (replacing an entry for the same file),
   * and makes it index.html too. Pages read radars.json when opened, so every version, old ones
   * included, offers the full history.
   */
  async publish(title: string, html: string, entry: RadarIndexEntry): Promise<string> {
    const name = pageName(title);
    if (entry.file !== name) throw new Error(`The index entry is for ${entry.file}, not ${name}`);
    const index = [entry, ...(await this.index()).filter((e) => e.file !== name)].sort((a, b) => b.date.localeCompare(a.date)); // newest date first; the one just published leads its day
    await this.put(name, html, `Radar page: ${title}`);
    await this.put(INDEX, `${JSON.stringify(index, null, 1)}\n`, `Radar index: ${title}`);
    await this.put("index.html", html, `Latest radar: ${title}`);
    await this.put(METHOD, howItWorksHtml(), "How this radar works");
    return `${this.cfg.siteUrl}/${name}`;
  }
}
