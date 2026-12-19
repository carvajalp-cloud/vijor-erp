---
name: desplegar
description: Despliega servicios del ERP Vijor en producción (VM core de Oracle, ambiente compose «staging») desde main ya fusionado. Solo cuando Pablo escribe /desplegar.
disable-model-invocation: true
---
Argumentos: los servicios a desplegar (ej. `ventas erp`). Producción = ambiente `staging` en la VM core 10.20.1.182.

## Antes
1. El cambio está en un **PR fusionado en `main`** y Pablo dio el OK a este despliegue (servicios y alcance). Si no, parar.
2. En la VM: `cd ~/vijor-erp && git status --short` vacío y `git pull --ff-only origin main`. Nunca editar archivos aquí.
3. Etiqueta nueva `oNN` = la siguiente a la más alta de `infra/compose/state/staging.tags`.

## Construir
4. `nohup bash tools/docker/build-images.sh --tag oNN <servicios> > /tmp/bNN.log 2>&1 &`
   Esperar a que el log termine en `all N image(s) built` (se necesita ≥ 12 GB libres y `MemAvailable ≥ 1800 MB` por cada app Next).
5. El build **no** cambia las etiquetas: `sed -i -E "s/^(TAG_(VENTAS|ERP))=.*/\1=oNN/" infra/compose/state/staging.tags` (con los servicios del despliegue, en mayúsculas).

## Desplegar
6. Orden consumer-first si hay eventos nuevos (events → clientes/notificaciones → mesa → facturacion → … → apps → edge; `docs/runbooks/deploy.md`).
7. `bash infra/compose/vijor.sh staging up -d --no-deps <servicios>`
8. A los ~45 s: `docker ps` muestra `(healthy)` para cada uno y `docker logs vijor-staging-<svc>-1 2>&1 | grep -c '"level":50'` da 0.

## Después
9. Borrar imágenes viejas (regla «solo lo gratis»): por servicio, `docker images vijor/<svc>` menos la etiqueta nueva → `docker rmi`, y `docker image prune -f`.
10. Catálogo: si cambió el catálogo, **nunca el seed completo** (reescribe precios). Script puntual por stdin: `docker exec -i vijor-staging-catalogo-1 node --input-type=module - < script.mjs` (importa `./dist/...`, luego republish).
11. Web: se publica sola al fusionar a `main` (Workers Builds). Comprobar en el sitio con un parámetro anti-caché. Si el build de Cloudflare falla y `bash tools/e2e/run-web-cf.sh` pasa en la VM con la foto real del catálogo (`CATALOG_SNAPSHOT_URL=https://api.vijornetworks.com/catalogo/v1`), relanzar con el deploy hook (`SITE_DEPLOY_HOOK_URL` de `.env.staging`, sin imprimirlo).
12. Plantillas de Meta nuevas: registrarlas y avisar a Pablo cuáles quedan por aprobar.
13. Informar a Pablo: servicios, etiqueta, salud, errores en 0 y qué probar él.

Rollback: volver las etiquetas a la anterior en `staging.tags` y repetir el paso 7 (por eso no se borra la imagen anterior hasta confirmar la salud).
