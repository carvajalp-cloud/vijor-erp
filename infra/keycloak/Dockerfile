# vijor/keycloak — Keycloak with the production realm baked in (contract §6.4, D27).
# Build context = infra/keycloak (the root .dockerignore excludes infra; infra/keycloak/.dockerignore sends only the realm):
#   docker build -f infra/keycloak/Dockerfile -t vijor/keycloak:<tag> --build-arg GIT_SHA=$(git describe --always --dirty) infra/keycloak
# Runtime: `start --optimized --import-realm` against Postgres (KC_DB_URL, KC_DB_USERNAME, KC_DB_PASSWORD, KC_HOSTNAME, KC_PROXY_HEADERS
# and the realm placeholders ERP_URL, PORTAL_URL, TECNICO_URL, KEYCLOAK_URL, CLIENTES_SERVICE_SECRET, VIJOR_OPS_SECRET, KC_SMTP_*
# come from the compose env). --import-realm skips a realm that already exists, so later deploys never overwrite production changes.
ARG KC_IMAGE=quay.io/keycloak/keycloak:26.2.5@sha256:4883630ef9db14031cde3e60700c9a9a8eaf1b5c24db1589d6a2d43de38ba2a9

FROM ${KC_IMAGE} AS builder
ENV KC_DB=postgres KC_HEALTH_ENABLED=true KC_METRICS_ENABLED=true
RUN /opt/keycloak/bin/kc.sh build

FROM ${KC_IMAGE} AS runtime
ARG GIT_SHA=unknown
LABEL org.opencontainers.image.title="vijor-keycloak" org.opencontainers.image.revision="${GIT_SHA}"
ENV KC_DB=postgres KC_HEALTH_ENABLED=true KC_METRICS_ENABLED=true
# --chown keeps /opt/keycloak writable for uid 1000 (a `start-dev` check re-augments; the base image's owner is 1000:0)
COPY --from=builder --chown=1000:0 /opt/keycloak/ /opt/keycloak/
COPY --chown=1000:0 realm-vijor.production.json /opt/keycloak/data/import/
USER 1000
EXPOSE 8080 9000
STOPSIGNAL SIGTERM
# the image has no curl/wget; bash's /dev/tcp against the management port (9000) is the documented probe
HEALTHCHECK --interval=15s --timeout=5s --start-period=90s --retries=10 CMD ["bash", "-c", "exec 3<>/dev/tcp/127.0.0.1/9000 && printf 'GET /health/ready HTTP/1.0\\r\\nHost: localhost\\r\\n\\r\\n' >&3 && grep -q UP <&3"]
ENTRYPOINT ["/opt/keycloak/bin/kc.sh"]
CMD ["start", "--optimized", "--import-realm"]
