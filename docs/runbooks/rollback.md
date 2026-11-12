# Runbook — rollback (code and configuration)

Contract: Phase 7 CONTRACT §2 F2, D6. Script: `infra/deploy/rollback.sh`. Not executed against staging or production
in Phase 7; the automatic rollback of `deploy.sh` was rehearsed on the dev server (`vijor-rehearsal`, image
`p7-broken`).

## When to use

- A release is deployed and healthy but misbehaves (errors, wrong behaviour, performance) and the previous version was
  good.
- `deploy.sh` stopped half-way and you want the already-updated components back on the previous tag too.
- An edge (Caddy) or Keycloak image change must be undone.

Not for data: a code rollback never brings data back. Deleted or corrupted data → `backup-restore.md`.

## Who

The owner or the person on duty (`go-live-checklist.md` J). Production rollbacks are announced in the operations
channel before and after (templates in `incident.md` §Communication).

## Prerequisites

- SSH to the host; checkout at `<repo>` (`/opt/vijor-erp`); `/etc/vijor-host` names the environment.
- The previous images are still on the host (`docker image ls vijor/<name>`) — do not prune image tags of the last
  two releases (`docker image prune` without `-a` only removes dangling layers).
- `infra/compose/state/<env>.tags.prev` exists (written by `deploy.sh`), or you know the tag to go back to.

## Steps

### 1. Read the deployed state

```bash
cd /opt/vijor-erp
cat infra/compose/state/prod.tags          # what runs now: VIJOR_TAG, TAG_<NAME>=…, ABSENT_COMPONENTS=…
cat infra/compose/state/prod.tags.prev     # the tag each component had before its last deploy
docker image ls --format '{{.Repository}}:{{.Tag}} {{.CreatedSince}}' | grep '^vijor/'
```

`state/<env>.tags` is passed to compose as a second `--env-file` by `vijor.sh`; a component without a `TAG_<NAME>`
line runs `VIJOR_TAG`. web's tags carry the environment suffix (`<tag>-prod`).

### 2. Roll back one component

```bash
bash infra/deploy/rollback.sh prod <component> --yes                 # to its tag in state/prod.tags.prev
bash infra/deploy/rollback.sh prod <component> --to <tag> --yes      # to an explicit tag
```

The script sets `TAG_<NAME>`, runs `up -d --no-deps`, waits for health and prints a summary. Production asks you to
type `prod`.

Order when several components go back: **reverse** of `infra/deploy/order.txt` (apps first, then mercadeo,
contabilidad, integraciones, reportes, facturacion, ventas, mesa, notificaciones/clientes, catalogo). A consumer must
never be older than what its producers already emit: if the release added an enum value, roll back the producer
first, then the consumer.

**Phase 8 release (ADR-0016)**: once `retire-monitoreo.sh --copied` dropped the old database, stream and role, the
monitoring service **cannot** be rolled back (its images still exist, its data does not; the dump and the hand-over
CSVs are in the backup tree and OneDrive). Before that step a rollback of the Phase-8 release is the normal one (the
consumers of `integraciones.*` simply stop receiving; `clientes.usuarios.actualizados {netops_count}` is understood by
the Phase-7 facturacion too). That is why `deploy.md` runs the destructive half of the retirement last.

### 3. Roll back everything of the last release

```bash
bash infra/deploy/rollback.sh prod all --yes
```

`all` = every first-party component that has a previous tag, in reverse deploy order.

### 4. Why the previous code runs on the newer schema

Migrations are applied on boot, forward-only and **additive** (expand/contract): new columns are nullable or have
defaults, nothing is dropped or renamed in the same release that stops using it. The previous release therefore runs
on the newer schema; Drizzle never "down-migrates". A destructive change is never shipped without a two-release plan
(release N stops using the column, release N+1 drops it), so rolling back one release is always safe. If a release
note says otherwise, it names its own rollback procedure.

### 5. Keycloak and the realm

- Image rollback: `bash infra/deploy/rollback.sh prod keycloak --yes` (same database; Keycloak 26.2.x patch releases
  are compatible). Never roll back across a Keycloak **minor** upgrade: restore the `keycloak` database instead
  (`backup-restore.md` §Restore Keycloak).
- Realm configuration: `--import-realm` **never overwrites** an existing realm, so redeploying an older
  `realm-vijor.production.json` changes nothing. Undo a realm change in the admin console (from an allow-listed IP),
  or through the admin API with GET → modify → PUT of the full representation (a partial PUT resets omitted fields).
  Admin events (enabled in production) show who changed what.

### 6. Edge (Caddy)

```bash
bash infra/deploy/rollback.sh prod edge --yes      # previous vijor/edge tag (config is baked into the image)
```

The certificates live in the `edgedata` volume and survive. The legacy-redirect snippet is part of the image too.
For T2, the **host** Caddy is not part of this script: its rollback is in `cutover.md` §7.

### 7. Configuration-only rollback

An environment change (for example `PORTAL_MFA_ENFORCED=true` → `false`, or an adapter `real` → `simulated`):

```bash
nano infra/compose/.env.production          # restore the previous value (keep a dated copy before every edit:
                                            #   cp -p .env.production .env.production.<yyyymmdd-hhmm>, mode 600)
bash infra/compose/vijor.sh prod config -q && bash infra/compose/vijor.sh prod up -d --no-deps <component…>
```

Never switch `WHATSAPP_MODE` / `EMAIL_MODE` back to `simulated` in production: notificaciones refuses to boot
(`adapters.md` boot-refusal table). A portal MFA switch-off must change the one shared line and recreate portal **and**
every service.

## Verification

- Summary of `rollback.sh` shows each component healthy on the expected tag.
- `cat infra/compose/state/prod.tags` shows the rolled-back tags.
- Smoke test of `deploy.md` Step 11; no alert firing after 15 minutes; Grafana `vijor-services` restarts flat.

## Rollback/abort

- A rollback that fails its health wait leaves the component on the tag it tried; run `rollback.sh` again with
  `--to <tag known good>` or redeploy the release with `deploy.sh … --only <component>`.
- If neither version boots, the cause is usually data or configuration: read `vijor.sh prod logs <component>` and go
  to `incident.md` §First 15 minutes.

Last reviewed: 2026-11-08 (Phase 7, not yet executed)
