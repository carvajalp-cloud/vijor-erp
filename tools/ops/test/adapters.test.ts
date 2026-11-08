import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { parseResolve } from "../src/adapters/http.js";
import { LocalTarget } from "../src/adapters/local.js";
import { azureRemoteFromEnv, containerOfSasUrl, parseConnectionString } from "../src/adapters/rclone-azure.js";
import { HashCounter, sha256Text, stampOf, walkFiles } from "../src/adapters/support.js";
import { assertKey } from "../src/adapters/target.js";

const AZURITE_KEY = "Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw==";

describe("LocalTarget", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ops-local-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("puts streams and files with mode 600, lists by prefix, gets, deletes", async () => {
    const t = new LocalTarget(dir);
    expect((await t.put("dev/2026-11-08T0700Z/pg/a.dump.age", Readable.from([Buffer.from("hello")]))).bytes).toBe(5);
    const src = join(dir, "src.txt");
    await writeFile(src, "world!");
    expect((await t.put("dev/2026-11-08T0700Z/DONE", src)).bytes).toBe(6);
    await t.put("dev/2026-11-09T0700Z/manifest.json", Readable.from([Buffer.from("{}")]));
    const mode = (await stat(join(dir, "dev", "2026-11-08T0700Z", "DONE"))).mode & 0o777;
    expect(mode).toBe(0o600);
    expect((await t.list("dev/2026-11-08T0700Z/")).map((e) => e.key)).toEqual(["dev/2026-11-08T0700Z/DONE", "dev/2026-11-08T0700Z/pg/a.dump.age"]);
    expect(await t.list("dev/")).toHaveLength(3);
    expect(await t.list("prod/")).toEqual([]);
    const out = join(dir, "out", "x");
    await t.get("dev/2026-11-08T0700Z/pg/a.dump.age", out);
    expect(await readFile(out, "utf8")).toBe("hello");
    expect(await t.exists("dev/2026-11-08T0700Z/DONE")).toBe(true);
    await t.delete(["dev/2026-11-08T0700Z/DONE", "dev/2026-11-08T0700Z/pg/a.dump.age"]);
    expect(await t.exists("dev/2026-11-08T0700Z/DONE")).toBe(false);
    await t.pruneEmptyDirs("dev/");
    await expect(stat(join(dir, "dev", "2026-11-08T0700Z"))).rejects.toThrow();
    expect(await t.list("dev/")).toHaveLength(1);
  });

  it("refuses keys that escape the root", () => {
    for (const k of ["/etc/passwd", "dev/../x", "", "dev//x", "./x"]) expect(() => assertKey(k)).toThrow();
    expect(() => assertKey("dev/2026-11-08T0700Z/DONE")).not.toThrow();
  });
});

describe("azure remote from env (never a config file)", () => {
  it("parses an Azurite connection string into account, key and endpoint", () => {
    const cs = `DefaultEndpointsProtocol=http;AccountName=devstoreaccount1;AccountKey=${AZURITE_KEY};BlobEndpoint=http://vijor-p7-azurite:10000/devstoreaccount1;`;
    expect(parseConnectionString(cs)).toEqual({ account: "devstoreaccount1", key: AZURITE_KEY, endpoint: "http://vijor-p7-azurite:10000/devstoreaccount1" });
    const r = azureRemoteFromEnv({ AZURE_BLOB_CONNECTION_STRING: cs, AZURE_BLOB_SAS_URL: undefined, AZURE_BLOB_CONTAINER: "vijor-backups" });
    expect(r.container).toBe("vijor-backups");
    expect(r.accountKey).toBe(true);
    expect(r.env.RCLONE_CONFIG_VIJORAZ_TYPE).toBe("azureblob");
    expect(r.env.RCLONE_CONFIG_VIJORAZ_ENDPOINT).toBe("http://vijor-p7-azurite:10000/devstoreaccount1");
  });

  it("builds the endpoint from EndpointSuffix and requires the key", () => {
    expect(parseConnectionString("DefaultEndpointsProtocol=https;AccountName=acct;AccountKey=k;EndpointSuffix=core.windows.net").endpoint).toBe(
      "https://acct.blob.core.windows.net",
    );
    expect(() => parseConnectionString("AccountName=acct")).toThrow(/AccountKey/);
  });

  it("takes the container from a container-level SAS URL", () => {
    expect(containerOfSasUrl("https://acct.blob.core.windows.net/vijor-backups?sv=2024&sig=x")).toBe("vijor-backups");
    expect(containerOfSasUrl("http://127.0.0.1:10000/devstoreaccount1/vijor-backups?sv=2024&sig=x")).toBe("vijor-backups");
    expect(() => containerOfSasUrl("https://acct.blob.core.windows.net/?sv=1")).toThrow(/container/);
    const r = azureRemoteFromEnv({ AZURE_BLOB_SAS_URL: "https://acct.blob.core.windows.net/c1?sv=1&sig=abc", AZURE_BLOB_CONNECTION_STRING: undefined, AZURE_BLOB_CONTAINER: "ignored" });
    expect(r.container).toBe("c1");
    expect(r.accountKey).toBe(false);
  });
});

describe("support", () => {
  it("HashCounter hashes and counts a stream", async () => {
    const h = new HashCounter();
    const chunks: Buffer[] = [];
    for await (const c of Readable.from([Buffer.from("ab"), Buffer.from("c")]).pipe(h)) chunks.push(c as Buffer);
    expect(Buffer.concat(chunks).toString()).toBe("abc");
    expect(h.bytes).toBe(3);
    expect(h.sha256).toBe(sha256Text("abc"));
  });

  it("stampOf and walkFiles", async () => {
    expect(stampOf(new Date("2026-11-08T07:05:09Z"))).toBe("202611080705");
    const dir = await mkdtemp(join(tmpdir(), "ops-walk-"));
    await writeFile(join(dir, "b.txt"), "12");
    const { mkdir } = await import("node:fs/promises");
    await mkdir(join(dir, "a", "x"), { recursive: true });
    await writeFile(join(dir, "a", "x", "c.pdf"), "123");
    expect(await walkFiles(dir)).toEqual([
      { key: "a/x/c.pdf", bytes: 3 },
      { key: "b.txt", bytes: 2 },
    ]);
    expect(await walkFiles(join(dir, "missing"))).toEqual([]);
    await rm(dir, { recursive: true, force: true });
  });

  it("parseResolve (curl syntax)", () => {
    expect(parseResolve("vijornetworks.com:443:203.0.113.10")).toEqual({ host: "vijornetworks.com", port: 443, ip: "203.0.113.10" });
    expect(parseResolve("x.test:443:[2001:db8::1]")).toEqual({ host: "x.test", port: 443, ip: "2001:db8::1" });
    expect(() => parseResolve("x.test")).toThrow();
  });
});
