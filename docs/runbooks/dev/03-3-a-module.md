## 3. A module
```
cd services/catalogo && cp .env.example .env          # once
pnpm --filter @vijor/catalogo db:generate              # after schema changes → drizzle/*.sql (commit them)
(cd services/catalogo && pnpm exec tsx --env-file=.env src/seed.ts)   # real catalogue (`pnpm db:seed` alone does not read .env)
pnpm --filter @vijor/catalogo dev                      # http://localhost:3010/api/v1/docs
pnpm --filter @vijor/catalogo test                     # unit + integration (stack must be up)
```
Admin endpoints need a Keycloak token (`KEYCLOAK_*` in `.env`) or `AUTH_DISABLED=true` (dev/test only).

