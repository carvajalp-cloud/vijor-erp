/**
 * Spawn wrapper (CONTRACT §9.1): secrets travel only in the child's environment, never in argv; stderr kept for
 * error messages is redacted (`sig=`, `AccountKey=`, `PGPASSWORD=`, `password=` and every registered secret value).
 */
import { spawn, type ChildProcess } from "node:child_process";
import type { Readable, Writable } from "node:stream";

const secrets = new Set<string>();

/** Values that must never appear in any message (env secrets are registered by `loadOpsEnv`). */
export function registerSecret(value: string): void {
  if (value.length >= 4) secrets.add(value);
}

export function redact(text: string, extra: readonly string[] = []): string {
  let out = text
    .replace(/([?&]sig=)[^&\s"']+/gi, "$1***")
    .replace(/(AccountKey=)[^;\s"']+/gi, "$1***")
    .replace(/(PGPASSWORD=)\S+/g, "$1***")
    .replace(/(password[=:]\s*)[^\s"'&;]+/gi, "$1***")
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/g, "$1***");
  for (const s of [...secrets, ...extra]) if (s.length >= 4) out = out.split(s).join("***");
  return out;
}

export class ExecError extends Error {
  constructor(
    readonly command: string,
    readonly code: number,
    readonly stderr: string,
  ) {
    super(`${command} exited with ${code}${stderr ? `: ${stderr}` : ""}`);
  }
}

export interface StartOptions {
  /** Extra variables merged over a minimal base environment (PATH, HOME, TZ, LANG). */
  env?: Readonly<Record<string, string | undefined>> | undefined;
  cwd?: string | undefined;
  /** "pipe" leaves `child.stdin` open for the caller; default ignore. */
  stdin?: "pipe" | "ignore" | Readable | undefined;
  /** Collect stdout as text (default) or hand the stream to the caller. */
  stdout?: "collect" | "stream" | Writable | undefined;
}

export interface Started {
  child: ChildProcess;
  /** Resolves when the process exits (never rejects for a non-zero exit). */
  done: Promise<{ code: number; stdout: string; stderr: string }>;
}

const MAX_CAPTURE = 1024 * 1024;

function baseEnv(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of ["PATH", "HOME", "TZ", "LANG", "TMPDIR", "RCLONE_CONFIG"]) {
    const v = process.env[k];
    if (v) out[k] = v;
  }
  if (!out.PATH) out.PATH = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";
  return out;
}

export function start(cmd: string, args: readonly string[], opts: StartOptions = {}): Started {
  const env = baseEnv();
  for (const [k, v] of Object.entries(opts.env ?? {})) if (v !== undefined) env[k] = v;
  const stdinMode = opts.stdin === undefined || opts.stdin === "ignore" ? "ignore" : "pipe";
  const child = spawn(cmd, [...args], { env, cwd: opts.cwd, stdio: [stdinMode, "pipe", "pipe"] });
  let stdout = "";
  let stderr = "";
  const collect = opts.stdout === undefined || opts.stdout === "collect";
  if (collect) {
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (d: string) => {
      if (stdout.length < MAX_CAPTURE) stdout += d;
    });
  } else if (typeof opts.stdout === "object") {
    child.stdout?.pipe(opts.stdout);
  }
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (d: string) => {
    if (stderr.length < 64 * 1024) stderr += d;
  });
  if (opts.stdin !== undefined && typeof opts.stdin !== "string") {
    const src = opts.stdin;
    src.on("error", () => child.kill("SIGTERM"));
    child.stdin?.on("error", () => undefined);
    if (child.stdin) src.pipe(child.stdin);
  }
  const done = new Promise<{ code: number; stdout: string; stderr: string }>((resolve, reject) => {
    child.on("error", (err) => reject(new Error(`${cmd}: ${redact(err.message)}`)));
    child.on("close", (code, signal) => resolve({ code: code ?? (signal ? 128 : 1), stdout, stderr: redact(stderr.trim()) }));
  });
  return { child, done };
}

/** Runs to completion; throws ExecError (redacted stderr) on a non-zero exit. */
export async function runOk(cmd: string, args: readonly string[], opts: Omit<StartOptions, "stdout"> & { input?: string | Buffer | undefined } = {}): Promise<string> {
  const { input, ...rest } = opts;
  const started = start(cmd, args, { ...rest, stdin: input !== undefined ? "pipe" : rest.stdin });
  if (input !== undefined) started.child.stdin?.end(input);
  const r = await started.done;
  if (r.code !== 0) throw new ExecError(cmd, r.code, r.stderr.slice(-2000));
  return r.stdout;
}

/** Waits for a started process and throws ExecError on failure. */
export async function expectOk(cmd: string, started: Started): Promise<{ stdout: string; stderr: string }> {
  const r = await started.done;
  if (r.code !== 0) throw new ExecError(cmd, r.code, r.stderr.slice(-2000));
  return { stdout: r.stdout, stderr: r.stderr };
}
