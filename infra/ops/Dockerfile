# vijor/ops — backups, restores, drills, retention and the ops checks/renderers (CONTRACT §6.4, D15).
# Build context = repository root (the root .dockerignore excludes infra/, docs/, .env files; this Dockerfile is
# always sent by -f):
#   docker build -f infra/ops/Dockerfile -t vijor/ops:<tag> --build-arg GIT_SHA=$(git describe --always --dirty) .
# Legacy builder only (no BuildKit features): no RUN --mount.
ARG NODE_IMAGE=node:22.23.4-alpine3.24@sha256:0e1754758c2df4cfa3e68d59e2e1b7374bb7fd9ea6328eaaacf15cc934af8202

FROM ${NODE_IMAGE} AS base
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /repo

FROM base AS build
# The whole (ignore-filtered) workspace: every importer's package.json is present, so the frozen lockfile always
# matches (no hand-kept COPY list that drifts when a package is added).
COPY . .
RUN pnpm install --frozen-lockfile --filter @vijor/ops...
RUN pnpm --filter @vijor/ops build \
 && pnpm --filter @vijor/ops deploy --prod --legacy /out \
 && test -f /out/dist/cli.js \
 && rm -rf /out/src /out/test /out/*.tsbuildinfo /out/vitest*.mjs /out/eslint.config.mjs /out/tsconfig*.json

FROM ${NODE_IMAGE} AS runtime
ARG GIT_SHA=unknown
LABEL org.opencontainers.image.title="vijor-ops" org.opencontainers.image.revision="${GIT_SHA}"
# Exact versions resolved with `apk policy` in the pinned image (2026-11-08; postgresql16-client 16.16-r0 on 2026-12-12,
# 16.15-r0 left the Alpine repository).
# The server is Postgres 16.x (16.15 on 2026-12-12): pg_dump/pg_restore must be 16.x, same or newer minor.
RUN apk add --no-cache postgresql16-client=16.16-r0 age=1.3.2-r1 rclone=1.75.2-r0 \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn-* /usr/local/bin/yarn /usr/local/bin/yarnpkg \
 && addgroup -S -g 10001 app && adduser -S -u 10001 -G app app \
 && mkdir -p /work /backups /obs-config \
 && chown 10001:10001 /work /backups /obs-config && chmod 700 /work /backups && chmod 755 /obs-config
# /obs-config (755) is the mount point of the `obsconfig` volume written by the `obs-config` one-shot
# (`render-obs --out /obs-config`) and read by Prometheus/Alertmanager (uid 65534); /work and /backups stay 700.
WORKDIR /app
COPY --from=build --chown=10001:10001 /out .
USER 10001:10001
# RCLONE_CONFIG points to a file that never exists: remotes come only from RCLONE_CONFIG_<REMOTE>_* variables.
ENV NODE_ENV=production GIT_SHA=${GIT_SHA} OPS_WORK_DIR=/work BACKUP_LOCAL_DIR=/backups OPS_METRICS_PORT=9105 \
    RCLONE_CONFIG=/nonexistent/rclone.conf HOME=/tmp
EXPOSE 9105
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 CMD wget -qO- http://127.0.0.1:9105/healthz >/dev/null || exit 1
ENTRYPOINT ["node", "dist/cli.js"]
CMD ["daemon"]
