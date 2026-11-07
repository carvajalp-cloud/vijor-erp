# apps/erp — ERP interno

Next.js 15 (App Router) with Keycloak SSO (Auth.js, client `erp`, PKCE). Server components call the modules with the user's access token (`src/lib/api.ts`); mutations are server actions (`src/lib/actions.ts`). No business rule lives here: every number comes from a service.

## Screens (Phase 2)
`/` dashboard (pipeline, contracts, messages) · `/leads` (by stage), `/leads/new`, `/leads/[id]` (data, visit, timeline, stage/owner/notes, **quoter** with live totals from ventas, quotes and contracts) · `/cotizaciones` + detail (send/resend, public link) · `/contratos` (in signature + in force) + detail (legal data, signature evidence, resend link) · `/clientes` + detail (contacts, sites, contracts, cancellation with guarantee) · `/mensajes` (WhatsApp/email log, simulated mode notice) · `/agenda` (visits, free slots, block ranges) · `/catalogo` (plan prices, promise flags, equipment).

## Screens (Phase 3: help desk and monitoring)
Data from mesa (`MESA_URL`, 3013) and monitoreo (`MONITOREO_URL`, 3014). Panels where an empty fallback would mislead (help desk, SLA, monitoring) load through `apiResult` and show **"servicio no disponible en este momento"** (`data-testid="unavailable"`) when the service is down; a 403 says the user has no access.
- `/` dashboard: the Phase-2 tiles and `Pipeline` unchanged, plus a **Mesa de ayuda** section (open, unassigned, SLA at risk, breached this month, visits today, missing check-ins) and "Ver la cola".
- `/tickets` the single queue (WhatsApp, monitoring, link outages, manual) with filters (status, priority, channel, assignee, text) and the SLA cell (state, due time / business minutes left, "Escalado 60/90", "Sitio vencido", "simulado") · `/tickets/new` (two steps: customer, then the ticket) · `/tickets/[id]` (SLA box, customer, linked monitoring, timeline, on-site visits; reply, internal note, status, assign, classification, "Cliente del ticket" for admin/coordinador, schedule visit at a covered site of the account, resolve, close, cancel visit). The monitoring panel finds a link incident by its id (`link:<incidentId>` ref), so a ticket opened after the first one was closed still shows its outage; a ticket without a customer gets a hint instead of the visit form (mesa needs the account).
- `/monitoreo`: "Modo simulado" banner while Tactical RMM is not connected, blind-control and unmonitored-internet-site warnings, an account selector, agents (toggle "Se factura"), open alerts (customers' alerts filtered by monitoreo) and "Alertas sin cliente", backups, link monitors (per-row edit, deactivate), link incidents, monthly device counts, "Nuevo monitor de enlace"; a full page says "Se muestran los primeros N". "Ver ticket" on incidents, monitors and backups opens mesa's open ticket for that `link:`/`backup:` ref, else monitoreo's stored id. Admin job buttons (count devices, check backups, probe links — the due ones, or one chosen monitor now —, book preventive visits, SLA sweep); the dev simulator panel only when monitoreo `/status.devTools`.
- `/clientes/[id]` tabs `?tab=resumen|tickets|equipos|visitas`: summary (+ "Usuarios contados (monitoreo)" per support contract), the account's tickets (+ "Nuevo ticket"), equipment (add, edit, retire; "Última conexión" of RMM rows is the agent's check-in from monitoreo, mesa's inventory value only as a labelled fallback), included visits of the month and the visit list.
- `/agenda`: today's (from 00:00 Panamá) and upcoming visits with kind, customer, technician, ticket link, status and "Sin llegada marcada"; warning when the holiday list is about to end. Block ranges are Panamá time.
- `/catalogo`: the RMM-dependent promises (`monitoreo_antivirus`, `respaldo_nube`, `usuario_adicional_automatico`, `confidencialidad_bitacora`) can be switched ON only when monitoreo `/status.mode` is `real` (N35); switching OFF always works.
- `/inventario`: all customers' equipment (filters text, source, status) with links to the account's equipment tab.

## Roles
Keycloak realm roles decide what the services allow (`admin`, `ventas`, `coordinador`, `contador`, `tecnico`); the UI only hides what a role cannot do (help-desk edits for admin/coordinador/tecnico, assignment, visits, link monitors and billing toggles for admin/coordinador, jobs for admin). Dev users: `infra/keycloak/seed-dev-users.sh` (`admin@vijor.test` … password `vijor-dev-2026`).

## Run
```
cp .env.example .env     # AUTH_SECRET (openssl rand -base64 32); the issuer must be the URL the browser uses (port-forward 8080)
pnpm --filter @vijor/erp dev     # http://localhost:3101
pnpm --filter @vijor/erp build && pnpm --filter @vijor/erp start
pnpm e2e:erp                     # = bash tools/e2e/run-e2e.sh erp — Playwright in its container: erp.spec.ts (lead → quote) + tickets.spec.ts (ticket → reply → resolve)
# with monitoreo stopped (killport 3014): only the @monitoreo-down tests of unavailable.spec.ts
E2E_MONITOREO_DOWN=1 bash tools/e2e/run-e2e.sh erp
```
`AUTH_DEBUG=true` turns on Auth.js debug output, which carries the access, refresh and id tokens: `src/auth.ts` installs `logger.debug` only then, and the variable stays unset on the shared dev server.

Forms: every server-action form submits through `startTransition` (`submitKeepingFields` in `src/components/action-form.tsx`), so a refused submission keeps what was typed (React 19 would otherwise reset the fields); a successful one clears them, except the edit forms (`resetOnSuccess={false}`).

e2e users: `E2E_USER` (default `ventas@vijor.test`) for the sales spec, `E2E_DESK_USER` (default `coordinador@vijor.test`) for the help-desk specs, `E2E_PASSWORD` (default `vijor-dev-2026`). The help-desk specs need mesa, notificaciones and clientes running their Phase-3 builds (`AUTH_DISABLED=true` on the dev server). Every run starts with `e2e/global-setup.ts` (N30): it reads notificaciones `GET /api/v1/status` (`NOTIFICACIONES_URL`) and aborts unless `whatsappMode` and `emailMode` are both `simulated`, because the specs send to synthetic but valid Panamá numbers.
