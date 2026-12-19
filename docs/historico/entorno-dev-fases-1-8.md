# Entorno de desarrollo anterior (fases 1–8)

Obsoleto desde la migración a Oracle (12-12-2026); se conserva como referencia. El entorno vigente está en `CLAUDE.md`.

## Running things
- **Since Phase 8 development runs only in the WSL distro `vijor-erp` on the owner's PC** (repo `/home/pablo/vijor-erp`, user `pablo`, Node 22 via nvm, Docker Desktop integration; runbook `dev.md` §5j). The server `20.1.179.127` is production-to-be and off limits for development; never ssh to it. The PC also runs the unrelated Vijor NetOps (ports 80, 443, 5432, 6379, `C:\dev\netops`): never touch it; the ERP dev Postgres is on **127.0.0.1:5433** and Redis on **127.0.0.1:6390**. Where older text below says "the server" or "/tmp on the server", read "the WSL distro".
- Until Phase 7 everything ran on the server `20.1.179.127` (ADR-0008): repo at `/data/vijor-erp` (symlink `~/vijor-erp`), VS Code Remote-SSH, user `vilmai`.
- Toolchain on the server (nothing global beyond what was there): Node 22 via nvm (`.nvmrc`), `corepack pnpm` (aliased as `pnpm` below), Docker 29 + Compose. Over non-interactive SSH, prefix `export PATH="$HOME/.nvm/versions/node/v22.23.1/bin:$PATH"`.
- `pnpm install` → `pnpm stack:up` (profiles core+auth+pdf; **never `edge` on the server** — the host Caddy serves the holding page and is the only edge) → `pnpm --filter @vijor/<svc> dev`.
- Reach dev ports through VS Code port forwarding: Postgres 5432, NATS 4222/8222, Redis 6379, Garage S3 3900 / admin 3903, Keycloak 8080, Gotenberg 3005, apps 3100–3103, Grafana 3200 (obs profile, on demand only — RAM).
- Secrets only in `.env` files (ignored, mode 600) — each service documents its variables in `.env.example`. Line endings LF (`.gitattributes`).
