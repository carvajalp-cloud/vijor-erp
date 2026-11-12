# Runbook — backups, verification, restore drill and restore

Contract: Phase 7 CONTRACT §2 F3–F4, §9, §14, D15–D20. Tool: `vijor/ops` (`tools/ops`, `ops backup|verify|drill|
restore|retention|daemon`). Proven in Phase 7 on the dev server only, into `/tmp` with a throwaway key (local target
and Azurite); report: `docs/reports/backup-verification-2026-11.md`. Nothing here ran against staging or production.

In staging/prod every ops command runs inside the stack (same networks, same env):

```bash
cd /opt/vijor-erp
OPS="bash infra/compose/vijor.sh prod run --rm --no-deps ops"        # staging: vijor.sh staging run --rm --no-deps ops
```

## When to use

- Understanding what is backed up, when and where (before go-live, for the accountant and the lawyer).
- Taking a manual backup (before a risky change; `deploy.sh prod` takes one automatically).
- Checking a set, reading the monthly drill report, or running a drill by hand.
- Restoring one database, one Garage bucket or Keycloak, or recovering everything on a new host.
- Setting up the Azure storage account and the backup key.

## Who

- Key custody and Azure account: the owner (decisions O4, O5).
- Manual backup, verify, drill: the person on duty.
- **Restore with `--mode replace`**: only with the owner's explicit approval, during a declared incident
  (`incident.md`), never during business hours unless the incident requires it.

## Prerequisites

- The `ops` service runs (daemon) and `BACKUP_*` values are set in the env file (`deploy.md` Step 3).
- For verify-with-decrypt, drill and restore: the age **identity** available on the host in
  `infra/compose/secrets/<env>/backup_age_identity.txt` (see "Key custody").
- **Free disk**: `ops backup` and `ops drill` refuse to start (exit 2, failure metric) when free space in the ops work
  volume is below `BACKUP_MIN_FREE_FACTOR` (2.2) × the size of the last complete set. Check with `df -h /` and
  `docker system df` before a manual run.

## Steps

### What is backed up and what is not (D18)

| Item | How | Object in the set |
|---|---|---|
| 10 module databases + `keycloak` | `pg_dump -Fc`, row counts of every `public` table in the same snapshot | `pg/<db>.dump.age` (11) |
| Roles | `pg_dumpall --globals-only --no-role-passwords` | `pg/globals.sql.age` |
| Garage buckets `contratos`, `facturas`, `reportes`, `fotos`, `firmas`, `respaldos` | rclone copy → tar | `garage/<bucket>.tar.age` (6) |
| Keycloak realm `vijor` | admin partial export (secrets masked; users are in the `keycloak` dump) | `keycloak/realm-vijor.json.age` |
| Manifest | sha256 + sizes of plaintext and ciphertext, row counts, object lists — no secrets | `manifest.json` (plaintext) |
| Completion marker | sha256 of `manifest.json`, written last | `DONE` |

