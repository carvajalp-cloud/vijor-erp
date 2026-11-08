# services/mercadeo

Mercadeo module (Phase 6, port **3018**, database `vijor_mercadeo`, stream `VIJOR_MERCADEO`; ADR-0014, CONTRACT §§ D15–D33). Campaigns, follow-up sequences, consent per address and lead attribution. **mercadeo never talks to a provider**: it emits `mercadeo.mensaje.solicitado` and notificaciones sends (simulated outside prod).

## Layout
`src/domain` pure rules (classification, UTM, send window with Panamá holidays, eligibility and caps, segments, sequences, rendering, report, masks, texts; coverage gate 90 % lines / 85 % branches) → `src/application` (read models, contact points, consent, enrolments, campaigns, sends, sweep, attribution) → `src/infrastructure` (Drizzle schema, env) → `src/http` (controllers + Zod DTOs) → `src/events` (one consumer per producer).

## API (`/api/v1`; roles `admin`, `ventas`; approve / step edit / activate = `admin`)
| Method | Path | Roles | Purpose |
|---|---|---|---|
| GET | `/status` | public | `envName`, `marketingEnabled`, `waTemplatesRequired`, `eventsSince`, `sendWindow`, `activeSequences`, `campaignsRunning`, `lag` of the four durables |
| GET | `/leads/:id/attribution` | admin, ventas | first/last touch (+ channel label), campaigns, funnel (visit, quote, contract, signed monthly, invoiced net, collected); 404 unknown |
| GET | `/attribution` · `/attribution.csv` | admin, ventas | `?model=primer\|ultimo&by=canal\|fuente\|campana&from&to` (lead creation dates, Panamá, inclusive; default last 90 days); CSV with BOM, CRLF, TOTAL row, `vijor-atribucion-<model>-<by>-<from>_<to>.csv` |
| GET/POST | `/campaigns` | admin, ventas | list / create a draft (`code`, `name`, `channels`, `segment`); 409 `codigo_existe` |
| GET/PATCH | `/campaigns/:id` | admin, ventas | detail with messages and counts / edit a draft (409 `campana_no_editable`) |
| PUT | `/campaigns/:id/messages/:channel` | admin, ventas | text per channel; only `{{nombre}}`, `{{empresa}}` (400 `marcador_desconocido`); e-mail needs a subject; returns promise-word `warnings` |
| POST | `/campaigns/:id/preview` | admin, ventas | `{ at? }` (dev/test only, else 400 `solo_desarrollo`) → audience per channel, exclusions by reason, rendered sample, `warnings` |
| POST | `/campaigns/:id/approve` | admin | → `aprobada` + `warnings`; 409 `sin_mensaje`, `campana_no_editable`, `plantilla_requerida` |
| POST | `/campaigns/:id/schedule` · `/cancel` | admin, ventas | `{ at }` → `programada` (409 `no_aprobada`, `mercadeo_desactivado`); cancel → `cancelada` (409 `ya_terminada`) |
| GET | `/campaigns/:id/sends` | admin, ventas | recipients + send status (last 500) |
| GET | `/sequences` · `/sequences/:id` · `/sequences/:id/enrollments` | admin, ventas | steps, counts by enrolment status, enrolments |
| PUT | `/sequences/:id/steps/:ordinal` | admin | `{ delayHours, channel: whatsapp\|email\|preferido, subject?, body, emailBody?, waTemplateName?, waTemplateLanguage? }` + `warnings` |
| POST | `/sequences/:id/activate` · `/deactivate` | admin | deactivation stops active enrolments (`secuencia_inactiva`) |
| POST | `/enrollments/:id/stop` | admin, ventas | `{ reason?: manual\|respondio }` ("Respondió por correo"); 409 `no_activa` |
| GET | `/contact-points?q=&limit=` | admin, ventas | search by phone, e-mail, company or name, with the consent history |
| POST | `/contact-points/:id/opt-in` · `/opt-out` | admin, ventas | opt-in needs written evidence ≥ 10 characters (400 `evidencia_requerida`) |
| GET | `/public/preferences/:token` | public | `{ channel, masked, status }`; 404 bad/unknown token |
| POST | `/public/preferences/:token/opt-out` | public | `{ status: "baja" }`, idempotent. **No IP limit here**: the portal throttles failed lookups per client IP (CONTRACT §5.5) |
| POST | `/dev/marketing/run` | dev gate | `{ at? }` → one sweep pass as of `at` |
| POST | `/dev/fixtures/contact-point` | dev gate | `{ channel, address }` → `{ id, token }` (portal e2e; resets the fixture to "sin respuesta") |
| GET | `/dev/outbox` | admin, dev gate | newest `mercadeo.*` outbox rows (`?subject=&since=&limit≤200`) |

