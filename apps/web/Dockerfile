# Build context = repository root:  docker build -f apps/web/Dockerfile -t vijor-web:dev .
# Next.js standalone output, non-root, healthcheck. Public NEXT_PUBLIC_* values are baked at build time (--build-arg).
FROM node:22-alpine AS base
RUN corepack enable && apk add --no-cache wget
WORKDIR /repo

FROM base AS build
ARG NEXT_PUBLIC_SITE_URL=https://vijornetworks.com
ARG NEXT_PUBLIC_WHATSAPP=50761124242
ARG NEXT_PUBLIC_TURNSTILE_SITE_KEY
ENV NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL NEXT_PUBLIC_WHATSAPP=$NEXT_PUBLIC_WHATSAPP NEXT_PUBLIC_TURNSTILE_SITE_KEY=$NEXT_PUBLIC_TURNSTILE_SITE_KEY NEXT_TELEMETRY_DISABLED=1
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
RUN pnpm install --frozen-lockfile --filter @vijor/web...
COPY packages ./packages
COPY apps/web ./apps/web
RUN pnpm --filter @vijor/web build

FROM node:22-alpine AS runtime
RUN addgroup -S app && adduser -S app -G app && apk add --no-cache wget
WORKDIR /app
ENV NODE_ENV=production PORT=3100 HOSTNAME=0.0.0.0 NEXT_TELEMETRY_DISABLED=1
COPY --from=build --chown=app:app /repo/apps/web/.next/standalone ./
COPY --from=build --chown=app:app /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=app:app /repo/apps/web/public ./apps/web/public
COPY --from=build --chown=app:app /repo/apps/web/content ./apps/web/content
USER app
EXPOSE 3100
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=5 CMD wget -qO- http://127.0.0.1:3100/ >/dev/null || exit 1
CMD ["node", "apps/web/server.js"]
