/**
 * Azure Blob target through rclone (CONTRACT §9.3, D17). The remote `VIJORAZ` exists only in the child process
 * environment (`RCLONE_CONFIG_VIJORAZ_*`); no rclone config file is ever written. Either a container-level SAS URL
 * (the URL names the container) or a connection string (parsed into account, key and endpoint — rclone has no
 * connection-string option; Azurite uses this path with its public development account).
 */
import type { Readable } from "node:stream";

import type { OpsEnv } from "../env.js";

import { expectOk, registerSecret, runOk, start } from "./exec.js";
import { assertKey, type BackupTarget } from "./target.js";

export interface AzureRemote {
  container: string;
  env: Record<string, string>;
  /** true when the account key is known (container creation allowed). */
  accountKey: boolean;
}

/** `DefaultEndpointsProtocol=…;AccountName=…;AccountKey=…;BlobEndpoint=…;EndpointSuffix=…` */
export function parseConnectionString(cs: string): { account: string; key: string; endpoint: string | null } {
  const parts: Record<string, string> = {};
  for (const seg of cs.split(";")) {
    const i = seg.indexOf("=");
    if (i > 0) parts[seg.slice(0, i).trim().toLowerCase()] = seg.slice(i + 1).trim();
  }
  const account = parts.accountname;
  const key = parts.accountkey;
  if (!account || !key) throw new Error("AZURE_BLOB_CONNECTION_STRING: AccountName and AccountKey are required");
  let endpoint: string | null = parts.blobendpoint ?? null;
  if (!endpoint && parts.endpointsuffix) {
    endpoint = `${parts.defaultendpointsprotocol ?? "https"}://${account}.blob.${parts.endpointsuffix}`;
  }
  return { account, key, endpoint };
}

/** Container named by a container-level SAS URL: first path segment. */
export function containerOfSasUrl(sasUrl: string): string {
  const u = new URL(sasUrl);
  const seg = u.pathname.split("/").filter(Boolean);
  // Azurite-style URLs carry the account as first segment (http://host:10000/<account>/<container>?sv=…).
  const name = seg.length >= 2 && /^[0-9.:]+$|localhost/.test(u.hostname) ? seg[1] : seg[0];
  if (!name) throw new Error("AZURE_BLOB_SAS_URL: the URL must name the container (container-level SAS)");
  return name;
}

export function azureRemoteFromEnv(env: Pick<OpsEnv, "AZURE_BLOB_SAS_URL" | "AZURE_BLOB_CONNECTION_STRING" | "AZURE_BLOB_CONTAINER">): AzureRemote {
  const base: Record<string, string> = { RCLONE_CONFIG_VIJORAZ_TYPE: "azureblob" };
  if (env.AZURE_BLOB_SAS_URL) {
    registerSecret(env.AZURE_BLOB_SAS_URL);
    return { container: containerOfSasUrl(env.AZURE_BLOB_SAS_URL), env: { ...base, RCLONE_CONFIG_VIJORAZ_SAS_URL: env.AZURE_BLOB_SAS_URL }, accountKey: false };
  }
  if (env.AZURE_BLOB_CONNECTION_STRING) {
    const cs = parseConnectionString(env.AZURE_BLOB_CONNECTION_STRING);
    registerSecret(cs.key);
    const out: Record<string, string> = { ...base, RCLONE_CONFIG_VIJORAZ_ACCOUNT: cs.account, RCLONE_CONFIG_VIJORAZ_KEY: cs.key };
    if (cs.endpoint) out.RCLONE_CONFIG_VIJORAZ_ENDPOINT = cs.endpoint;
    return { container: env.AZURE_BLOB_CONTAINER, env: out, accountKey: true };
  }
  throw new Error("BACKUP_TARGET=azure needs AZURE_BLOB_SAS_URL or AZURE_BLOB_CONNECTION_STRING");
}

interface LsJsonEntry {
  Path: string;
  Size: number;
  IsDir: boolean;
}

function isLsEntry(x: unknown): x is LsJsonEntry {
  return typeof x === "object" && x !== null && typeof (x as LsJsonEntry).Path === "string" && typeof (x as LsJsonEntry).Size === "number";
}

const QUIET = ["-q", "--retries", "3", "--low-level-retries", "5"];

export class AzureTarget implements BackupTarget {
  readonly kind = "azure" as const;
  private containerReady = false;

  constructor(private readonly remote: AzureRemote) {}

  static fromEnv(env: OpsEnv): AzureTarget {
    return new AzureTarget(azureRemoteFromEnv(env));
  }

  private path(key: string): string {
    return `VIJORAZ:${this.remote.container}/${key}`;
  }

  private async ensureContainer(): Promise<void> {
    if (this.containerReady) return;
    if (this.remote.accountKey) {
      // Creating an existing container is a no-op for rclone; a SAS URL cannot create containers (owner creates it).
      await runOk("rclone", ["mkdir", ...QUIET, `VIJORAZ:${this.remote.container}`], { env: this.remote.env });
    }
    this.containerReady = true;
  }

  async put(key: string, source: Readable | string): Promise<{ bytes: number }> {
    assertKey(key);
    await this.ensureContainer();
    if (typeof source === "string") {
      await runOk("rclone", ["copyto", ...QUIET, source, this.path(key)], { env: this.remote.env });
    } else {
      const started = start("rclone", ["rcat", ...QUIET, this.path(key)], { env: this.remote.env, stdin: source });
      await expectOk("rclone rcat", started);
    }
    const listed = await this.list(key);
    const hit = listed.find((e) => e.key === key);
    if (!hit) throw new Error(`azure put: ${key} not found after upload`);
    return { bytes: hit.bytes };
  }

  async get(key: string, destFile: string): Promise<void> {
    assertKey(key);
    await runOk("rclone", ["copyto", ...QUIET, this.path(key), destFile], { env: this.remote.env });
  }

  async list(prefix: string): Promise<{ key: string; bytes: number }[]> {
    await this.ensureContainer();
    const dir = prefix.includes("/") ? prefix.slice(0, prefix.lastIndexOf("/")) : "";
    const r = start("rclone", ["lsjson", "-R", "--files-only", ...QUIET, `VIJORAZ:${this.remote.container}${dir ? `/${dir}` : ""}`], {
      env: this.remote.env,
    });
    const res = await r.done;
    if (res.code !== 0) {
      // "directory not found" for a prefix that does not exist yet = empty listing
      if (/not found|doesn't exist|does not exist/i.test(res.stderr)) return [];
      throw new Error(`rclone lsjson exited with ${res.code}: ${res.stderr.slice(-500)}`);
    }
    const parsed: unknown = JSON.parse(res.stdout || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(isLsEntry)
      .filter((e) => !e.IsDir)
      .map((e) => ({ key: dir ? `${dir}/${e.Path}` : e.Path, bytes: e.Size }))
      .filter((e) => e.key.startsWith(prefix))
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  }

  async delete(keys: readonly string[]): Promise<void> {
    for (const key of keys) {
      assertKey(key);
      await runOk("rclone", ["deletefile", ...QUIET, this.path(key)], { env: this.remote.env });
    }
  }

  async exists(key: string): Promise<boolean> {
    assertKey(key);
    return (await this.list(key)).some((e) => e.key === key);
  }
}
