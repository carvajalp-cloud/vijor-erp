/**
 * Postgres through the client binaries (postgresql16-client in the ops image): snapshot-consistent dumps with row
 * counts taken inside the same exported snapshot (CONTRACT §13.1.3), globals, drill databases created and dropped
 * by the admin role, `pg_restore --no-owner --role=<db owner>`. The password travels only as PGPASSWORD in the child
 * environment.
 */
import type { ChildProcess } from "node:child_process";
import type { Readable } from "node:stream";

import type { OpsEnv } from "../env.js";

import { ExecError, expectOk, runOk, start } from "./exec.js";

export type PgConn = Pick<OpsEnv, "PGHOST" | "PGPORT" | "PGUSER" | "PGPASSWORD">;

const IDENT = /^[a-z_][a-z0-9_]{0,62}$/;

export function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

function checkIdent(name: string): string {
  if (!IDENT.test(name)) throw new Error(`invalid database or role name: ${name}`);
  return name;
}

export function pgEnv(conn: PgConn): Record<string, string> {
  const env: Record<string, string> = { PGHOST: conn.PGHOST, PGPORT: String(conn.PGPORT), PGUSER: conn.PGUSER, PGCONNECT_TIMEOUT: "15", PGAPPNAME: "vijor-ops" };
  if (conn.PGPASSWORD) env.PGPASSWORD = conn.PGPASSWORD;
  return env;
}

/** One psql process driven over stdin; each query ends with an `\echo` marker. */
export class PsqlSession {
  private buffer = "";
  private waiting: { marker: string; resolve: (lines: string[]) => void; reject: (e: Error) => void } | null = null;
  private exited: Error | null = null;
  private seq = 0;
  private readonly child: ChildProcess;
  private readonly done: Promise<{ code: number; stdout: string; stderr: string }>;

  constructor(conn: PgConn, db: string) {
    const started = start("psql", ["-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-d", checkIdent(db)], {
      env: pgEnv(conn),
      stdin: "pipe",
      stdout: "stream",
    });
    this.child = started.child;
    this.done = started.done;
    this.child.stdout?.setEncoding("utf8");
    this.child.stdout?.on("data", (d: string) => {
      this.buffer += d;
      this.flush();
    });
    this.child.stdin?.on("error", () => undefined);
    void this.done.then(
      (r) => {
        this.exited = new ExecError("psql", r.code, r.stderr.slice(-1000));
        this.waiting?.reject(this.exited);
        this.waiting = null;
      },
      (e: unknown) => {
        this.exited = e instanceof Error ? e : new Error(String(e));
        this.waiting?.reject(this.exited);
        this.waiting = null;
      },
    );
  }

  private flush(): void {
    if (!this.waiting) return;
    const marker = `${this.waiting.marker}\n`;
    const i = this.buffer.indexOf(marker);
    if (i < 0) return;
    const out = this.buffer.slice(0, i);
    this.buffer = this.buffer.slice(i + marker.length);
    const w = this.waiting;
    this.waiting = null;
    w.resolve(out.split("\n").filter((l) => l.length > 0));
  }

  query(sql: string): Promise<string[]> {
    if (this.exited) return Promise.reject(this.exited);
    if (this.waiting) return Promise.reject(new Error("psql: one query at a time"));
    const marker = `__OPS_END_${++this.seq}__`;
    return new Promise<string[]>((resolve, reject) => {
      this.waiting = { marker, resolve, reject };
      this.child.stdin?.write(`${sql.trim().replace(/;?$/, ";")}\n\\echo ${marker}\n`);
      this.flush();
    });
  }

  async close(): Promise<void> {
    if (!this.exited) this.child.stdin?.end("\\q\n");
    await this.done.catch(() => undefined);
  }
}

/** Tables of schema public (≤ 200), sorted. */
export async function publicTables(s: PsqlSession): Promise<string[]> {
  return s.query("select tablename from pg_tables where schemaname = 'public' order by tablename limit 200");
}

export async function countRows(s: PsqlSession, tables: readonly string[]): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  if (tables.length === 0) return out;
  const sql = tables
    .map((t) => `select '${t.replace(/'/g, "''")}' || '|' || count(*) from public.${quoteIdent(t)}`)
    .join(" union all ");
  for (const line of await s.query(sql)) {
    const i = line.lastIndexOf("|");
    out[line.slice(0, i)] = Number(line.slice(i + 1));
  }
  return out;
}

