import { describe, expect, it } from "vitest";

import { compareCounts, compareObjects, isCompleteSet, manifestSchema, summarizeDrill, verifyItem, type Manifest, type ManifestItem } from "./manifest.js";

const sha = (c: string): string => c.repeat(64);
const RECIPIENT = `age1${"q".repeat(58)}`;

function item(over: Partial<ManifestItem> = {}): ManifestItem {
  return { kind: "pg", name: "vijor_mesa", key: "pg/vijor_mesa.dump.age", plainSha256: sha("a"), plainBytes: 100, cipherSha256: sha("b"), cipherBytes: 120, rowCounts: { tickets: 3 }, ...over };
}
function manifest(over: Partial<Manifest> = {}): Manifest {
  return {
    version: 1,
    setId: "2026-11-08T0700Z",
    env: "dev",
    startedAt: "2026-11-08T07:00:00Z",
    finishedAt: "2026-11-08T07:05:00Z",
    tool: { gitSha: "abc", pgDump: "16", age: "1.2", rclone: "1.68" },
    recipients: [RECIPIENT],
    items: [item(), item({ kind: "garage", name: "fotos", key: "garage/fotos.tar.age", rowCounts: undefined, objects: [{ key: "a.jpg", bytes: 5 }] })],
    ...over,
  };
}