Errors are problem details with a Spanish `detail` and `errors[0].code`.

## Events
- **Consumes** (durables `mercadeo-on-ventas`, `-on-clientes`, `-on-facturacion`, `-on-notificaciones`): `ventas.lead.creado`, `lead.actualizado`, `visita.solicitada`, `cotizacion.enviada`, `cotizacion.aceptada`, `contrato.firmado`; `clientes.cuenta.creada` (account-level fields only — `contacts[]` carry temporary passwords and are never read or logged), `cuenta.actualizada`, `contrato.activado`, `contrato.cancelado`; `facturacion.factura.emitida`, `nota_credito.emitida`, `pago.registrado`, `reembolso.procesado`; `notificaciones.mensaje.enviado|fallido` (only with `correlation.sendId`), `whatsapp.recibido`, `preferencia.cambiada`.
- **Publishes**: `mercadeo.mensaje.solicitado` (rendered text, footer included; `waTemplate` when the step/message has a Meta template; `unsubscribeUrl` on e-mail), `mercadeo.consentimiento.cambiado` (staff and e-mail-link changes; the WhatsApp keyword is handled and suppressed in notificaciones and is not echoed).
- Read models upsert with `last_event_at` guards; revenue rows are unique per document key (`factura:`, `nota_credito:`, `pago:`, `reembolso:`).

## Purposes and consent
- `seguimiento` = sequences that follow up the person's **own enquiry**. Basis: `lead_rm.initiated_by_contact` = source `web`, or source `whatsapp` with envelope `actor.kind = system` (lead created from an inbound WhatsApp). ventas sets `consent: true` for every lead, so `consent` is informative only; **leads typed by staff in the ERP are never enrolled**. Lawyer item L1 ("pendiente revisión de abogado").
- `promocional` = campaigns, only to addresses with a recorded opt-in (staff, written evidence; no public opt-in in Phase 6).
- Opt-out always wins for every mercadeo message (never for service messages): WhatsApp "BAJA"/"STOP" alone (notificaciones), the e-mail link `PORTAL_URL/preferencias/<token>` (48 hex, `randomBytes(24)`), or staff. An opt-out stops the person's active enrolments (`baja`).
- WhatsApp contact points exist only for WhatsApp-capable numbers (Panamá mobiles `5076…` or foreign E.164); a landline gets none.

## Sequences
Seeded **inactive** at boot (`seguimiento_lead_nuevo`: +24 h, +72 h, 10 days; `recordatorio_cotizacion`: plan quotes, +48 h, +120 h, until `validUntil`). To activate one: ERP › Mercadeo › Secuencias › "Activar" (admin), or `POST /sequences/:id/activate`. Exit reasons (`exitReason`): `baja`, `secuencia_inactiva`, `respondio` (an inbound WhatsApp after enrolment, or staff "Respondió por correo"), `ganado`/`perdido`, `visita_solicitada` (checked before `etapa_avanzada`; mesa already confirms the visit), `etapa_avanzada`, `cotizacion_aceptada`, `vencida`, `sin_direccion`, `manual`. A sent step advances the enrolment; a later `mensaje.fallido` is recorded on the send and never retried.
- **E-mail replies**: Phase 6 has no inbound e-mail. mercadeo e-mails carry `Reply-To` = the sales mailbox (`NOTIF_MARKETING_REPLY_TO` in notificaciones, default `NOTIF_INTERNAL_EMAIL`); staff stop the enrolment with "Respondió por correo".

