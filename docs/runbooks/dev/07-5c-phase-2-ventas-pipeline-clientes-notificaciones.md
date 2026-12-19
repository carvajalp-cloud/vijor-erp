## 5c. Phase 2: ventas pipeline, clientes, notificaciones, ERP
```
for s in catalogo ventas mesa clientes notificaciones; do (cd services/$s && nohup node --env-file=.env dist/main.js > /tmp/$s.log 2>&1 &); done
(cd services/catalogo && node --env-file=.env dist/seed.js)      # also republishes catalogo.* → ventas read models
bash infra/keycloak/seed-dev-users.sh                            # once: dev users (admin@vijor.test …, password vijor-dev-2026) + service-account roles
(cd apps/erp && corepack pnpm exec next start -p 3101)           # ERP → forward 3101 AND 8080 (Keycloak login runs in the browser)
pnpm demo:phase2                                                 # lead → quote → acceptance → contract → OTP → signature → account → welcome
pnpm e2e                                                         # web: forms, booking, quote acceptance + signature
pnpm e2e:erp                                                     # ERP: Keycloak login, lead, quote
```
Ports: clientes 3012 · notificaciones 3015 · erp 3101. Each service's `.env` from its `.env.example`; ventas needs `S3_ACCESS_KEY/S3_SECRET_KEY` (root `.env`), clientes needs `KEYCLOAK_CLIENT_SECRET` (= `CLIENTES_SERVICE_SECRET`) and `REDIS_URL`, notificaciones runs `WHATSAPP_MODE=simulated` / `EMAIL_MODE=simulated` until the credentials arrive (messages are visible in the ERP → Mensajes). WhatsApp inbound in dev: `POST http://localhost:3015/api/v1/dev/whatsapp/inbound {"from":"+5076…","text":"…"}`.

