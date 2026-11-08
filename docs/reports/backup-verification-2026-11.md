# Backup verification report — 2026-11 (Phase 7, dev server)

Proof that the `vijor/ops` image backs up, encrypts, verifies and restores every component of the system
(CONTRACT §2 F3–F4, §9, D15–D20). Run on the dev server (`20.1.179.127`, 2 vCPU / 3.8 GB) on **2026-11-08** against
the dev stack, into a throwaway local target and a throwaway Azurite container. **Dev data only; no data values are
reproduced here** — only sizes, durations, table/row/object counts and results. Nothing was deployed; no Azure
resource, real credential or production key was used. The throwaway age key, the target and every scratch file were
deleted at the end (`/tmp/vijor-p7-ops` removed, no `drill_*`/`restore_*` database left, no `vijor-p7-*` container).

## Setup

| Item | Value |
|---|---|
| Image | `vijor/ops:p7` (revision label `17a250e-dirty`, user `10001:10001`, 111 MB as reported by `docker image inspect`) |
| Tools in the image | `pg_dump (PostgreSQL) 16.15` (server 16.15), `age v1.3.2`, `rclone v1.75.2` |
| Encryption | `age`, one throwaway X25519 recipient generated in `/tmp/vijor-p7-ops/key` (mode 600), deleted after the run |
| Targets | `local` (`/tmp/vijor-p7-ops/target`) and `azure` through rclone against `mcr.microsoft.com/azure-storage/azurite:3.34.0` (public development account, container `vijor-backups`, loopback/dev network only) |
| Invocation | one-shot `docker run --rm --network vijor_default -u <vilmai> …` per command (`backup`, `verify`, `drill`, `retention`); the daemon was not started |

## Backup (set `dev/2026-11-08T1139Z`, full)

Started 11:39:04Z, finished 11:40:02Z — **58 s**, **19 items**, **178.2 MB** encrypted (186 882 577 bytes);
manifest 535 KB (plaintext, no secrets); `DONE` = sha256(manifest.json) ✔; every object starts with
`age-encryption.org/v1` (19/19) ✔. Row counts taken inside the dump's exported snapshot.

| Object | Plain bytes | Encrypted bytes | Tables | Rows | Objects | Drill |
|---|---:|---:|---:|---:|---:|---|
| `pg/vijor_catalogo.dump.age` | 449 158 | 449 454 | 12 | 7 008 | | OK |
| `pg/vijor_ventas.dump.age` | 1 292 861 | 1 293 365 | 17 | 15 511 | | OK |
| `pg/vijor_clientes.dump.age` | 2 077 293 | 2 077 989 | 13 | 11 304 | | OK |
| `pg/vijor_mesa.dump.age` | 4 105 270 | 4 106 462 | 22 | 35 006 | | OK |
| `pg/vijor_monitoreo.dump.age` | 1 115 562 | 1 116 034 | 15 | 11 449 | | OK |
| `pg/vijor_notificaciones.dump.age` | 2 327 923 | 2 328 683 | 11 | 26 628 | | OK |
| `pg/vijor_facturacion.dump.age` | 1 533 409 | 1 533 977 | 25 | 20 756 | | OK |
| `pg/vijor_contabilidad.dump.age` | 360 759 | 361 039 | 13 | 6 657 | | OK |
| `pg/vijor_mercadeo.dump.age` | 722 862 | 723 238 | 17 | 17 652 | | OK |
| `pg/vijor_reportes.dump.age` | 807 351 | 807 743 | 19 | 21 691 | | OK |
| `pg/keycloak.dump.age` | 370 031 | 370 311 | 88 | 3 340 | | OK |
| `pg/globals.sql.age` (roles, no passwords) | 1 912 | 2 112 | | | 12 roles | OK |
| `garage/contratos.tar.age` | 110 689 280 | 110 716 488 | | | 1 763 | OK |
| `garage/facturas.tar.age` | 58 654 720 | 58 669 224 | | | 2 692 | OK |
| `garage/reportes.tar.age` | 2 190 848 | 2 191 576 | | | 48 | OK |
| `garage/fotos.tar.age` | 68 096 | 68 312 | | | 43 | OK |
| `garage/firmas.tar.age` | 1 536 | 1 736 | | | 0 | OK |
| `garage/respaldos.tar.age` | 1 536 | 1 736 | | | 0 | OK |
| `keycloak/realm-vijor.json.age` (partial export) | 62 898 | 63 098 | | | 11 clients | OK |

