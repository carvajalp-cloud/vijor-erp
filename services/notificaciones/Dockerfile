# Build context = repository root:  docker build -f services/notificaciones/Dockerfile -t vijor-notificaciones:dev .
FROM node:22-alpine AS base
RUN corepack enable && apk add --no-cache wget
WORKDIR /repo

FROM base AS build
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc ./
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
COPY apps/web/package.json apps/web/
COPY apps/erp/package.json apps/erp/
COPY tools/demo/package.json tools/demo/
RUN pnpm install --frozen-lockfile --filter @vijor/notificaciones...
COPY packages ./packages
COPY services/notificaciones ./services/notificaciones
RUN pnpm --filter @vijor/notificaciones... build \
 && pnpm --filter @vijor/notificaciones deploy --prod --legacy /out

FROM node:22-alpine AS runtime
RUN addgroup -S app && adduser -S app -G app && apk add --no-cache wget
WORKDIR /app
COPY --from=build --chown=app:app /out .
USER app
ENV NODE_ENV=production PORT=3000
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=5 \
  CMD wget -qO- http://127.0.0.1:3000/health/ready || exit 1
CMD ["node", "dist/main.js"]
