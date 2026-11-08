# ADR-0006 — API style, SDK generation and the edge (Caddy)

Status: proposed · Date: 2026-11-06 · **Superseded for the portal host by ADR-0013** (Phase 5): the customer portal is a BFF and its host proxies no `/api/<module>` route; the ERP and public hosts keep the routes below.

## Context
Each module exposes a versioned REST API; four apps consume them; the brief fixes Caddy with one host per app and `/api/<module>` routes.

## Decision
- Every service serves `/api/v1/...` (NestJS `VersioningType.URI`), documents itself with OpenAPI (`@nestjs/swagger`) at `/api/v1/openapi.json`, validates every input with Zod (`nestjs-zod`), and returns RFC 9457 problem details on errors.
- **`packages/sdk`** is generated from those OpenAPI documents (`openapi-typescript` + `openapi-fetch`): typed clients per module, used by the apps and by tests. Regenerated in CI; a drift fails the build.
- **Caddy routes by host, then by path**: `erp.vijornetworks.com/api/mesa/*` → `mesa:3000/api/*`. The public host `vijornetworks.com` only mounts `/api/catalogo` (GET) and `/api/ventas` (POST leads, visit requests) — the rest is simply not reachable from the internet on that host. Same-origin for browsers, so CORS is closed (`WEB_ORIGINS` lists only the four hosts).
- Rate limits at the edge (Caddy) per host/path and in-service (`@nestjs/throttler`) on public endpoints; Cloudflare Turnstile + honeypot verified server-side in `ventas` for public forms.
- Health: `/health/live` (process) and `/health/ready` (database, NATS, Redis) in every service; Docker healthchecks and Caddy upstream checks use `/health/ready`.

## Consequences
- Adding a module = add a Caddy route block and a stream; no app changes beyond consuming the new SDK client.
- The public attack surface is two read/write paths on one host; everything else requires a Keycloak token.