**Not backed up:** NATS streams (the `outbox` tables are the source of truth; streams are 30-day transport — after a
restore, republish), Redis (no correctness depends on it), Prometheus/Loki/Tempo data, Uptime Kuma (re-import
`monitors.json`), the env file and the secret files (they live in the owner's password manager).

Set layout: `<BACKUP_ENV>/<setId>/…` with `setId` = `YYYY-MM-DDTHHMMZ` (UTC). A set without `DONE` is incomplete
and is never restored.

### Schedule and retention

| What | When | Notes |
|---|---|---|
| Backup | daily 02:00 Panamá (07:00 UTC) | `BACKUP_HOUR_PA`; retry at +15 min and +45 min, then next day; alert A16 after 26 h without a complete set |
| Retention | right after each successful backup | never after a failed one |
| Restore drill | monthly, day 1, 04:00 Panamá | `BACKUP_DRILL_DAY`, `BACKUP_DRILL_HOUR_PA`; alert A17 after 35 days without a successful drill |

Retention (D20, GFS in Panamá dates): **7 daily, 4 weekly, 12 monthly, 5 yearly** — in each tier the newest complete
set of each Panamá day / ISO week (Mon–Sun) / month / year. The **yearly tier exists for fiscal records**: DGI
electronic invoices and the accounting books must be kept 5 years (Código Fiscal / Código de Comercio — the
accountant confirms, go-live D). Incomplete sets older than 48 h are deleted; the newest complete set is never
deleted. Same rule for local and Azure. Preview: `$OPS retention --dry-run`.

### Where (targets)

- `BACKUP_TARGET=local` (staging default): the `backups` volume on the same host — protects against mistakes, **not**
  against losing the host.
- `BACKUP_TARGET=azure` (production default): Azure Blob through rclone configured only from env
  (`AZURE_BLOB_SAS_URL` preferred, or `AZURE_BLOB_CONNECTION_STRING`; S18). Nothing in the repository.

### Azure checklist (owner, O4)

1. Storage account (Standard, StorageV2) in the chosen region. **Region vs Ley 81 de 2019:** backups hold personal
   data of customers (contacts, tickets, invoices, signatures); storing them abroad is a transfer of personal data —
   the region and the provider go in the data-processing annex (Annex B of the contract template) and the lawyer
   confirms (go-live C). Redundancy LRS (default) or GRS (second region, also in the annex).
2. Private container `vijor-backups` (anonymous access **off**); "Allow Blob anonymous access" disabled on the account;
   minimum TLS 1.2.
3. **Soft delete** for blobs and containers: 14 days. Optional: a time-based **immutability** policy on the container
   (write-once; the yearly sets then cannot be deleted early — decide with the accountant).
4. SAS: Container → Shared access tokens → permissions **racwdl** (read, add, create, write, delete, list), HTTPS only,
   expiry **≤ 1 year** (put the date in the go-live checklist J and a calendar reminder one month before; rotation:
   `credential-rotation.md` S18). Copy the **container** SAS URL straight into `AZURE_BLOB_SAS_URL` of the env file.
   Never paste it anywhere else.
5. Optional: storage-account firewall allowing only the production host's public IP.
6. Lifecycle management: none (ops retention deletes; a lifecycle rule would fight it). Cool tier optional for >30 days.

### Storage cost and size (critique m6)

Every set contains **full** tars of the Garage buckets (no incremental copies). With 7 + 4 + 12 + 5 = **28 retained
sets**, storage ≈ 28 × (databases + buckets). `fotos` (visit photos) and the PDFs grow every month; review
`vijor_backup_last_set_bytes` in Grafana monthly and the Azure bill quarterly. If the buckets dominate, the owner may
lower the weekly/monthly tiers for buckets later (a code change, not a setting). The ops work volume needs free space
≥ 2.2 × the last set for backups and drills.

### Key custody (O5)

Backups are encrypted with `age` to **public** recipients; a stolen storage account yields nothing readable.

```bash
# On the owner's own computer (offline is best), never on the server, never in a chat:
age-keygen -o vijor-backup.key          # prints "Public key: age1…"
grep -o 'age1[0-9a-z]*' vijor-backup.key   # the public key → BACKUP_AGE_RECIPIENTS in the env file (not secret)
```

- The private key file (`AGE-SECRET-KEY-1…`) goes into the password manager **and** a printed copy in the safe.
  Losing it = every backup is unreadable.
- Restores and drills need the identity on the host in `infra/compose/secrets/prod/backup_age_identity.txt`
  (uid 10001, mode 400). Trade-off of the **monthly automatic drill**:
  - **Default (contract D16): identity kept on the host (read-only secret)** → the daemon drills every month. A fully
    compromised host could then decrypt the sets; the encryption still protects against a compromised storage account.
  - Drill-only second key: a second recipient in `BACKUP_AGE_RECIPIENTS` (comma-separated) whose identity lives on the
    host while the main key stays offline. Same exposure on host compromise, but the main key never touches a server
    and can be kept for disaster recovery only.
  - No identity on the host (empty file): the daemon's drill fails, A17 fires after 35 days; the owner runs the drill
    by hand monthly (mount, `$OPS drill`, empty the file again).
- Rotation of the key: `credential-rotation.md` S19.

### Manual backup

```bash
$OPS backup                         # full set + retention; exit 0 = DONE written
$OPS backup --only pg:vijor_facturacion,garage:facturas   # partial set (kept 48 h, verifiable, restorable)
```

Partial sets (made with `--only`): retention keeps them **48 h** and then deletes them; they **never count as
complete** for retention (they never replace a daily/weekly/monthly/yearly set and never protect against A16); and
`--set latest` **does not pick them** unless `--only` asks for their items (`verify` and `drill` without `--only` take
the newest *full* set). To use a partial set on purpose, name it: `--set <setId>`.

### Verify a set

```bash
$OPS verify --set latest --no-decrypt    # DONE, age header, ciphertext sha256 and size (no key needed)
$OPS verify --set latest                 # + decrypt and plaintext sha256 (needs the identity)
```

### Monthly drill and its report

The daemon's drill (or `$OPS drill --set latest`) downloads the newest complete set, checks ciphertext and plaintext
sha256, restores every database into `drill_<db>_<yyyymmddhhmm>`, compares row counts with the manifest, extracts the
Garage tars to scratch and compares object lists and sizes, checks the realm clients (`erp`, `portal`, `tecnico`,
`clientes-service`, `vijor-ops`), drops every drill database and the scratch (also on failure), and writes
`drill/<stamp>.json` + `.md` next to the set.

**The drill creates 11 `drill_*` databases on the production Postgres at 04:00 Panamá** (CPU, disk and I/O for a few
minutes; it is why the drill runs at night). Check none is left: 

```bash
bash infra/compose/vijor.sh prod exec -T postgres psql -U vijor_admin -d postgres -Atc "select datname from pg_database where datname like 'drill\_%' or datname like 'restore\_%'"
```

Read the report (owner, monthly — go-live J): list the set, then fetch the `.md` with the same tool as the daemon:
`$OPS verify --set latest --no-decrypt` names the set; the report is `prod/<setId>/drill/<stamp>.md` in the container
(Azure portal → container → that path → Download), or in the `backups` volume for the local target.

### What `restore --mode replace` does (exact CLI behaviour)

1. **Databases**: each selected database is restored first into `restore_<db>_<stamp>` and its row counts compared
   with the manifest; then the **live database is renamed `<db>_pre_<stamp>`** and the restored one takes its name.
   The `_pre_` copy is kept: drop it after verification (step 7 below), or pass `--drop-previous` to drop it at once.
2. **Buckets**: the set's objects are **copied back** into the bucket; **extra objects are not deleted** (objects
   created after the set stay).
