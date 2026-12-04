# Phase 8 — sales operation in the ERP (manual de los 90 días)

Owner request (2026-12-04): Vijor ERP must cover everything the vendedora and the supervisora do in the
90-day manual, so the CRM work happens in the ERP instead of HubSpot.

## Scope (five pieces)

| # | Piece | Where | What |
|---|-------|-------|------|
| 1 | Prospecting | ventas + ERP | Prospect card on `leads` (rubro, tamaño, señal, fuente, prioridad 1–3, cargo, LinkedIn, valor estimado), `funnel_step` = manual stages 1–7, CSV import with duplicate check and preview, filters. |
| 2 | Activities and next steps | ventas + ERP | `lead_activities` (touches + tasks), funnel moves forward by outcome, "Mis pendientes" (atrasadas / hoy / mañana / próximos, sin próximo paso, por contactar). |
| 3 | Project proposals | ventas + ERP | `project_proposals` with free lines (cost, price, ITBMS, margin), approval by admin before sending, PDF (prices only). |
| 4 | Renewals | clientes + ERP | `renewals` per account with the 60-day notice, call mark, renew/close. |
| 5 | Scorecard + automatic tasks | ventas + ERP | Weekly activity per person vs the manual's targets; 30-day follow-up after a win (G9); 90-day retry after "perdido – no responde". |

## Decisions

- **No event contract changes.** New data is internal to ventas and clientes. `LeadCreado` keeps v1; imported and
  staff-typed prospects send `consent: false` (existing field), so mercadeo never enrols them (consent rule of Phase 6).
- `funnel_step` lives **inside** the open stages instead of new `stage` values: adding a stage would be an enum change
  for notificaciones and mercadeo (consumer-first deploy, D38). `ganado` / `perdido` remain the stage.
- Project proposals are a separate document from plan quotes: plan quotes drive the contract and the billing snapshot
  (A1); project work (equipment, licences, installation) is invoiced outside the ERP for now.
- Team members are learnt from their first action (`sales_team`, Keycloak `sub` + name); an admin sets the profile
  (vendedora / supervisora / dirección) that selects the weekly targets.
- Weekly targets (manual "El día fijo de cada persona", 5 days): vendedora 150 llamadas, 100 LinkedIn, 75 correos,
  15 conversaciones, 3 diagnósticos, 2 propuestas; supervisora 50 prospectos nuevos; dirección 30 llamadas. Changing
  them = edit `DEFAULT_WEEKLY_TARGETS` in `services/ventas/src/domain/prospecting.ts`.
- Keycloak: the vendedora and the supervisora need the realm role **`ventas`** (pipeline, proposals, renewals). The
  supervisora also needs `coordinador` if she schedules visits or invoices, as today. Only `admin` approves proposals.

## Migrations

- ventas `0003`: new columns on `leads` (all nullable or with defaults), tables `lead_activities`, `import_batches`,
  `project_proposals`, `sales_team`. Applied on boot.
- clientes `0002`: table `renewals`. Applied on boot.
- Both are additive; rollback = deploy the previous image (the extra columns and tables are ignored by old code).

## Deploy order

clientes → ventas → erp (no events involved, so the order only avoids the ERP calling endpoints that do not exist yet).

## Verification done before handing over

- ventas: typecheck, lint, 89 unit tests (domain 100 % lines on the new files), `test/prospecting.int.test.ts` 9/9
  against Postgres + NATS (Gotenberg/Garage stubbed in memory). The existing `sales.int` / `extra-visit.int` need
  Gotenberg and Garage (pdf profile) — they failed the same way on the unchanged baseline in the build sandbox, so run
  them on the server.
- clientes: typecheck, lint, all 170 tests (unit + integration) green, including `test/renewals.int.test.ts`.
- erp: typecheck, lint, `next build` green. Not yet clicked through in a browser (needs Keycloak): do the walkthrough
  below on the server.

## Walkthrough on the server (dev)

1. `/leads/importar`: upload the 100-prospect CSV (from the "Prospectos" sheet, saved as CSV UTF-8) → preview shows
   duplicates and warnings → "Importar N prospectos".
2. `/pendientes` → "Por contactar" lists them by priority. Open one → "Registrar actividad": Llamada · Contestó ·
   next step "Reunión" tomorrow → the lead moves to "3. Conversación", the next step appears in `/pendientes`.
3. On the lead: "Nueva propuesta" → two lines → "Enviar a aprobación de Pablo" → as admin "Aprobar" →
   "Generar PDF final y marcar enviada" → download the PDF (no costs printed) → "El cliente aceptó".
4. Mark a lead "Ganado" → a 30-day follow-up task appears; mark another "Perdido · No responde" → a 90-day task.
5. `/vencimientos`: add a licence expiring in 45 days → it shows in "Próximos 60 días" → "Ya lo llamé" → "Renovar".
6. `/tablero-comercial`: set the vendedora's profile → her row compares against the targets.
7. `pnpm e2e:erp` stays green (the lead → quote flow kept its selectors).
