import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { McpClient } from "./mcp.ts";

/*
 * Where the notes go. Commonplace in real runs; a local folder for dry runs and tests, with
 * the same paths, so a dry run shows exactly what would be written.
 */

export interface Notebook {
  /** The note's Markdown, or null if there's no such note. */
  read(path: string): Promise<string | null>;
  create(path: string, content: string): Promise<void>;
  append(path: string, text: string): Promise<void>;
  /** Replaces text that appears exactly once. */
  replace(path: string, find: string, replace: string): Promise<void>;
  setProperties(path: string, props: Record<string, string | null>): Promise<void>;
  /** Where people open it, for the CLI's output. */
  describe(path: string): string;
}

const md = (path: string) => (path.endsWith(".md") ? path : `${path}.md`);

export class CommonplaceNotebook implements Notebook {
  constructor(
    private readonly mcp: McpClient,
    private readonly vault: string | number | undefined,
  ) {}

  private args(extra: Record<string, unknown>) {
    return this.vault === undefined || this.vault === "" ? extra : { vault: this.vault, ...extra };
  }

  async read(path: string): Promise<string | null> {
    try {
      const note = await this.mcp.call<{ content: string }>("read_note", this.args({ note: md(path) }));
      return note.content;
    } catch (err) {
      if (/No note/.test(String(err))) return null;
      throw err;
    }
  }

  async create(path: string, content: string): Promise<void> {
    await this.mcp.call("create_note", this.args({ path: path.replace(/\.md$/, ""), content }));
  }

  async append(path: string, text: string): Promise<void> {
    await this.mcp.call("append_to_note", this.args({ note: md(path), text }));
  }

  async replace(path: string, find: string, replace: string): Promise<void> {
    await this.mcp.call("edit_note", this.args({ note: md(path), find, replace }));
  }

  async setProperties(path: string, props: Record<string, string | null>): Promise<void> {
    await this.mcp.call("set_properties", this.args({ note: md(path), properties: props }));
  }

  describe(path: string): string {
    return `Commonplace: ${md(path)}`;
  }
}

export class FolderNotebook implements Notebook {
  constructor(private readonly root: string) {}

  private file(path: string) {
    return join(this.root, md(path));
  }

  async read(path: string): Promise<string | null> {
    try {
      return await readFile(this.file(path), "utf8");
    } catch {
      return null;
    }
  }

  async create(path: string, content: string): Promise<void> {
    await mkdir(dirname(this.file(path)), { recursive: true });
    await writeFile(this.file(path), content);
  }

  async append(path: string, text: string): Promise<void> {
    const now = (await this.read(path)) ?? "";
    await this.create(path, now.endsWith("\n") || !now ? `${now}${text}` : `${now}\n${text}`);
  }

  async replace(path: string, find: string, replace: string): Promise<void> {
    const now = await this.read(path);
    if (now === null) throw new Error(`No note ${path}`);
    const count = now.split(find).length - 1;
    if (count !== 1) throw new Error(`"${find.slice(0, 40)}" appears ${count} times in ${path}`);
    await this.create(path, now.replace(find, () => replace));
  }

  async setProperties(path: string, props: Record<string, string | null>): Promise<void> {
    const now = await this.read(path);
    if (now === null) throw new Error(`No note ${path}`);
    const m = now.match(/^---\n([\s\S]*?)\n---\n/);
    const lines = m ? m[1]!.split("\n") : [];
    for (const [key, value] of Object.entries(props)) {
      const at = lines.findIndex((l) => l.startsWith(`${key}:`));
      if (value === null) {
        if (at !== -1) lines.splice(at, 1);
      } else if (at === -1) lines.push(`${key}: ${value}`);
      else lines[at] = `${key}: ${value}`;
    }
    const body = m ? now.slice(m[0].length) : now;
    await this.create(path, `---\n${lines.join("\n")}\n---\n${body}`);
  }

  describe(path: string): string {
    return this.file(path);
  }
}