3. **Roles (`pg_globals`) and the realm JSON are never replaced automatically**: `--only globals` or
   `--only keycloak` is refused. Roles come from the postgres init on an empty data directory (passwords from the env
   file); Keycloak is restored through its database (§Restore Keycloak).
4. Refused with `BACKUP_ENV=dev`, without `--confirm <env>` equal to `BACKUP_ENV`, or without the identity file.
5. **Which set `--set latest` picks** (`chooseReplaceSet` in `tools/ops/src/commands/restore.ts`):
   - without `--only`: the newest **full** set (the same set `verify` and `drill` pick), and every database and
     bucket in it is restored;
   - with `--only`: the newest complete set that contains **at least one** of the selected items. A recent partial
     set (`backup --only …`, kept 48 h) can win, and then only the selected items it holds are restored.
   Good practice: name the set (`--set <setId>`, read from `$OPS verify --set latest --no-decrypt`) whenever `--only`
   lists more than one item, and always in production incidents, so the restore is exactly the set you checked.

### Restore one database (`--mode replace`)

Use when one module's data must go back to the last good set (logical corruption, bad manual change). Approved by the
owner; announced (`incident.md` §Communication).

1. Choose the set: the newest complete one **before** the problem (`$OPS verify --set <setId> --no-decrypt`).
2. Put the identity on the host (`backup_age_identity.txt`, uid 10001, mode 400) if it is not there.
3. Stop the module's service (its consumers keep their durable position in NATS; producers' outbox rows stay):
   ```bash
   bash infra/compose/vijor.sh prod stop <svc>
   ```
4. Restore (the live database is renamed `<db>_pre_<stamp>`, kept unless `--drop-previous`):
   ```bash
   $OPS restore --mode replace --set <setId> --only pg:vijor_<svc> --confirm prod
   ```
   The restore goes first into `restore_<db>_<stamp>`, row counts are compared with the manifest, then the swap
   happens. Roles and the realm are never replaced.
