## 7. New module
`pnpm gen:service <name>` → `corepack pnpm install` → `node tools/docker/gen-dockerfiles.mjs` → edit schema → `db:generate` → declare events in `packages/events` → compose entries (`infra/compose/stack.yml`, overlays, `infra/deploy/order.txt`) and edge routes only when the module receives webhooks.

