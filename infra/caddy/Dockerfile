# vijor/edge — Caddy + caddy-ratelimit (CONTRACT §6.4, D12). Build context = infra/caddy (critique B2: the root
# .dockerignore excludes infra):
#   docker build -f infra/caddy/Dockerfile -t vijor/edge:<tag> --build-arg GIT_SHA=$(git describe --always --dirty) infra/caddy
# Legacy builder only (no RUN --mount). Bases pinned by tag and index digest (resolved 2026-11-08).
# Optional DNS-01 provider module for the apex certificate before T0 (owner decision O2/O14, default empty — B6):
#   --build-arg CADDY_DNS_MODULE=github.com/caddy-dns/<provider>@<pinned version>
ARG CADDY_BUILDER_IMAGE=caddy:2.10.2-builder-alpine@sha256:4cff3ae272ea05842adb4546e35961e4947aeea65f80fa1eb62a35b960e84971
ARG CADDY_IMAGE=caddy:2.10.2-alpine@sha256:4c6e91c6ed0e2fa03efd5b44747b625fec79bc9cd06ac5235a779726618e530d

FROM ${CADDY_BUILDER_IMAGE} AS build
# github.com/mholt/caddy-ratelimit, commit of 2026-06-12 (requires caddy v2.10.0; module has no release tag since v0.1.0).
ARG CADDY_RATELIMIT_COMMIT=5625512f24f6f59d6f64fb3aafe5eecff0b286db
ARG CADDY_DNS_MODULE=
RUN set -eu; \
    dns=""; if [ -n "${CADDY_DNS_MODULE}" ]; then dns="--with ${CADDY_DNS_MODULE}"; fi; \
    xcaddy build --output /usr/bin/caddy-vijor --with "github.com/mholt/caddy-ratelimit@${CADDY_RATELIMIT_COMMIT}" ${dns}; \
    /usr/bin/caddy-vijor list-modules | grep -qx 'http.handlers.rate_limit'; \
    /usr/bin/caddy-vijor version

FROM ${CADDY_IMAGE} AS runtime
ARG GIT_SHA=unknown
LABEL org.opencontainers.image.title="vijor-edge" org.opencontainers.image.revision="${GIT_SHA}"
# Replace the binary (no file capabilities: ports 80/443 come from the namespaced sysctl
# net.ipv4.ip_unprivileged_port_start=0 set by compose, so cap_drop ALL + no-new-privileges keep working).
COPY --from=build /usr/bin/caddy-vijor /usr/bin/caddy
COPY entrypoint.sh /usr/local/bin/vijor-edge-entrypoint
RUN addgroup -S -g 10001 app && adduser -S -u 10001 -G app -h /data app \
 && mkdir -p /data/caddy /config/caddy \
 && chown -R 10001:10001 /data /config \
 && rm -f /etc/caddy/Caddyfile \
 && chmod 0555 /usr/local/bin/vijor-edge-entrypoint
COPY prod /etc/caddy
RUN chmod -R a+rX,go-w /etc/caddy
USER 10001:10001
ENV XDG_DATA_HOME=/data XDG_CONFIG_HOME=/config
EXPOSE 80 443 8088
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 CMD wget -qO- http://127.0.0.1:8081/healthz >/dev/null || exit 1
ENTRYPOINT ["/usr/local/bin/vijor-edge-entrypoint"]
CMD ["caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]