5. Start the service: `bash infra/compose/vijor.sh prod up -d --no-deps <svc>`; wait for `healthy`.
6. Rebuild what depends on that data (events emitted after the set's time are **not** in the restored database):

| Restored module | After the restore |
|---|---|
| catalogo | `$OPS admin catalogo POST /api/v1/admin/republish` (rebuilds the read models of ventas and the others) |
| clientes | `$OPS admin clientes POST /api/v1/admin/republish` (read models of mesa, facturacion, reportes, mercadeo…) |
| mesa | `$OPS admin mesa POST /api/v1/admin/extra-visits/republish`; review tickets opened after the set's time (WhatsApp messages of that window are in notificaciones) |
| ventas, facturacion | no republish endpoint: records created after the set's time are lost in that module; reconcile by hand from the other modules (leads in notificaciones, payments in the gateway, invoices at the PAC — the CUFE is authoritative) |
| contabilidad | entries rebuild from facturacion events still in the stream (30 days); older documents: re-post from source documents |
| reportes, mercadeo, notificaciones | consumers replay from their durable position; check `/api/v1/status` `lag` 0 |
| integraciones (Phase 8) | its read model replays from `integraciones-on-clientes`; after a restore run clientes `POST /api/v1/admin/republish` and integraciones `POST /api/v1/admin/resync` (every customer re-sent to NetOps; idempotent PUT). Deliveries received after the set's time are re-sent by NetOps only if it retries them; ask NetOps to resend the window if needed |

   Shortcut for the catalogo and mesa rows (and clientes with the flag): the standalone republish of `deploy.sh`, which
   deploys nothing and takes no pre-deploy backup:
   `bash infra/deploy/deploy.sh prod <current tag> --only post --yes` (add `--republish-clientes` after a clientes
   restore).

7. When everything is verified (hours later): drop the kept copy
   `bash infra/compose/vijor.sh prod exec -T postgres psql -U vijor_admin -d postgres -c 'drop database "vijor_<svc>_pre_<stamp>"'`.

Durables keep their position: a restored consumer database does not see events it already acked before the set's
time again — that is why the table above lists the republish endpoints.

### Restore a Garage bucket

```bash
$OPS restore --mode replace --set <setId> --only garage:<bucket> --confirm prod
```

Objects of the set are copied back (objects created after the set are kept). Stop the writers of that bucket first
(`facturas`: facturacion; `contratos`, `firmas`: ventas; `reportes`: reportes; `fotos`: mesa).

### Restore Keycloak

Users, credentials (passwords, OTP) and sessions live in the `keycloak` **database**: restore it like a module
database (`--only pg:keycloak`, with `keycloak` stopped). The realm JSON in the set is a **reference** only (to
compare settings); never re-import it over a running realm (`--import-realm` skips existing realms anyway).

### Full disaster recovery on a new host

Targets: **RPO 24 h** (last nightly set), **RTO 4 h**.

1. New host per `deploy.md` Steps 1–6 (same topology, same env file and secret files from the password manager,
   identity in place, `BACKUP_TARGET=azure` with a valid SAS).
2. Start infrastructure only: `bash infra/deploy/deploy.sh prod <tag> --only infra --first-install --yes`.
3. Restore every database and bucket of the newest full set (empty databases are created by the postgres init).
   Name the set first (`$OPS verify --set latest --no-decrypt` prints the newest full set) and pass it as `<setId>`:
   with a multi-item `--only`, `latest` could resolve to a partial set (rule 5 above). Without `--only`,
   `$OPS restore --mode replace --set latest --confirm prod --drop-previous` restores the whole newest full set in one
   command (same result; the explicit form below lets you check each group):
   ```bash
   $OPS restore --mode replace --set <setId> --only pg:keycloak,pg:vijor_catalogo,pg:vijor_ventas,pg:vijor_clientes,pg:vijor_mesa,pg:vijor_integraciones,pg:vijor_notificaciones,pg:vijor_facturacion,pg:vijor_contabilidad,pg:vijor_mercadeo,pg:vijor_reportes --confirm prod --drop-previous
   $OPS restore --mode replace --set <setId> --only garage:contratos,garage:facturas,garage:reportes,garage:fotos,garage:firmas,garage:respaldos --confirm prod
   ```
4. Deploy the rest in order: `bash infra/deploy/deploy.sh prod <tag> --skip infra --republish-clientes --yes`
   (the `post` group republishes catalogo and mesa; clientes with the flag). NATS starts empty: outbox rows not yet
   published are sent again; read models are rebuilt by the republishes.
5. DNS: point the records to the new host (`cutover.md` §2 TTL rules); certificates are issued on the first requests.
6. Verify: smoke test (`deploy.md` Step 11), `$OPS drill --set latest`, flags in the ERP equal to before (the
   catalogo database holds them).

## Verification

- Grafana `vijor-overview`: last backup age < 26 h, last drill age < 35 days; `vijor_backup_sets_complete` ≥ 1.
- `$OPS verify --set latest` exits 0; the monthly drill `.md` says OK with equal counts.
- After a restore: service healthy, counts as expected, the republish steps done, no new dead letters (`incident.md`
  §VijorEventosMuertos commands).

## Rollback/abort

- A failed `restore --mode replace` before the swap leaves the live database untouched (it only drops its
  `restore_*` copy). After the swap, the previous data is still there as `<db>_pre_<stamp>`: stop the service and
  rename it back (`alter database "vijor_<svc>" rename to "vijor_<svc>_bad"; alter database "vijor_<svc>_pre_<stamp>" rename to "vijor_<svc>"`).
- Never delete `*_pre_*` databases or the identity until the restored module is verified.
- Never run `docker compose down -v` — it deletes the volumes, including the local backups.

Last reviewed: 2026-11-08 (Phase 7, not yet executed)
