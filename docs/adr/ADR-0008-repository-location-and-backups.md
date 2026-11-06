# ADR-0008 — Where the repository and the dev environment live, and how the design is backed up

Status: **accepted (amended by the owner, 2026-11-06)** · Date: 2026-11-06

## Context
The brief says "in this empty repository". The owner's PC has no Node, Git or Docker and the brief forbids global installs; the Azure host `20.1.179.127` was wiped on 2026-11-05 precisely to host this project and already has Node 22 (nvm), Git and Docker 29 + Compose. The owner decided: **everything is installed and developed on that server, not on the PC.** The owner's standing rule "files, scripts and backups always in OneDrive" still applies to documents.

## Decision
- The repository lives on the server at **`/data/vijor-erp`** (the 98 GB data disk; the root disk is 29 GB), owned by `vilmai`, with a convenience symlink `~/vijor-erp`. The owner works in **VS Code Remote-SSH** on that folder; ports (apps, Keycloak, MinIO console, Grafana) are reached through VS Code port forwarding during development.
- A **private GitHub repository `carvajalp-cloud/vijor-erp`** is the durable copy of the code (and the CI/GHCR home); every commit is pushed.
- **The host Caddy remains the single edge** (it serves the holding page on `vijornetworks.com` and the 301s). The compose `caddy` service is in profile `edge` and is **not started on the server**; it exists for a future PC/dev stack. Staging/prod routing is added to the host Caddy in Phase 7.
- **Dev stack on the server runs with profiles `core`, `auth`, `pdf` only** (≈2.6 GB at the limits set in `compose.dev.yml`); the `obs` profile is started on demand and never together with heavy builds, because the host has 3.8 GB RAM until the hosting decision of the proposal §7 is taken.
- **OneDrive keeps the human artefacts**: at each phase approval, `docs/` is copied to `OneDrive - Lajavrac SA\Proyectos\vijor-erp\<phase>\` (from the server with `scp`, or by the owner from VS Code). Secrets never go to OneDrive or to the repository (`.env*` ignored; `.env.example` only). Line endings are LF everywhere (`.gitattributes`), so files edited from Windows never break shell scripts on the server.

## Consequences
- No toolchain on the PC; the PC is a thin client (VS Code + SSH).
- The server is dev today and prod tomorrow: the dev stack must be torn down (`pnpm stack:down`) before Phase 7 installs staging/prod, or the hosting decision moves dev elsewhere.
- Two places to look, with a clear rule: code → GitHub (pushed from the server); documents → OneDrive (copied from `docs/`).
