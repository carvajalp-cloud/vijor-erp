/**
 * Backup target adapter (CONTRACT §9.3): `local` (directory) or `azure` (rclone azureblob from env only).
 * Keys are POSIX paths `<BACKUP_ENV>/<setId>/…` relative to the target root.
 */
import type { Readable } from "node:stream";

import type { OpsEnv } from "../env.js";

import { LocalTarget } from "./local.js";
import { AzureTarget } from "./rclone-azure.js";

export interface BackupTarget {
  readonly kind: "local" | "azure";
  put(key: string, source: Readable | string /* file path */): Promise<{ bytes: number }>;
  get(key: string, destFile: string): Promise<void>;
  list(prefix: string): Promise<{ key: string; bytes: number }[]>;
  delete(keys: readonly string[]): Promise<void>;
  exists(key: string): Promise<boolean>;
}

export function assertKey(key: string): void {
  if (!key || key.startsWith("/") || key.split("/").some((p) => p === ".." || p === "." || p === "")) {
    throw new Error(`invalid target key: ${key}`);
  }
}

export function createTarget(env: OpsEnv): BackupTarget {
  if (env.BACKUP_TARGET === "local") return new LocalTarget(env.BACKUP_LOCAL_DIR);
  return AzureTarget.fromEnv(env);
}