/**
 * Dumps `db` (`pg_dump -Fc`) inside an exported REPEATABLE READ snapshot and counts the rows of every public table
 * in the same snapshot. `sink` consumes the dump stream (encrypt + store).
 */
export async function dumpWithCounts<T>(conn: PgConn, db: string, sink: (dump: Readable) => Promise<T>): Promise<{ rowCounts: Record<string, number>; result: T }> {
  const s = new PsqlSession(conn, db);
  try {
    await s.query("begin transaction isolation level repeatable read read only");
    const [snapshot] = await s.query("select pg_export_snapshot()");
    if (!snapshot) throw new Error(`pg_export_snapshot returned nothing for ${db}`);
    const rowCounts = await countRows(s, await publicTables(s));
    const dump = start("pg_dump", ["-Fc", "--no-password", `--snapshot=${snapshot}`, "-d", checkIdent(db)], { env: pgEnv(conn), stdout: "stream" });
    const stdout = dump.child.stdout;
    if (!stdout) throw new Error("pg_dump: no stdout");
    let result: T;
    try {
      [result] = await Promise.all([sink(stdout), expectOk("pg_dump", dump)]);
    } catch (e) {
      dump.child.kill("SIGTERM");
      throw e;
    }
    await s.query("commit");
    return { rowCounts, result };
  } finally {
    await s.close();
  }
}

export function dumpGlobals(conn: PgConn): { stream: Readable; done: Promise<unknown> } {
  const st = start("pg_dumpall", ["--globals-only", "--no-role-passwords", "--no-password", "-l", "postgres"], { env: pgEnv(conn), stdout: "stream" });
  if (!st.child.stdout) throw new Error("pg_dumpall: no stdout");
  return { stream: st.child.stdout, done: expectOk("pg_dumpall", st) };
}

export async function adminQuery(conn: PgConn, sql: string, db = "postgres"): Promise<string[]> {
  const out = await runOk("psql", ["-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-d", checkIdent(db)], { env: pgEnv(conn), input: `${sql}\n` });
  return out.split("\n").filter((l) => l.length > 0);
}

export async function databaseOwner(conn: PgConn, db: string): Promise<string | null> {
  const rows = await adminQuery(conn, `select pg_get_userbyid(datdba) from pg_database where datname = '${checkIdent(db)}'`);
  return rows[0] ?? null;
}

export async function listDatabases(conn: PgConn, prefix: string): Promise<string[]> {
  const p = prefix.replace(/[^a-z0-9_]/g, "").replace(/_/g, "\\_");
  return adminQuery(conn, `select datname from pg_database where datname like '${p}%' order by 1`);
}

export async function createDatabase(conn: PgConn, name: string, owner: string): Promise<void> {
  await adminQuery(conn, `create database ${quoteIdent(checkIdent(name))} owner ${quoteIdent(checkIdent(owner))}`);
}

export async function dropDatabase(conn: PgConn, name: string): Promise<void> {
  await adminQuery(conn, `drop database if exists ${quoteIdent(checkIdent(name))} with (force)`);
}

export async function renameDatabase(conn: PgConn, from: string, to: string): Promise<void> {
  await adminQuery(conn, `alter database ${quoteIdent(checkIdent(from))} rename to ${quoteIdent(checkIdent(to))}`);
}

export async function terminateConnections(conn: PgConn, db: string): Promise<void> {
  await adminQuery(conn, `select count(pg_terminate_backend(pid)) from pg_stat_activity where datname = '${checkIdent(db)}' and pid <> pg_backend_pid()`);
}

/** Restores a custom-format dump file into an existing database as `role` (objects owned by it). */
export async function restoreDump(conn: PgConn, file: string, db: string, role: string): Promise<void> {
  await runOk("pg_restore", ["--no-owner", "--no-password", `--role=${checkIdent(role)}`, "--exit-on-error", "--single-transaction", "-d", checkIdent(db), file], {
    env: pgEnv(conn),
  });
}

/** Row counts of every public table of a database (restored drill database). */
export async function countDatabase(conn: PgConn, db: string): Promise<Record<string, number>> {
  const s = new PsqlSession(conn, db);
  try {
    return await countRows(s, await publicTables(s));
  } finally {
    await s.close();
  }
}

export async function pgDumpVersion(): Promise<string> {
  try {
    return (await runOk("pg_dump", ["--version"])).trim();
  } catch {
    return "unknown";
  }
}