Slowest steps: `contratos` 25 s and `facturas` 11 s (bucket copy + tar + age); every database 1–3.5 s.

## Verify (`ops verify --set latest`)

11 s; 19 items downloaded, ciphertext sha256/size and — with the identity — plaintext sha256/size equal to the
manifest: **0 errors, 0 warnings**.

## Restore drill (`ops drill --set latest`)

11:40:14Z → 11:40:44Z — **30 s**. Each database restored with `pg_restore --no-owner --role=<owner>
--single-transaction` into `drill_<db>_202611081140`, row counts compared with the manifest (**0 mismatches in
all 11 databases**, 177 002 rows in 252 tables), each drill database dropped; each bucket tar extracted and its
object list and sizes compared (**0 missing, 0 extra, 0 size differences**, 4 546 objects); the realm JSON parsed
and the clients `erp`, `portal`, `tecnico`, `clientes-service`, `vijor-ops` found. Report stored next to the set
(`drill/202611081140.json|.md`). **Resultado: OK.** Drill databases left afterwards: **0**.

## Retention

`ops retention --dry-run`: keep 1 (`2026-11-08T1139Z`, `newest`), delete 0. A synthetic incomplete set
`2026-01-01T0700Z` (no `DONE`, older than 48 h) was then deleted by `ops retention` (`incomplete_stale`, 2 objects)
while the real set was kept.

## Azure path (Azurite)

`MemAvailable` 1 445 MB ≥ 900 MB → run. `ops backup --only pg:vijor_catalogo` with `BACKUP_TARGET=azure` (rclone
remote from environment variables only, no config file): 3 s, 449 454 bytes, partial set `dev/2026-11-08T1141Z`;
`ops drill --only pg:vijor_catalogo`: 12 tables, 7 008 rows, counts equal — **OK** in 1 s; `ops verify`: 0 errors.
Container removed afterwards.

## Integration tests (inside `vijor/ops`, against the dev stack)

`vitest run --config vitest.int.config.mjs` in the image: `daemon.int.test.ts` 8 ✔, `retention.int.test.ts` 2 ✔,
`backup-local.int.test.ts` 1 ✔ (partial set: one database, roles, one bucket, realm → verify → drill),
`realm-export.int.test.ts` 1 ✔ (dev realm export sanitized: 0 secrets, 0 errors) — 12 passed, Azurite file skipped
in that run; with Azurite running, `azurite.int.test.ts` 2 ✔.

## What this proves and what it does not

- Proves: the full set layout of §9.4, snapshot-consistent row counts, encryption to public recipients only,
  verification without and with the private key, exact restores of every database, bucket and the realm, cleanup of
  every drill database, GFS retention including stale incomplete sets, and the Azure adapter against the Blob API.
- Does not prove (owner actions, go-live checklist): a real Azure storage account (region vs Ley 81 de 2019, SAS
  scope and expiry, soft delete / immutability), the owner's offline key custody, the monthly drill of production at
  04:00 Panamá, restore time of production-sized buckets (the full-tar cost grows with `contratos` and `facturas`:
  ~169 MB per set in dev today, × 28 retained sets), `restore --mode replace` (refused with `BACKUP_ENV=dev`; proven
  in the isolated rehearsal by the compose lane).

## Re-run after fix round 1 (2026-11-08 13:22Z)

Same procedure, image rebuilt (`vijor/ops:p7`, 111 MB, user `10001:10001`, `/obs-config` 755): full set
`dev/2026-11-08T1322Z` — 19 items, 178.2 MB encrypted, 52 s, 19/19 objects `age-encryption.org/v1`, `DONE` =
sha256(manifest) ✔; verify 0 errors (9 s); drill **OK 19/19** in 28 s (database row counts moved slightly with the
dev data since the first run, e.g. ventas 15 518, mesa 35 063, notificaciones 26 822, facturacion 20 792,
mercadeo 17 748, reportes 21 876, keycloak 3 130; buckets contratos 1 763, facturas 2 692, reportes 48, fotos 43;
realm 11 clients — each equal to its manifest); retention dry run + stale incomplete set deleted; in-image
integration tests 12 passed / 2 skipped (Azurite) and Azurite run 2/2; Azurite backup + drill of `vijor_catalogo` OK
(12 tables, 7 008 rows); 0 `drill_*`/`restore_*` databases left; `/tmp/vijor-p7-ops` removed; no `vijor-p7-*`
container left.

Last run: 2026-11-08 13:25Z (Phase 7, ops-app lane, fix round 1).
