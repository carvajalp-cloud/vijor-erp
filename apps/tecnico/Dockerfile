# Build context = repository root:  docker build -f apps/tecnico/Dockerfile -t vijor-tecnico:dev .
# Technician PWA (Next.js standalone). public/ carries the hand-written service worker (ADR-0010).
FROM node:22-alpine AS base
RUN corepack enable && apk add --no-cache wget
WORKDIR /repo

FROM base AS build
ENV NEXT_TELEMETRY_DISABLED=1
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
COPY apps/web/package.json apps/web/
COPY apps/erp/package.json apps/erp/
COPY apps/tecnico/package.json apps/tecnico/
COPY tools/demo/package.json tools/demo/
RUN pnpm install --frozen-lockfile --filter @vijor/tecnico...
COPY packages ./packages
COPY apps/tecnico ./apps/tecnico
RUN pnpm --filter @vijor/tecnico build

FROM node:22-alpine AS runtime
RUN addgroup -S app && adduser -S app -G app && apk add --no-cache wget
WORKDIR /app
ENV NODE_ENV=production PORT=3103 HOSTNAME=0.0.0.0 NEXT_TELEMETRY_DISABLED=1
COPY --from=build --chown=app:app /repo/apps/tecnico/.next/standalone ./
COPY --from=build --chown=app:app /repo/apps/tecnico/.next/static ./apps/tecnico/.next/static
COPY --from=build --chown=app:app /repo/apps/tecnico/public ./apps/tecnico/public
USER app
EXPOSE 3103
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=5 CMD wget -qO- http://127.0.0.1:3103/login >/dev/null || exit 1
CMD ["node", "apps/tecnico/server.js"]
