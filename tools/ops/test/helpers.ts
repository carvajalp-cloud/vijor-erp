/** Test helpers: synthetic sets on a local target (valid manifest + DONE), contexts, manual clocks. */
import { Readable } from "node:stream";

import { sha256Text, silentLogger } from "../src/adapters/support.js";
import type { BackupTarget } from "../src/adapters/target.js";
import type { OpsContext } from "../src/commands/context.js";
import { loadOpsEnv, type OpsEnv } from "../src/env.js";

export const RCPT = `age1${"q".repeat(58)}`;
const HEX = "a".repeat(64);

export function testEnv(over: Record<string, string> = {}): OpsEnv {
  const r = loadOpsEnv({ BACKUP_ENV: "dev", BACKUP_AGE_RECIPIENTS: RCPT, ...over });
  if (!r.ok) throw new Error(r.errors.join("; "));
  return r.env;
}

export function ctxFor(env: OpsEnv, target: BackupTarget, now: () => Date): OpsContext {
  return { env, target, now, log: silentLogger };
}

export type SetKind = "full" | "partial" | "incomplete";

/** Writes a synthetic set `<env>/<id>/` (objects with dummy bytes, manifest.json, DONE unless incomplete). */
export async function writeSet(target: BackupTarget, envName: string, id: string, kind: SetKind = "full"): Promise<void> {
  const prefix = `${envName}/${id}/`;
  const items =
    kind === "partial"
      ? [{ kind: "pg", name: "vijor_catalogo", key: "pg/vijor_catalogo.dump.age" }]
      : [
          { kind: "pg", name: "vijor_catalogo", key: "pg/vijor_catalogo.dump.age" },
          { kind: "pg_globals", name: "globals", key: "pg/globals.sql.age" },
          { kind: "garage", name: "contratos", key: "garage/contratos.tar.age" },
          { kind: "keycloak_realm", name: "vijor", key: "keycloak/realm-vijor.json.age" },
        ];
  const manifest = {
    version: 1,
    setId: id,
    env: envName,
    startedAt: new Date(Date.parse(`${id.slice(0, 13)}:${id.slice(13, 15)}:00Z`)).toISOString(),
    finishedAt: new Date(Date.parse(`${id.slice(0, 13)}:${id.slice(13, 15)}:00Z`) + 60_000).toISOString(),
    tool: { gitSha: "test", pgDump: "pg_dump 16", age: "1.3", rclone: "1.75" },
    recipients: [RCPT],
    items: items.map((i) => ({ ...i, plainSha256: HEX, plainBytes: 3, cipherSha256: HEX, cipherBytes: 3 })),
  };
  for (const i of items) await target.put(prefix + i.key, Readable.from([Buffer.from("abc")]));
  const text = `${JSON.stringify(manifest, null, 2)}\n`;
  await target.put(`${prefix}manifest.json`, Readable.from([Buffer.from(text)]));
  if (kind !== "incomplete") await target.put(`${prefix}DONE`, Readable.from([Buffer.from(`${sha256Text(text)}\n`)]));
}

export class ManualClock {
  constructor(private t: Date) {}
  now(): Date {
    return new Date(this.t.getTime());
  }
  set(iso: string): void {
    this.t = new Date(iso);
  }
  advance(ms: number): void {
    this.t = new Date(this.t.getTime() + ms);
  }
}

export function setIdAt(iso: string): string {
  return iso.slice(0, 16).replace(":", "") + "Z";
}
