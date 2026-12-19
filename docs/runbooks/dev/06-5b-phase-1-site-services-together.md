## 5b. Phase 1: site + services together
```
for s in catalogo ventas mesa; do (cd services/$s && nohup node --env-file=.env dist/main.js > /tmp/$s.log 2>&1 &); done   # or pnpm --filter @vijor/<svc> dev
(cd services/catalogo && node --env-file=.env dist/seed.js); (cd services/mesa && node --env-file=.env dist/seed.js)
pnpm --filter @vijor/web dev            # http://localhost:3100  (or build + start for the production bundle)
pnpm demo:phase1                        # site → booking → saga → lead → flag toggle
pnpm e2e                                # Playwright (official container, --network host): forms + booking
pnpm lighthouse                         # Lighthouse mobile → docs/reports/ (target ≥ 90)
```
Ports: catalogo 3010 · ventas 3011 · mesa 3013 · web 3100. Each service's `.env` comes from its `.env.example` (`AUTH_DISABLED=true` in dev only).

