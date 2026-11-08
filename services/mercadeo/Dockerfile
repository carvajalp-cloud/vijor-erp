# Build context = repository root:  docker build -f services/mercadeo/Dockerfile -t vijor-mercadeo:dev .
# Phase 6 (ADR-0014): campaigns, follow-up sequences, consent per address and lead attribution. Never talks to a
# provider: it emits mercadeo.mensaje.solicitado and notificaciones sends (simulated outside prod). Heap capped through
# NODE_OPTIONS (runbook §5h); MARKETING_ENABLED and MARKETING_WA_TEMPLATES_REQUIRED default to the safe values outside dev.
FROM node:22-alpine AS base
RUN corepack enable && apk add --no-cache wget
WORKDIR /repo

FROM base AS build
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc ./
# every workspace importer of pnpm-lock.yaml must exist for --frozen-lockfile: the same block in every Dockerfile
COPY packages/config/package.json packages/config/
COPY packages/events/package.json packages/events/
COPY packages/service-kit/package.json packages/service-kit/
COPY packages/sdk/package.json packages/sdk/
COPY packages/ui/package.json packages/ui/
COPY services/catalogo/package.json services/catalogo/
COPY services/ventas/package.json services/ventas/
COPY services/mesa/package.json services/mesa/
COPY services/clientes/package.json services/clientes/
COPY services/notificaciones/package.json services/notificaciones/
COPY services/monitoreo/package.json services/monitoreo/
COPY services/facturacion/package.json services/facturacion/
COPY services/reportes/package.json services/reportes/
COPY services/contabilidad/package.json services/contabilidad/
COPY services/mercadeo/package.json services/mercadeo/
COPY apps/web/package.json apps/web/
COPY apps/erp/package.json apps/erp/
COPY apps/tecnico/package.json apps/tecnico/
COPY apps/portal/package.json apps/portal/
COPY tools/demo/package.json tools/demo/
RUN pnpm install --frozen-lockfile --filter @vijor/mercadeo...
COPY packages ./packages
COPY services/mercadeo ./services/mercadeo
# the kit applies ../drizzle (next to dist/) at boot: the pruned output must carry both
RUN pnpm --filter @vijor/mercadeo... build \
 && pnpm --filter @vijor/mercadeo deploy --prod --legacy /out \
 && test -f /out/dist/main.js && test -f /out/drizzle/meta/_journal.json

FROM node:22-alpine AS runtime
RUN addgroup -S app && adduser -S app -G app && apk add --no-cache wget
WORKDIR /app
COPY --from=build --chown=app:app /out .
USER app
ENV NODE_ENV=production PORT=3000 NODE_OPTIONS=--max-old-space-size=192
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=5 \
  CMD wget -qO- http://127.0.0.1:3000/health/ready || exit 1
CMD ["node", "dist/main.js"]
