---
paths:
  - "services/*/drizzle/**"
  - "services/*/src/infrastructure/db/schema.ts"
---
# Migraciones (Drizzle)

- Se generan con `pnpm --filter <svc> db:generate` en cuanto el esquema está final; nunca se regenera una migración después de aplicada (en cualquier ambiente). Se aplican solas al arrancar el servicio (advisory lock).
- **Siempre reversibles**: cada migración trae, en el PR, cómo deshacerla (SQL inverso o pasos). Preferir cambios aditivos: columna nueva con valor por defecto o nula, índice nuevo, tabla nueva.
- **Nunca borrar columnas ni tablas** (ni `DROP`, `RENAME`, `DROP CONSTRAINT`, `SET NOT NULL` sobre datos existentes, `ALTER … TYPE` que pierda datos ni `TRUNCATE`) sin un respaldo de esa base en OneDrive (`Proyectos\vijor-erp\respaldos`) y el OK explícito de Pablo. Primero se deja de usar en el código (una entrega), después se borra.
- Un valor nuevo de enum o un campo opcional que cambia comportamiento llega primero a los consumidores y después a los productores (despliegue consumer-first, D38).
- Toda tabla nueva: `tenant_id`, `created_at`, `updated_at` (+ `created_by/updated_by` si cambia).
