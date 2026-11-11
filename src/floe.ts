import type { Config } from "./config.ts";

/*
 * Floe over its REST API (same token as its MCP server): read a landscape's model, place a
 * technology in a ring, and record the decision. Floe stores only the ring; the reasoning
 * lives in Commonplace and the decision record links to it.
 */

export const RINGS = ["adopt", "trial", "assess", "hold", "retire"] as const;
export type Ring = (typeof RINGS)[number];

export interface FloeObject {
  id: string;
  name: string;
  type: string;
  parentId: string | null;
  technologies: string[];
  status: string;
  external: boolean;
  description: string;
  owner?: string | null;
}

export interface FloeModel {
  landscape: { id: string; name: string; description: string; radar: { technology: string; ring: Ring }[] };
  objects: FloeObject[];
  guidanceRatings: { technology: string; ring: Ring; name: string; note: string | null }[];
  decisions: { id: string; number: number; title: string; status: string }[];
  /** Which objects appear on each diagram (not where). */
  diagrams?: { id: string; name: string; objectIds: string[] }[];
  role: string;
}

/** One technology as the landscape uses it. */
export interface TechnologyInUse {
  name: string;
  ring: Ring | null;
  /** A ring the security guidance pack sets; it overrides the landscape's own rating in Floe. */
  guidance: { ring: Ring; note: string | null } | null;
  usedBy: { id: string; path: string; type: string; status: string }[];
}

export function technologiesInUse(model: FloeModel): TechnologyInUse[] {
  const byId = new Map(model.objects.map((o) => [o.id, o]));
  const path = (o: FloeObject): string => {
    const parent = o.parentId ? byId.get(o.parentId) : undefined;
    return parent ? `${path(parent)}/${o.name}` : o.name;
  };
  const techs = new Map<string, TechnologyInUse>();
  const key = (s: string) => s.trim().toLowerCase();
  for (const o of model.objects) {
    for (const t of o.technologies) {
      if (!t.trim()) continue;
      const entry = techs.get(key(t)) ?? { name: t.trim(), ring: null, guidance: null, usedBy: [] };
      entry.usedBy.push({ id: o.id, path: path(o), type: o.type, status: o.status });
      techs.set(key(t), entry);
    }
  }
  // Radar entries for technologies nothing uses any more still matter: they may need retiring.
  for (const r of model.landscape.radar) {
    const entry = techs.get(key(r.technology)) ?? { name: r.technology, ring: null, guidance: null, usedBy: [] };
    entry.ring = r.ring;
    techs.set(key(r.technology), entry);
  }
  for (const g of model.guidanceRatings) {
    const entry = techs.get(key(g.technology));
    if (entry) entry.guidance = { ring: g.ring, note: g.note };
  }
  return [...techs.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export class Floe {
  constructor(
    private readonly cfg: Config["floe"],
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  /** The landscape's page in the Floe web app. */
  landscapeUrl(id: string): string {
    return `${this.cfg.apiUrl.replace(/\/api\/?$/, "")}/#/l/${id}`;
  }

  async landscapes(): Promise<{ id: string; name: string }[]> {
    return this.request("GET", "/landscapes");
  }

  /** Finds a landscape by id or (case-insensitive) name. */
  async resolve(ref: string): Promise<{ id: string; name: string }> {
    const all = await this.landscapes();
    const hits = all.filter((l) => l.id === ref || l.name.toLowerCase() === ref.toLowerCase());
    if (hits.length === 1) return hits[0]!;
    if (hits.length > 1) throw new Error(`"${ref}" matches ${hits.length} landscapes; use its id (radar-scout landscapes)`);
    throw new Error(`No landscape called "${ref}" (radar-scout landscapes lists them)`);
  }

  async model(landscapeId: string): Promise<FloeModel> {
    return this.request("GET", `/landscapes/${landscapeId}`);
  }

  async rate(landscapeId: string, technology: string, ring: Ring | null): Promise<void> {
    await this.request("PUT", `/landscapes/${landscapeId}/radar`, { technology, ring });
  }

  async createDecision(
    landscapeId: string,
    d: { title: string; body: string; status: "proposed" | "accepted"; date: string; objectIds: string[] },
  ): Promise<{ id: string; number: number }> {
    return this.request("POST", `/landscapes/${landscapeId}/decisions`, d);
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.fetchImpl(`${this.cfg.apiUrl}${path}`, {
      method,
      headers: { authorization: this.cfg.auth, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error(`Floe ${method} ${path} answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return (res.status === 204 ? undefined : await res.json()) as T;
  }
}
