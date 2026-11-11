import type { McpClient } from "./mcp.ts";

/*
 * Evidence from Longview. Every event the agent sees passes through an EvidenceLog, so the
 * citation check afterwards can tell a real event id from an invented one.
 */

export interface Evidence {
  id: number;
  date: string;
  kind: string;
  title: string;
  summary: string;
  url: string | null;
  significance: number | null;
}

export interface Dossier {
  found: boolean;
  name: string;
  kind: string | null;
  history: string;
  mentions30d: number | null;
}

interface SearchEvent {
  id: number;
  title: string;
  event_type: string;
  first_seen: string;
  summary?: string;
  ranked_significance?: number;
  significance?: number;
  items?: { title: string; url: string }[];
}

interface DossierResult {
  found: boolean;
  name?: string;
  kind?: string;
  dossier?: string;
  recentEvents?: { id: number; title: string; event_type: string; first_seen: string; significance: number }[];
  trends?: { metric: string; window: string; value: number; computed_on: string }[];
}

export const EVENT_KINDS = ["release", "result", "funding", "regulation", "incident", "opinion", "guidance", "trend"] as const;

export class EvidenceLog {
  private readonly seen = new Map<number, Evidence>();

  add(e: Evidence): Evidence {
    const known = this.seen.get(e.id);
    // Keep the richer record when the same event arrives from a dossier and a search.
    if (!known || (!known.url && e.url) || (!known.summary && e.summary)) this.seen.set(e.id, e);
    return this.seen.get(e.id)!;
  }

  get(id: number): Evidence | undefined {
    return this.seen.get(id);
  }

  has(id: number): boolean {
    return this.seen.has(id);
  }

  all(): Evidence[] {
    return [...this.seen.values()].sort((a, b) => b.date.localeCompare(a.date));
  }
}

function fromSearch(e: SearchEvent): Evidence {
  return {
    id: e.id,
    date: e.first_seen.slice(0, 10),
    kind: e.event_type,
    title: e.title,
    summary: e.summary ?? "",
    url: e.items?.[0]?.url ?? null,
    significance: e.ranked_significance ?? e.significance ?? null,
  };
}

/** Does this event actually talk about the technology? Longview's search is semantic and returns neighbours too. */
export function mentions(e: Evidence, names: string[]): boolean {
  const text = `${e.title} ${e.summary}`.toLowerCase();
  return names.some((n) => {
    const name = n.toLowerCase().trim();
    if (name.length < 3) return false;
    // Whole-word match, so "Go" never matches "Google" and "A2A" still matches "A2A protocol".
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`).test(text);
  });
}

export class Longview {
  constructor(private readonly mcp: McpClient) {}

  async dossier(entity: string, log: EvidenceLog): Promise<Dossier> {
    const d = await this.mcp.call<DossierResult>("get_entity_dossier", { entity });
    if (!d.found) return { found: false, name: entity, kind: null, history: "", mentions30d: null };
    for (const e of d.recentEvents ?? [])
      log.add({ id: e.id, date: e.first_seen.slice(0, 10), kind: e.event_type, title: e.title, summary: "", url: null, significance: e.significance });
    // History lines look like "- 2025-12-09: Donating the Model Context Protocol … [event:6112]".
    for (const m of (d.dossier ?? "").matchAll(/^- (\d{4}-\d{2}-\d{2}): (.*?)\s*\[event:(\d+)\]/gm))
      if (!log.has(Number(m[3]))) log.add({ id: Number(m[3]), date: m[1]!, kind: "history", title: m[2]!, summary: "", url: null, significance: null });
    const latest30 = (d.trends ?? []).filter((t) => t.metric === "mentions" && t.window === "30d").sort((a, b) => b.computed_on.localeCompare(a.computed_on))[0];
    return { found: true, name: d.name ?? entity, kind: d.kind ?? null, history: d.dossier ?? "", mentions30d: latest30?.value ?? null };
  }

  /**
   * The source link for an event that arrived without one (a dossier lists events by id and title
   * only): search for its title on the day it was first seen, and take that event's first source.
   * Best effort: most turn up this way; the rest stay unlinked.
   */
  async linkFor(e: Evidence): Promise<string | null> {
    const r = await this.mcp.call<{ events?: SearchEvent[] }>("search_intelligence", { query: e.title, date_from: e.date, date_to: e.date, limit: 25 });
    return (r.events ?? []).find((x) => x.id === e.id)?.items?.[0]?.url ?? null;
  }

  /** Searches Longview; with `names`, keeps only events that mention one of them. */
  async search(
    query: string,
    log: EvidenceLog,
    opts: { since?: string; kinds?: string[]; limit?: number; names?: string[] } = {},
  ): Promise<Evidence[]> {
    const args: Record<string, unknown> = { query, limit: opts.limit ?? 25 };
    if (opts.since) args.date_from = opts.since;
    if (opts.kinds?.length) args.kinds = opts.kinds;
    const r = await this.mcp.call<{ events?: SearchEvent[] }>("search_intelligence", args);
    const events = (r.events ?? []).map(fromSearch);
    const kept = opts.names ? events.filter((e) => mentions(e, opts.names!)) : events;
    return kept.map((e) => log.add(e));
  }
}
