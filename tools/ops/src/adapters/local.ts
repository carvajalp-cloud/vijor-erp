/** Local directory target: files mode 600, directories 700 (CONTRACT §9.3). */
import { createReadStream, createWriteStream } from "node:fs";
import { chmod, copyFile, mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

import { assertKey, type BackupTarget } from "./target.js";

export class LocalTarget implements BackupTarget {
  readonly kind = "local" as const;

  constructor(readonly root: string) {}

  private path(key: string): string {
    assertKey(key);
    return join(this.root, ...key.split("/"));
  }

  async put(key: string, source: Readable | string): Promise<{ bytes: number }> {
    const dest = this.path(key);
    await mkdir(dirname(dest), { recursive: true, mode: 0o700 });
    const tmp = `${dest}.part`;
    if (typeof source === "string") await copyFile(source, tmp);
    else await pipeline(source, createWriteStream(tmp, { mode: 0o600 }));
    await chmod(tmp, 0o600);
    await rename(tmp, dest);
    return { bytes: (await stat(dest)).size };
  }

  async get(key: string, destFile: string): Promise<void> {
    await mkdir(dirname(destFile), { recursive: true, mode: 0o700 });
    await pipeline(createReadStream(this.path(key)), createWriteStream(destFile, { mode: 0o600 }));
  }

  async list(prefix: string): Promise<{ key: string; bytes: number }[]> {
    const out: { key: string; bytes: number }[] = [];
    const walk = async (dir: string): Promise<void> => {
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        const p = join(dir, e.name);
        if (e.isDirectory()) await walk(p);
        else if (e.isFile() && !e.name.endsWith(".part")) {
          const key = relative(this.root, p).split(sep).join("/");
          if (key.startsWith(prefix)) out.push({ key, bytes: (await stat(p)).size });
        }
      }
    };
    // Walk only the deepest existing directory of the prefix.
    const dirPart = prefix.includes("/") ? prefix.slice(0, prefix.lastIndexOf("/")) : "";
    await walk(dirPart ? join(this.root, ...dirPart.split("/")) : this.root);
    return out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  }

  async delete(keys: readonly string[]): Promise<void> {
    for (const key of keys) await rm(this.path(key), { force: true });
  }

  async exists(key: string): Promise<boolean> {
    try {
      return (await stat(this.path(key))).isFile();
    } catch {
      return false;
    }
  }

  /** Removes empty set directories left after a retention delete (local only). */
  async pruneEmptyDirs(prefix: string): Promise<void> {
    const base = join(this.root, ...prefix.split("/").filter(Boolean));
    const prune = async (dir: string): Promise<boolean> => {
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        return false;
      }
      let empty = true;
      for (const e of entries) {
        if (e.isDirectory() && (await prune(join(dir, e.name)))) continue;
        empty = false;
      }
      if (empty && dir !== base) await rm(dir, { recursive: true, force: true });
      return empty;
    };
    await prune(base);
  }
}