describe("manifest (CONTRACT §9.4, §13.1.3)", () => {
  it("T-MAN1 equal counts", () => {
    expect(compareCounts({ a: 1, b: 2 }, { a: 1, b: 2 })).toEqual({ ok: true, mismatches: [], unexpected: [] });
  });
  it("T-MAN2 table missing after restore", () => {
    expect(compareCounts({ a: 1, b: 2 }, { a: 1 })).toEqual({ ok: false, mismatches: [{ table: "b", expected: 2, restored: null }], unexpected: [] });
  });
  it("T-MAN3 count differs by one", () => {
    const r = compareCounts({ a: 10 }, { a: 9 });
    expect(r.ok).toBe(false);
    expect(r.mismatches).toEqual([{ table: "a", expected: 10, restored: 9 }]);
  });
  it("T-MAN4 an extra restored table is reported but ok", () => {
    expect(compareCounts({ a: 1 }, { a: 1, z: 0 })).toEqual({ ok: true, mismatches: [], unexpected: ["z"] });
  });
  it("T-MAN5 cipher checksum mismatch", () => {
    const f = verifyItem(item(), { cipherSha256: sha("c"), cipherBytes: 120 });
    expect(f.map((x) => [x.code, x.severity])).toEqual([["cipher_sha_mismatch", "error"]]);
  });
  it("T-MAN6 plain bytes differ with equal checksum", () => {
    const f = verifyItem(item(), { cipherSha256: sha("b"), cipherBytes: 120, plainSha256: sha("a"), plainBytes: 99 });
    expect(f.map((x) => x.code)).toEqual(["plain_bytes_mismatch"]);
    expect(verifyItem(item(), { cipherSha256: sha("b"), cipherBytes: 121, plainSha256: sha("d") }).map((x) => x.code)).toEqual(["cipher_bytes_mismatch", "plain_sha_mismatch"]);
    expect(verifyItem(item(), { cipherSha256: sha("b"), cipherBytes: 120 })).toEqual([]);
  });
  it("T-MAN7 objects: missing, extra, size mismatch", () => {
    const r = compareObjects(
      [
        { key: "a", bytes: 1 },
        { key: "b", bytes: 2 },
        { key: "c", bytes: 3 },
      ],
      [
        { key: "a", bytes: 1 },
        { key: "c", bytes: 4 },
        { key: "d", bytes: 5 },
      ],
    );
    expect(r).toEqual({ ok: false, missing: ["b"], extra: ["d"], sizeMismatch: ["c"] });
    expect(compareObjects([{ key: "a", bytes: 1 }], [{ key: "a", bytes: 1 }]).ok).toBe(true);
  });
  it("T-MAN8 isCompleteSet", () => {
    const keys = ["dev/2026-11-08T0700Z/manifest.json", "dev/2026-11-08T0700Z/DONE"];
    expect(isCompleteSet(keys, sha("e"), sha("f"))).toBe(false);
    expect(isCompleteSet(["dev/2026-11-08T0700Z/manifest.json"], sha("e"), sha("e"))).toBe(false);
    expect(isCompleteSet(keys, sha("e"), `${sha("e")}\n`)).toBe(true);
    expect(isCompleteSet(["DONE"], sha("e"), sha("e"))).toBe(false);
    expect(isCompleteSet(keys, null, sha("e"))).toBe(false);
    expect(isCompleteSet(keys, sha("e"), null)).toBe(false);
  });
  it("T-MAN9 schema rejects bad recipients, set ids and empty items", () => {
    expect(manifestSchema.safeParse(manifest()).success).toBe(true);
    expect(manifestSchema.safeParse(manifest({ recipients: ["ssh-ed25519 AAAA"] })).success).toBe(false);
    expect(manifestSchema.safeParse(manifest({ setId: "2026-11-08T07:00Z" })).success).toBe(false);
    expect(manifestSchema.safeParse(manifest({ items: [] })).success).toBe(false);
  });
  it("T-MAN10 drill summary in Spanish", () => {
    const m = manifest();
    const start = new Date("2026-11-08T09:00:00Z");
    const end = new Date("2026-11-08T09:02:30Z");
    const okRun = summarizeDrill(
      m,
      [
        { key: "pg/vijor_mesa.dump.age", ok: true, counts: compareCounts({ tickets: 3 }, { tickets: 3 }) },
        { key: "garage/fotos.tar.age", ok: true, objects: compareObjects([{ key: "a.jpg", bytes: 5 }], [{ key: "a.jpg", bytes: 5 }]), note: "a|b" },
      ],
      start,
      end,
    );
    expect(okRun.ok).toBe(true);
    const lines = okRun.markdown.trim().split("\n");
    expect(lines[0]).toBe("# Simulacro de restauración 2026-11-08T0700Z");
    expect(lines.filter((l) => l.startsWith("| pg/") || l.startsWith("| garage/"))).toHaveLength(2);
    expect(okRun.markdown).toContain("| OK |");
    expect(okRun.markdown).toContain("a/b");
    expect(lines[lines.length - 1]).toBe("Resultado: OK");
    expect(okRun.json).toMatchObject({ setId: "2026-11-08T0700Z", ok: true, durationSeconds: 150 });

    const failed = summarizeDrill(m, [{ key: "pg/vijor_mesa.dump.age", ok: true, counts: compareCounts({ tickets: 3 }, { tickets: 2 }) }], start, end);
    expect(failed.ok).toBe(false);
    expect(failed.markdown).toContain("| FALLÓ |");
    expect(failed.markdown).toContain("sin resultado");
    expect(failed.markdown.trim().split("\n").pop()).toBe("Resultado: FALLÓ");
  });
  it("an item fails on error findings, bad objects or ok=false", () => {
    const m = manifest({ items: [item()] });
    const t = new Date("2026-11-08T09:00:00Z");
    const err = { code: "cipher_sha_mismatch", path: "x", message: "m", severity: "error" as const };
    expect(summarizeDrill(m, [{ key: "pg/vijor_mesa.dump.age", ok: true, findings: [err] }], t, t).ok).toBe(false);
    expect(summarizeDrill(m, [{ key: "pg/vijor_mesa.dump.age", ok: false }], t, t).markdown).toContain("| — |");
    const bad = compareObjects([{ key: "a", bytes: 1 }], []);
    const r = summarizeDrill(m, [{ key: "pg/vijor_mesa.dump.age", ok: true, objects: bad }], t, t);
    expect(r.ok).toBe(false);
    expect(r.markdown).toContain("faltan 1");
  });
});
