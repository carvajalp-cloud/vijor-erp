## 6. Tests and quality gates
`pnpm lint` · `pnpm typecheck` · `pnpm test` (Turborepo runs every package; on the shared dev server use `pnpm test --concurrency=1` with the services stopped, see §5d). Domain code must keep ≥ 90 % line coverage (`packages/config/vitest.base.mjs`); mesa, integraciones (Phase 8), facturacion, reportes, clientes, contabilidad, mercadeo and (Phase 7) ops enforce it with `vitest run src/domain --coverage` (90 % lines / 85 % branches).

