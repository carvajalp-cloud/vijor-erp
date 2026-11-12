#!/usr/bin/env bash
# One database + one role per module, least privilege (ADR-0002, data-model.md).
# Runs ONCE by the postgres image on an empty data directory. Passwords come from
# PG_PASS_<MODULE> (dev defaults below are for the dev compose only).
set -euo pipefail

# Phase 8 (ADR-0016): integraciones replaces the retired monitoring module (its old database is dropped only by
# infra/deploy/retire-monitoreo.sh, never here).
MODULES="catalogo ventas clientes mesa integraciones notificaciones facturacion contabilidad mercadeo reportes"

for m in $MODULES; do
  var="PG_PASS_$(echo "$m" | tr '[:lower:]' '[:upper:]')"
  pass="${!var:-${m}_dev_password}"
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<SQL
    DO \$\$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${m}') THEN
        CREATE ROLE "${m}" LOGIN PASSWORD '${pass}';
      END IF;
    END \$\$;
    SELECT 'CREATE DATABASE vijor_${m} OWNER "${m}"'
      WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'vijor_${m}')\gexec
    REVOKE CONNECT ON DATABASE vijor_${m} FROM PUBLIC;
    GRANT CONNECT ON DATABASE vijor_${m} TO "${m}";
SQL
done

# Keycloak's own database (every environment runs Keycloak on Postgres, dev included).
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<SQL
  DO \$\$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'keycloak') THEN
      CREATE ROLE keycloak LOGIN PASSWORD '${PG_PASS_KEYCLOAK:-keycloak_dev_password}';
    END IF;
  END \$\$;
  SELECT 'CREATE DATABASE keycloak OWNER keycloak'
    WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'keycloak')\gexec
SQL

echo "vijor: databases and roles ready for: $MODULES + keycloak"