## Campaigns
`borrador` → `aprobada` (admin; segment and texts frozen) → `programada` → `enviando` (audience snapshot `campaign_recipients` at the first sweep ≥ `scheduledAt`, exclusions recorded) → `terminada`; `cancelada` before the end (pending recipients get an `omitido campana_cancelada` send). One campaign reaches a person through **one channel** (WhatsApp when eligible, else e-mail; the other address is excluded `otro_canal`). Links to the site get `utm_source=whatsapp|correo&utm_medium=mensaje&utm_campaign=<code>`. The footer is added by the system. Texts are checked for promise words (`warnings`, never a block): "No prometas en una campaña nada que el sitio todavía no muestra."

## Send window and caps
Panamá business hours: Mon–Fri 08:00–18:00, Sat 08:00–12:00, never Sunday or a national holiday (`src/domain/holidays.ts`). Caps count **per person** (`person_key`: the lead, else the account's originating lead, else the account, else the address) over sends whose `logical_at` lies in (now − window, now] — a future `logical_at` never counts: seguimiento ≤ 1 mercadeo message per 24 h; promotional ≤ `MARKETING_PROMO_CAP_7D` (1) per 7 days and `MARKETING_PROMO_CAP_30D` (4) per 30 days. At most `MARKETING_RATE_PER_TICK` (30) messages per sweep pass.

## Meta template requirement (WhatsApp)
A proactive WhatsApp (sequence step, campaign) needs a **Meta-approved template** outside the 24-hour conversation window. Each step/message has optional `waTemplateName` + `waTemplateLanguage` (`es`), set by staff once Meta approves it. With `MARKETING_WA_TEMPLATES_REQUIRED=true` (empty = false in dev/test, **true in staging/prod**; set it true wherever notificaciones runs `WHATSAPP_MODE=real`) a step without template falls back to e-mail, or is `omitido sin_plantilla`; a campaign with a WhatsApp message and no template cannot be approved (409 `plantilla_requerida`). **Approved templates are a go-live prerequisite for WhatsApp sequences and campaigns** (runbook §5h).

## Attribution
apps/web stores the first and the last non-direct touch (first-party storage) → ventas `lead.creado.attribution` (`firstTouch` + flat last touch) → `lead_rm.first_touch/last_touch` classified by `classifyTouch` (`pagado`, `redes_sociales`, `busqueda_organica`, `correo`, `whatsapp`, `referido`, `otro`, `directo`, `manual`). Funnel facts come from ventas, clientes and facturacion events: contracts count for their own lead; invoiced (without ITBMS) and collected (with ITBMS, without ITBMS withholdings) revenue of an account count for the lead that brought it, even when the account signs another contract later. Single-touch models only (`primer`, `ultimo`).

## Switches and cutover
- `MARKETING_ENABLED` (empty = true in dev/test, false in staging/prod): when false the sweep still advances enrolments but every send is `omitido mercadeo_desactivado`, and campaigns cannot be scheduled. **Emergency stop**: set `MARKETING_ENABLED=false` and restart mercadeo.
- **Cutover** (`settings.events_since`, written once at the first boot): only events at or after it create enrolments; read models always apply, so the new durables replay up to 30 days without messaging old leads.

## Environment (`.env.example`)
`SERVICE_NAME`, `PORT=3018`, `DATABASE_URL` (password from the root `.env` `PG_PASS_MERCADEO`), `NATS_URL`, `KEYCLOAK_*`, `AUTH_DISABLED` (dev/test only), `ENV_NAME`, `MARKETING_ENABLED`, `MARKETING_WA_TEMPLATES_REQUIRED`, `MARKETING_SWEEP_MS` (60000), `MARKETING_RATE_PER_TICK` (30), `MARKETING_PROMO_CAP_7D` (1), `MARKETING_PROMO_CAP_30D` (4), `MARKETING_SITE_HOSTS`, `PORTAL_URL`, `NODE_OPTIONS=--max-old-space-size=192`. `.env` mode 600.

## Run and test
```
pnpm --filter @vijor/mercadeo build
pnpm --filter @vijor/mercadeo test                       # unit + integration (stop the running service first)
pnpm --filter @vijor/mercadeo exec vitest run src/domain --coverage
(cd services/mercadeo && node --env-file=.env dist/main.js)
```
Integration tests (`test/*.int.test.ts`) use the shared dev database with `TEST ` data, assert outbox rows by subject + payload, restore the seeded sequences' `active` state and edited steps in `finally`, and delete their fixtures in `afterAll`. Start mercadeo only after contabilidad's replay has drained (RAM, runbook §5h).
