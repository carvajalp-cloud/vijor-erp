/**
 * Garage (S3) through rclone with a remote defined only in the child environment (`RCLONE_CONFIG_GARAGE_*`).
 * Backup = copy of the bucket into scratch, then `tar` → age. Restore (replace) = copy back (never deletes objects).
 */
import type { Readable } from "node:stream";

import type { OpsEnv } from "../env.js";

import { expectOk, registerSecret, runOk, start } from "./exec.js";

export type S3Conn = Pick<OpsEnv, "S3_ENDPOINT" | "S3_REGION" | "S3_ACCESS_KEY" | "S3_SECRET_KEY">;

export function garageEnv(conn: S3Conn): Record<string, string> {
  if (!conn.S3_ACCESS_KEY || !conn.S3_SECRET_KEY) throw new Error("S3_ACCESS_KEY and S3_SECRET_KEY are required for Garage buckets");
  registerSecret(conn.S3_SECRET_KEY);
  return {
    RCLONE_CONFIG_GARAGE_TYPE: "s3",
    RCLONE_CONFIG_GARAGE_PROVIDER: "Other",
    RCLONE_CONFIG_GARAGE_ENDPOINT: conn.S3_ENDPOINT,
    RCLONE_CONFIG_GARAGE_REGION: conn.S3_REGION,
    RCLONE_CONFIG_GARAGE_ACCESS_KEY_ID: conn.S3_ACCESS_KEY,
    RCLONE_CONFIG_GARAGE_SECRET_ACCESS_KEY: conn.S3_SECRET_KEY,
    RCLONE_CONFIG_GARAGE_FORCE_PATH_STYLE: "true",
  };
}

const QUIET = ["-q", "--retries", "3"];

export async function copyBucketToDir(conn: S3Conn, bucket: string, dir: string): Promise<void> {
  await runOk("rclone", ["copy", ...QUIET, `GARAGE:${bucket}`, dir], { env: garageEnv(conn) });
}

export async function copyDirToBucket(conn: S3Conn, dir: string, bucket: string): Promise<void> {
  await runOk("rclone", ["copy", ...QUIET, dir, `GARAGE:${bucket}`], { env: garageEnv(conn) });
}

/** `tar -C dir -cf - .` as a stream (busybox tar in the image). */
export function tarDir(dir: string): { stream: Readable; done: Promise<unknown> } {
  const st = start("tar", ["-C", dir, "-cf", "-", "."], { stdout: "stream" });
  if (!st.child.stdout) throw new Error("tar: no stdout");
  return { stream: st.child.stdout, done: expectOk("tar", st) };
}

export async function untarFile(file: string, dir: string): Promise<void> {
  await runOk("tar", ["-C", dir, "-xf", file]);
}

export async function rcloneVersion(): Promise<string> {
  try {
    return ((await runOk("rclone", ["version"])).split("\n")[0] ?? "").trim() || "unknown";
  } catch {
    return "unknown";
  }
}
