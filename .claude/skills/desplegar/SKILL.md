---
name: desplegar
description: Despliega servicios del ERP Vijor en producción (VM core de Oracle, ambiente compose «staging») desde main ya fusionado. Solo cuando Pablo escribe /desplegar.
disable-model-invocation: true
---
Servicios a desplegar: $ARGUMENTS (ej. `ventas erp`). Producción = ambiente `staging` en la VM core 10.20.1.182.

## Antes
1. El cambio está en un **PR fusionado en `main`** y Pablo dio el OK a este despliegue (servicios y alcance). Si no, parar.
2. En la VM: `cd ~/vijor-erp && git status --short` vacío y `git pull --ff-only origin main`. Nunca editar archivos versionados aquí (`infra/compose/state/*` está ignorado por git).
3. Etiqueta nueva `oNN`: la siguiente a la más alta que exista en `docker images 'vijor/*'` **y** en `infra/compose/state/staging.tags` (nunca reutilizar una).
4. Si el PR trae una migración que borra o cambia datos: respaldo de esa base en OneDrive (`Proyectos\vijor-erp\respaldos`) antes de seguir (`.claude/rules/migraciones.md`).

## Construir
5. `nohup bash tools/docker/build-images.sh --tag oNN <servicios> > /tmp/bNN.log 2>&1 &`
   Esperar a que el log termine en `all N image(s) built` (≥ 12 GB libres y `MemAvailable ≥ 1800 MB` por cada app Next).
6. Guardar las etiquetas actuales para el rollback: `cp infra/compose/state/staging.tags /tmp/staging.tags.antes-oNN`.
7. El build **no** cambia las etiquetas: `sed -i -E "s/^(TAG_(VENTAS|ERP))=.*/\1=oNN/" infra/compose/state/staging.tags` (los servicios del despliegue, en mayúsculas).

## Desplegar
8. Si hay eventos o enums nuevos, orden consumer-first (events → clientes/notificaciones → mesa → facturacion → … → apps → edge; `docs/runbooks/deploy.md`) y comprobar la salud de cada grupo antes del siguiente.
9. `bash infra/compose/vijor.sh staging up -d --no-deps <servicios>`
10. A los ~45 s: `docker ps` muestra `(healthy)` para cada uno, `docker logs vijor-staging-<svc>-1 2>&1 | grep -c '"level":50'` da 0, y `GET https://api.vijornetworks.com/catalogo/v1/flags` sigue igual que antes.

## Después
11. Catálogo: si cambió, **nunca el seed completo** (reescribe precios). Script puntual por stdin: `docker exec -i vijor-staging-catalogo-1 node --input-type=module - < script.mjs` (importa `./dist/...`, luego republish).
12. Web: se publica sola al fusionar a `main` (Workers Builds). Comprobar en el sitio con un parámetro anti-caché. Si el build de Cloudflare falla y `bash tools/e2e/run-web-cf.sh` pasa en la VM con `CATALOG_SNAPSHOT_URL=https://api.vijornetworks.com/catalogo/v1`, se relanza (es el mismo despliegue ya aprobado) sin imprimir la URL:
    `U="$(grep -m1 '^SITE_DEPLOY_HOOK_URL=' infra/compose/.env.staging | cut -d= -f2- | tr -d '"')"; curl -fsS -o /dev/null -w '%{http_code}\n' -X POST "$U"` (nunca con `set -x`).
13. Informar a Pablo: servicios, etiqueta, salud, errores en 0, plantillas de Meta pendientes y qué probar él.
14. Limpieza (regla «solo lo gratis»), **cuando Pablo confirme que todo funciona**: por servicio, `docker images vijor/<svc>` menos la etiqueta nueva → `docker rmi`, luego `docker image prune -f`.

## Rollback
Antes de la limpieza: `cp /tmp/staging.tags.antes-oNN infra/compose/state/staging.tags` y repetir el paso 9. Las migraciones ya aplicadas **no** se deshacen así: revisar el SQL inverso del PR antes de volver a la imagen anterior. Después de la limpieza: reconstruir la etiqueta anterior desde su commit.
