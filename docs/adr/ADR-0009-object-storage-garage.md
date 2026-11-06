# ADR-0009 — Object storage: Garage instead of MinIO

**Status:** accepted (2026-11-06, Phase 0) · **Deciders:** owner (pending confirmation at the Phase 0 gate), Claude

## Context
The brief fixes MinIO as the S3-compatible store for contracts, invoices, reports, photos, signatures and backups. When the dev stack was first started on the server (2026-11-06) the pulls failed: `minio/minio` and `minio/mc` no longer exist on Docker Hub ("pull access denied … repository does not exist") and `quay.io/minio/minio` answers 401. MinIO stopped publishing community images in 2025; there is no supported image to pin. Per brief §2 ("si algo es inviable, explícalo y propón alternativa") this ADR records the replacement.

## Decision
Use **Garage** (`dxflrs/garage`, pinned `v2.1.0`, AGPL-3.0, by Deuxfleurs) as the S3-compatible object store in every environment.

- One node, `replication_factor = 1`, SQLite metadata engine; S3 API on `3900`, admin API on `3903` (both internal; Caddy proxies `s3.<host>` → `garage:3900` only where a public endpoint is needed).
- Secrets only via environment: `GARAGE_RPC_SECRET`, `GARAGE_ADMIN_TOKEN`, and the services' key `S3_ACCESS_KEY` / `S3_SECRET_KEY` (Garage's fixed formats: `GK` + 24 hex, 64 hex).
- `garage-init` (a `node:22-alpine` one-shot using the admin API v2) assigns the layout, imports the services' key, creates the six buckets and grants read/write/owner. Idempotent, so it runs on every `up`.
- Services talk to it with the AWS SDK v3 (`forcePathStyle: true`, region `garage`), which is the same code path as Azure Blob's S3-compatible gateways or any other S3 store; no Garage-specific API is used by application code.

## Alternatives considered
- **RustFS** (`rustfs/rustfs`, Apache-2.0): MinIO look-alike with console; too young (first releases mid-2025) to bet the ERP's documents on.
- **Versity S3 Gateway** (`versity/versitygw`): simple and light, but a gateway over POSIX rather than a store; fewer users.
- **SeaweedFS / Zenko CloudServer**: heavier than the server's 3.8 GB budget justifies.
- **Azure Blob directly**: no local/offline dev, vendor-specific SDK, and the brief keeps Azure Blob for backups only.

## Consequences
- RAM: Garage idles at ~40–60 MB (MinIO needed ~200 MB); the dev stack budget in `docs/phase-0-proposal.md` goes down, not up.
- No web console: buckets and keys are managed by `garage-init` and the `garage` CLI (`docker compose exec garage /garage bucket list`); an admin page in the ERP (Phase 6) will cover day-to-day browsing if needed.
- Versioning/object lock are not available; the backup policy (Phase 7) relies on dated objects plus the Azure Blob copy, as already planned.
- If the owner prefers a MinIO-like product, swapping is a compose + `.env` change: application code only uses the S3 API.
