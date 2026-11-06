# ADR-0001 — Monorepo and tooling

Status: proposed · Date: 2026-11-06

## Context
Ten services, four front ends and five shared packages, built and operated by one person. The brief fixes pnpm workspaces + Turborepo, strict TypeScript, Node, and forbids global installs on the development machine (§8.6).

## Decision
- **pnpm 10 workspaces + Turborepo 2** for task graph, caching and `--filter` builds of only what changed.
- **TypeScript 5 `strict`**, `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess` via `packages/config/tsconfig.base.json`.
- **Node 22 LTS** in every image (`node:22-alpine`); `.nvmrc` = `22`; `engines.node >= 22`. The dev PC runs Node 24, which satisfies the range.
- **pnpm through corepack** (`corepack pnpm …`), which ships with Node — nothing is installed globally.
- Shared presets in `packages/config`: eslint (typescript-eslint, import order, no cross-service imports rule), prettier, vitest base config.
- Scripts at the root: `pnpm dev`, `pnpm build`, `pnpm test`, `pnpm lint`, `pnpm typecheck`, `pnpm gen:service <name>`, `pnpm demo:phase<N>`.

## Consequences
- One `pnpm install` for the whole repo; Turborepo caches per package so CI only rebuilds what a commit touched.
- An eslint rule enforces the architecture: `services/*` may import only from `packages/*`, never from another service or app.
- Corepack keeps the machine clean, at the cost of typing `corepack pnpm` (aliased in `CLAUDE.md`).
