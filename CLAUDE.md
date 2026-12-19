# Vijor Networks: ERP y sitio web

## Qué es
Monorepo pnpm con el ERP de Vijor Networks y su sitio público. El contrato de arquitectura está en `docs/phase-0-proposal.md` y `docs/adr/`.

| Carpeta | Qué es | Cómo se publica |
|---|---|---|
| `apps/web` | Sitio público vijornetworks.com (Next.js en Cloudflare Workers, catálogo como foto del momento del build) | Solo al fusionar a `main`: Workers Builds del Worker `vijor-web`. El catálogo también lo reconstruye con el deploy hook |
| `apps/erp`, `apps/portal`, `apps/tecnico` | ERP (erp.), portal del cliente (portal.) y app del técnico (tecnico.), Next.js 15 | Imagen Docker, con `/desplegar` |
| `services/*` | Módulos NestJS 11, una base de datos cada uno | Imagen Docker, con `/desplegar` |
| `packages/*` | Código compartido; `@vijor/events` = contratos de eventos | Va dentro de cada imagen |
| `infra/*`, `tools/*` | Compose, Caddy, Keycloak, scripts | — |

## Entornos
| | Dónde | Regla |
|---|---|---|
| Desarrollo y pruebas | Copia de trabajo `~/wt-o3` en la VM *core* de Oracle 10.20.1.182 (se entra por el Bastion) | Una rama por cambio; nunca `main` |
| **Producción** | Misma VM: checkout `~/vijor-erp` (siempre igual a `origin/main`) + Docker Compose en el ambiente llamado **`staging`**. El nombre es histórico: **es producción**, no existe otro staging. Imágenes `vijor/<svc>:oNN`; etiquetas en `infra/compose/state/staging.tags` | Nada cambia sin **PR fusionado en `main` y OK explícito de Pablo**. Se despliega solo con `/desplegar` |
| Web | Cloudflare (Worker `vijor-web`, rutas de zona de vijornetworks.com) | Igual: solo desde `main` fusionado |

La VM de Azure 20.1.179.127 y el WSL del PC ya no existen (historia en `docs/historico/entorno-dev-fases-1-8.md`).

## Comandos
- Pruebas por carpeta (lint, typecheck, test; levanta Postgres, NATS, Redis y Gotenberg desechables): `DIRS="services/ventas apps/erp" bash tools/dev/test-dirs.sh`. Las fallas conocidas del entorno están en la cabecera del script.
- Web como la corre Cloudflare: `bash tools/e2e/run-web-cf.sh [--no-build] [spec]` (`home.spec` falla en este runner, no es regresión).
- Node en la VM: `export PATH="$HOME/.nvm/versions/node/v22.23.1/bin:$PATH"`; `corepack pnpm …`.
- Migraciones: `pnpm --filter <svc> db:generate` (ver `.claude/rules/migraciones.md`).
- Imágenes y despliegue: `/desplegar` (`.claude/skills/desplegar/SKILL.md`).
- Demos: `pnpm demo:<fase>` (`demo:servicios`, `demo:phase13`, …).

