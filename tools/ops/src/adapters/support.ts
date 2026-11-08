/**
 * Helpers of the app lane (not contract functions): hashing streams, file modes, free space, logging, errors with
 * exit codes. Pure domain rules live in `src/domain` (ops-domain lane).
 */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readdir, stat, statfs } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { Transform, type TransformCallback } from "node:stream";

/** Exit code 2: usage error or missing precondition (CONTRACT §9.1). */
export class PreconditionError extends Error {
  readonly exitCode = 2;
}

/** Exit code 1: a check failed (verify, drill, compose-check…). */
export class CheckFailedError extends Error {
  readonly exitCode = 1;
}

/** Pass-through transform that hashes (sha256) and counts every byte. */
export class HashCounter extends Transform {
  private readonly hash = createHash("sha256");
  bytes = 0;
  private digest: string | null = null;

  override _transform(chunk: Buffer, _enc: BufferEncoding, cb: TransformCallback): void {
    this.hash.update(chunk);
    this.bytes += chunk.length;
    cb(null, chunk);
  }

  override _flush(cb: TransformCallback): void {
    this.digest = this.hash.digest("hex");
    cb();
  }

  get sha256(): string {
    if (this.digest === null) this.digest = this.hash.digest("hex");
    return this.digest;
  }
}

export function sha256Text(text: string | Buffer): string {
  return createHash("sha256").update(text).digest("hex");
}

export async function fileSha256(path: string): Promise<{ sha256: string; bytes: number }> {
  const hash = createHash("sha256");
  let bytes = 0;
  for await (const chunk of createReadStream(path)) {
    const b = chunk as Buffer;
    hash.update(b);
    bytes += b.length;
  }
  return { sha256: hash.digest("hex"), bytes };
}

export async function ensureDir(path: string): Promise<void> {
  await mkdir(path, { recursive: true, mode: 0o700 });
}

/** Free bytes for an unprivileged user on the filesystem holding `path` (creates it first). */
export async function freeBytes(path: string): Promise<number> {
  await ensureDir(path);
  const s = await statfs(path);
  return Number(s.bavail) * Number(s.bsize);
}

/** Every regular file under `root`: key = POSIX path relative to root. */
export async function walkFiles(root: string): Promise<{ key: string; bytes: number }[]> {
  const out: { key: string; bytes: number }[] = [];
  async function walk(dir: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = join(dir, e.name);
      if (e.isDirectory()) await walk(p);
      else if (e.isFile()) out.push({ key: relative(root, p).split(sep).join("/"), bytes: (await stat(p)).size });
    }
  }
  await walk(root);
  return out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/** UTC stamp `yyyymmddhhmm` for drill database names and report files. */
export function stampOf(d: Date): string {
  return d.toISOString().slice(0, 16).replace(/[-:T]/g, "");
}

export type Logger = (msg: string) => void;

export const stderrLogger: Logger = (msg) => {
  process.stderr.write(`${new Date().toISOString()} ops ${msg}\n`);
};

export const silentLogger: Logger = () => undefined;

export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(1)} ${units[i]}`;
}