## Reglas que no se negocian
- **GitHub primero**: rama `feat/` `fix/` `chore/` `docs/` → pruebas en verde → push de la rama → PR → Pablo fusiona → recién ahí se despliega. Nunca push a `main`, nunca `--force`. En el servidor no se edita nada: solo baja `main`.
- **Sin deploy sin el OK de Pablo**, ni siquiera de un arreglo pequeño.
- **Secretos** solo en `infra/compose/.env.staging` del servidor y en la bóveda; nunca en git, logs, fixtures ni mensajes. Archivos `.env` con modo 600; cada servicio documenta sus variables en `.env.example`. `AUTH_DEBUG` nunca se define en el servidor. Finales de línea LF.
- **Solo lo gratis** en Oracle y Cloudflare: nada de respaldos ni versiones viejas allá; los respaldos van al PC de Pablo. Tras desplegar, borrar las imágenes que no estén en uso.
- **Regla de oro**: ningún texto al cliente promete velocidad, SLA, 24/7 ni tiempos si la bandera de contenido correspondiente no está ON. Las banderas se cambian solo con `PUT /api/v1/flags/:key` y solo cuando lo que prometen ya está probado; las que dependen de NetOps siguen OFF. Ningún texto menciona créditos de SLA ni del operador.
- **El operador (carrier) nunca se nombra al cliente** fuera del contrato.
- **WhatsApp**: si el cliente escribe primero, se contesta; escribir primero necesita el OK de Pablo. Solo ayuda sobre Vijor Networks, con límites contra abuso. Número público y de la API: +507 6569-0050. `NOTIF_INTERNAL_WHATSAPP` (6112-4242, avisos internos) no se toca.
- **Catálogo en producción**: nunca el seed completo (reescribe precios); solo scripts puntuales + republish.
- No usar a Inchcape para pruebas.
- Textos legales marcados «pendiente revisión de abogado»; una versión nueva de plantilla de contrato va a las listas de ventas y de facturacion.
- Pedidos del chat (`docs/chat/`): al empezar, `git fetch origin`, fusionar las ramas `origin/chat/*` nuevas **en la rama de trabajo** (llegan a `main` por PR) y trabajar `docs/chat/PENDIENTES.md` en orden (procedimiento en `docs/chat/README.md`). Si una tarea choca con el código o con este archivo, parar y preguntar.
- Cada fase termina con pruebas en verde, README de cada módulo tocado y demo guiada, y **espera el «aprobado» de Pablo** antes de seguir.

## Estilo
- Idioma: código, identificadores, commits y docs técnicas en **inglés**; todo lo que lee una persona en el producto (pantallas, correos, WhatsApp, PDF) en **español de Panamá, de «tú»**, sin siglas técnicas en páginas públicas. Los textos viven en `apps/*/messages/es-PA.json`, nunca escritos en los componentes.
- ERP con poco texto: ayudas de una línea, flujo directo; pensado primero para el celular (botones grandes, 390 px).
- Un servicio **nunca importa otro servicio ni una app**; solo paquetes `@vijor/*` (eslint `import/no-restricted-paths`). Se hablan por eventos NATS (ADR-0003) y leen datos ajenos solo de sus read models (ADR-0004).
- Dentro de un servicio: `src/domain` (reglas puras, sin I/O, con pruebas) → `src/application` → `src/infrastructure` (Drizzle, NATS, HTTP) → `src/http` (controladores, DTO Zod) → `src/events` (consumidores). Las dependencias apuntan hacia adentro.
- Eventos: contratos solo en `packages/events` (Zod); asunto `<module>.<entity>.<event>.v<N>`, stream `VIJOR_<MODULE>`. El productor escribe en `outbox` en la misma transacción; el consumidor inserta primero en `inbox` (idempotente). Nunca publicar desde un controlador. Cambio incompatible = versión `.vN+1`, la vieja se mantiene una entrega.
- Datos: Drizzle; esquema en `src/infrastructure/db/schema.ts`; migraciones en `services/<svc>/drizzle/`, aplicadas al arrancar. Toda tabla con `tenant_id`, `created_at`, `updated_at` (+ `created_by/updated_by` si cambia). Dinero `numeric(12,2)` + moneda; cuentas solo en `domain/` con `decimal.js`.
- Reglas de negocio (SLA, precios, descuentos, prorrateo, garantía, visitas) en `domain/` con ≥ 90 % de líneas cubiertas.
- Commits Conventional Commits en inglés (`feat(mesa): …`), pequeños. Nunca subir `.env`, llaves, dumps ni SDK generado (el CI falla).
- Parches en la VM: scripts con reemplazos exactos que verifican que el texto existe una sola vez.

## Dónde está la documentación
- Reglas por carpeta (se cargan solas al tocar esos archivos): `.claude/rules/` (web, servicios, ventas y contratos, mesa, facturación, portal y reportes, contabilidad y mercadeo, infra, integraciones, migraciones).
- Procedimientos: `.claude/skills/desplegar/`.
- Runbooks: `docs/runbooks/` (`dev.md`, `deploy.md` y otros grandes son un índice con un archivo por sección).
- Modelo de datos `docs/data-model.md` y catálogo de eventos `docs/events-catalog.md` (índices).
- Planes por fase `docs/phase-*-plan.md`; decisiones `docs/adr/`; pedidos del chat `docs/chat/`.
