# Phase 8 — ERP puro: technical monitoring moves to Vijor NetOps

**Approved to start:** 2026-11-07 ("aprobado hasta la fase final"). Brief (owner decision of 2026-11-10): *"FASE 8 — ERP puro (decisión del dueño 2026-11-10): las funciones que chocan con Vijor NetOps deben estar en NetOps y ser quitadas de Vijor ERP; las funciones relacionadas con la función de NetOps deben salir del ERP; el ERP debe ser más ERP que una herramienta híbrida; NetOps tendrá una API de integración con Vijor ERP y con cualquier otra herramienta de un ISP. Decisiones: Tactical RMM pasa a NetOps; se quita YA del ERP (no se espera a NetOps); NetOps tendrá su propio número de WhatsApp para avisos técnicos."*

The separation plan (`plan-separacion-erp-netops-2026-11-10.md`) and the hand-over spec for NetOps
(`spec-netops-funciones-recibidas-del-erp-2026-11-10.md`) are the inputs. Decisions, flows, events, APIs, data model and
tests are fixed in the Phase-8 design contract; ADR-0016 records the decision; `docs/events-catalog.md` and
`docs/data-model.md` carry the final shapes. This plan is the summary for you. **Nothing is deployed in this phase**:
the server keeps running today's staging until you confirm the release.

## 1. What ships

| Piece | Phase 8 content |
|---|---|
| Monitoring module removed | The ERP's monitoring module is deleted: link probes, outage incidents, carrier claims, the Tactical RMM connection (alerts, backups, monthly device count, remote sessions, agent sync), its database, its event queue, its web address for the RMM, its pages and its simulator. Its 12 kinds of messages between modules are removed (80 → 74). A one-time script backs up its data and exports two files for NetOps: the internet links with their carrier, circuit and account references, and the list of devices. |
| New module `integraciones` | A small module that is the ERP's only door to Vijor NetOps (and later to other tools): it **receives** NetOps notices through a signed web address (a request for attention, an update or resolution, the carrier claim number, the monthly count of users and devices, each remote access, the state of NetOps's controls, the technical monthly report), and **sends** NetOps each customer — name, status (active, suspended, cancelled), services, sites and contacts for technical notices — every time something changes, with automatic retries. While NetOps is not connected it runs in "simulated" mode: nothing leaves the ERP, and a built-in simulator lets the team test everything in development. |
| Help desk | A NetOps notice becomes a ticket in the **same queue and numbering** (`TK-YYYY-NNNN`) as WhatsApp and manual tickets, marked "Vijor NetOps", never twice for the same notice; NetOps's updates add notes, its resolution resolves the ticket (unless a person is working on it); the carrier claim number is added as a note. The ticket shows NetOps's links. The customer is **not** messaged by the ERP for these tickets: NetOps warns the customer from its own WhatsApp number. The equipment list stays as the record of what the customer has, including devices lent in comodato; the devices that came from the RMM are marked "retirado" with a note, because the technical inventory now lives in NetOps. |
| Billing of extra users | The monthly count now comes from NetOps and is still the **count of devices** (servers excluded), exactly what the signed contract says ("según el conteo de equipos"); NetOps's user count is kept for information only. The customer module still applies the plan as the minimum and billing charges extras exactly as in Phase 4 (price from the contract, ITBMS 7 %). The automatic extra-user promise stays off. |
| Messages | The ERP stops sending "tu internet está caído / volvió", the e-mails to the carrier (claim and credit request) and the internal "monitoreo sin control" alerts — those are NetOps's now. Their texts are switched off, not erased. The monthly report **e-mail** now says "con tus tickets, visitas y facturas" and adds the link to NetOps's technical report when there is one. The **WhatsApp** report message stays exactly as today (its text is approved by Meta); the new version is ready and goes live only after Meta approves it. |
| Monthly report | Becomes **commercial**: tickets, response on time, visits, invoices, balance, Microsoft 365 and the access log, with a line "Avisos técnicos atendidos" and a section that links NetOps's technical report (devices, backups, alerts and link availability) or says it is not available yet. |
| Access log | Remote sessions shown to the customer in the portal now come from NetOps; nothing changes for the customer. |
| Equipment register | A device that came from the RMM and is now marked "retirado" no longer blocks registering the same device by hand (for example a comodato router). |
| ERP screens | The "Monitoreo" section is replaced by "Integraciones" (connection mode, last notice received, customers pending to send, recent notices with a retry button, NetOps's controls, and a test panel in development). The promises page reads NetOps's controls (§2). Labels: "Vijor NetOps", "Alerta técnica". |
| Portal | "Equipos" shows the equipment registered in the account (no live state, no backups: that is NetOps's portal later). |
| Technician app | Follows the equipment list without RMM fields. |
| Infrastructure | Compose files, deploy order (the new module after the modules that read its messages), web addresses (`api.<apex>/integraciones/v1/webhooks/netops` replaces the RMM one), health checks, alerts configuration, backups list, settings templates (Tactical RMM keys replaced by the NetOps token and signing secret; still 25 credentials), images (17, with `integraciones` instead of `monitoreo`), CI. |
| Tooling and docs | `pnpm demo:phase8`, every earlier demo rewritten where it used monitoring so it keeps proving the rest, end-to-end tests, ADR-0016, events catalogue, data model, runbooks (deploy order and the retirement steps, NetOps instead of Tactical RMM in the connections guide, go-live checklist), `CLAUDE.md` Phase-8 specifics, a written addendum for the NetOps team. |
| Tests | Rules of the new module (signature of NetOps's notices, reading each notice, what to do with each one, the customer data sent to NetOps, retries, controls freshness, monthly usage) with the 90 % coverage gate; the help-desk rule that turns a NetOps notice into a ticket; module tests for the full paths; the ERP's promise locks; the commercial report; all earlier tests and demos again. |
| Demo | `pnpm demo:phase8`, 14 steps: services ready → monitoring gone (code, events, queue, database, texts off) → a new customer reaches NetOps (simulated) → signed notices (wrong signature refused, repeats ignored) → NetOps notice becomes a ticket → note and resolution → "internet caído" ticket with the carrier claim number, and no message from the ERP → a cancelled account gets no ticket → monthly user count reaches billing → a remote session appears in the customer's access log → NetOps's controls open and close the promise locks (no promise switched) → commercial monthly report with the link to the technical report → cancellation reaches NetOps → promises and queues unchanged. |

## 2. Decisions inside the phase

- **Remove now, not later.** The ERP module and its data go away in this phase, as you decided. Consequence you
  accepted: **until NetOps delivers its pieces, nobody detects internet outages or RMM alerts automatically in
  development and staging**; production never ran the monitoring module, so it loses nothing it has today. Customers'
  WhatsApp messages and manual tickets keep working as always.
- **Conecta contracts (please read).** The signed Conecta clauses promise that Vijor warns the customer when the link
  goes down and handles the claim with the carrier. Until NetOps does this for real, no system delivers it
  automatically. Advice: do not sell new Conecta contracts on that clause until NetOps's link monitoring and customer
  notices are live (ADR-0016 records it).
- **One door to NetOps.** Only the new `integraciones` module talks to NetOps; every other module receives ordinary ERP
  messages. NetOps can change its format without touching the help desk or billing.
- **NetOps notices are tickets like any other** (same queue, numbering, response clock and escalations); the ERP does
  not message the customer about them (NetOps does, from its own number), so a customer never gets two notices for one
  outage.
- **Carrier data move to NetOps.** The links' carrier, circuit and account references existed only in the monitoring
  module; they are exported once to a file for NetOps and are no longer kept in the ERP.
- **Billing path and basis unchanged.** The device count arrives at the customer module, which applies the plan
  minimum, and billing charges exactly as before. Billing on NetOps's *user* count instead would change the signed
  contract text (new template version and the lawyer): that is your decision, not part of this phase (open item 6). (The task note suggested billing read NetOps directly; keeping it in the customer
  module avoids duplicating the contract rules on the money path.)
- **`integraciones` runs everywhere from the first deploy**, in simulated mode until NetOps exists: it receives nothing
  real, sends nothing, and keeps the promises that depend on NetOps locked.
- **Security of the notices**: each notice is signed with a shared secret and a timestamp, refused if older than five
  minutes or if the signature does not match, and processed once even if NetOps sends it again (a repeated notice gets
  the same answer as the first one, including a rejection).
- **Customers stay up to date in NetOps** also when a contract is renewed or when a cancelled internet service reaches
  its end date (an hourly check), not only when someone edits the account.
- **Carrier claims never touch billing**: the credit the carrier grants belongs to the customer; the ERP only notes the
  claim number on the ticket.
- **Not in this phase** (later, when NetOps is ready): sending the ticket's closure back to NetOps, the link to
  NetOps's customer portal, an alert to the team when sending to NetOps fails for hours (the figures are already
  measured), connectors for other tools of an ISP, the change of the contract text (it stays true: Vijor still
  monitors with its own tool), the deploy and the retirement on the server.

### Flag decisions for you
Phase 8 **switches no promise** and adds none. The promises "Monitoreo y antivirus gestionado", "Respaldo en la nube",
"Respaldo probado cada mes", "Si se cae el internet, nos encargamos", "Bitácora de accesos (confidencialidad)",
"Usuario adicional ajustado solo" and the technical part of "Reporte mensual" now need **Vijor NetOps connected for
real and reporting each control as active**; outside development their switch stays locked while the connection is
simulated. **Change you should know:** "Si se cae el internet, nos encargamos" was proven by the ERP's own link probes
in the Phase-3 demo; it now joins the NetOps-locked group and the Phase-3 demo no longer switches it ON; in the development database, where
it was ON, the demo switches it OFF (the only switch of the phase, and only towards OFF). In production
every one of these stays OFF until NetOps is real — the release checks it instead of assuming it; **you approve each
production switch.**

### Open items for you (the default is in force until you decide)
1. Send the addendum (signature format, event list, control names, customer data fields) to the NetOps session
   (default: you forward it when NetOps starts its integration module).
2. The date to retire monitoring on the server (default: with the next release you approve; the export files are made
   first and saved to OneDrive before anything is deleted).
3. The new Meta template for the monthly report message (default: the WhatsApp message stays as today; the e-mail
   carries the technical-report link until Meta approves the new one).
4. Which contacts NetOps may message for technical notices (default, to share as little personal data as needed under
   Ley 81 de 2019: the account's WhatsApp plus the contacts that have a role and a phone or e-mail, at most 10).
5. Who watches the "Integraciones" page until NetOps alerts exist (default: coordination).
6. Whether extra users should one day be billed on NetOps's user count instead of the device count (default: devices,
   as the signed contract says; a change needs a new contract template and the lawyer).
7. Selling new Conecta contracts before NetOps's link monitoring and customer notices are live (default advice: wait).

## 3. Done checklist

- [ ] All tests green with the coverage gates of mesa, **integraciones**, facturacion, reportes, clientes, contabilidad,
      mercadeo and ops; Playwright web, erp (29), erp with integraciones down (2), tecnico (3), portal (18), portal
      two-step (2)
- [ ] No `monitoreo` code, event, queue, database, compose service, web address, health check or CI entry left
      (static check; historical plans and reports excepted); 74 events
- [ ] Retirement script run in development: backup, export files for NetOps copied to OneDrive, old dead letters
      exported, queue and database removed
- [ ] NetOps notices (signed) → tickets, notes, resolution, claim number; monthly count → billing; remote session →
      access log; controls → promise locks; customer changes → NetOps (simulated), proven by `pnpm demo:phase8` 14/14
- [ ] `pnpm demo:phase0`–`phase7`, `demo:a1` green after their monitoring steps were rewritten; no new dead letters;
      promises unchanged
- [ ] ADR-0016, events catalogue, data model, runbooks (deploy order + retirement, NetOps connection, secrets, go-live
      checklist), `CLAUDE.md` Phase-8 specifics, addendum for NetOps
- [ ] You informed of the accepted consequence (no automatic outage detection until NetOps, dev/staging only), the
      Conecta clause advice, the flag change and the open items; **no deploy and no retirement on the server without your confirmation**
- [ ] docs snapshot + git bundle to OneDrive; your QA at the end

## 4. Implementation notes (for developers)

- **Events:** `packages/events/src/monitoreo.ts` removed; new `integraciones.ts` with `integraciones.ticket.solicitado`,
  `ticket.actualizado`, `uso.mensual`, `acceso.registrado`, `informe_tecnico.publicado`, `consulta.registrada`; additive
  `clientes.usuarios.actualizados.source += "netops_count"` and optional `reportes.reporte_mensual.generado.technicalReport`;
  the envelope producer value `monitoreo` is kept so old dead letters still parse.
  Durables: `mesa-on-integraciones`, `clientes-on-integraciones`, `reportes-on-integraciones`, `integraciones-on-clientes`
  (incl. `contrato.renovado`/`por_vencer`).
- **integraciones (3014):** webhook `POST /api/v1/webhooks/netops` (HMAC `t=…,v1=…` over `"<t>.<raw body>"`, 300 s,
  idempotent by `X-NetOps-Delivery`), `GET /api/v1/controls`, `/status`, deliveries and customers admin, `/dev/netops/*`
  (dev|test and simulated only), in-process loops (push 30 s, delivery retry 60 s, controls poll 15 min in real mode,
  recompute 60 min for contract ends without an event), duplicates replay the stored answer,
  `NETOPS_MODE`, `NETOPS_API_URL`, `NETOPS_API_TOKEN`, `NETOPS_WEBHOOK_SECRET`; tickets pre-allocate the mesa id.
- **mesa:** channel `monitor`, kind `enlace`/`alerta_rmm`, `external_ref netops:<id>`, `notify_customer false`; RMM sync
  removed; migration retires `rmm` equipment, makes the serial uniqueness ignore retired rows and drops `asset_id`,
  `last_seen_at`.
- **clientes:** `applyUsage` counts `devicesCounted`; source `netops`.
- **notificaciones:** 9 template rows retired by the seed (`active=false`, version + 1); `reporte_mensual` e-mail v2,
  WhatsApp row unchanged (v1) until Meta approves `vijor_reporte_mensual_v2`.
- **reportes:** RMM read models dropped; report model v2 (commercial + technical report link); access log from
  integraciones.
- **erp:** `netopsLock` (6 flags) and `reportLock` read integraciones `/controls`; `/integraciones` page; monitoreo
  pages removed.
- **Order** (`infra/deploy/order.txt`): … facturacion → reportes → **integraciones** → contabilidad → mercadeo …; the
  release that retires monitoreo stops it after its consumers drained, deploys the consumers first, then integraciones,
  then removes the old queue and database (`infra/deploy/retire-monitoreo.sh`, after a verified backup).
- **Development environment:** WSL distro `vijor-erp` on your PC (the production server is not used); Docker inside the
  distro was unavailable when the design was made — builds and unit tests run without it, the module tests, end-to-end
  tests and demos wait until Docker Desktop is restarted. Migrations are generated without Docker. Run logs live in
  `~/vijor-erp/.runs/` (the distro's `/tmp` is wiped when it restarts).

## 5. Changes after critique (design review of 2026-11-10)

| # | What changed in this plan |
|---|---|
| B1 | Extra users are still billed on the **device** count (signed contract); billing on users became open item 6 |
| B2 | Customers sent to NetOps stay correct after renewals and when a cancelled internet service reaches its end date |
| B3 | Retired RMM devices no longer block registering the same device by hand |
| M1, M2, M4 | Verification fixed: the leftover check also scans new files, the ERP's promise locks get unit tests that run without Docker, migrations are generated without Docker |
| M3 | Run logs and retirement files no longer live in `/tmp` (wiped on restart); the retirement files are copied to OneDrive before anything is deleted |
| M5 | The WhatsApp report message stays as today until Meta approves the new one (open item 3) |
| M6 | Old dead letters of the monitoring module still read correctly; the retirement exports and clears them |
| M7 | A repeated NetOps notice gets the same answer as the first one, including a rejection |
| M8 | The addendum for NetOps now states the device-count rule, that carrier data come from the export file, and the exact update/resolution notices |
| M9 | Billing has a test proving the extra-user line and ITBMS 7 % are unchanged with NetOps counts |
| m1 | "Si se cae el internet, nos encargamos" is switched OFF in development; the release checks the 7 promises are OFF |
| m2, m10 | No password or portal credential is stored or sent; only contacts with a role are sent to NetOps (Ley 81 de 2019) |
| m11 | Conecta clause advice added (decisions and open item 7) |
| m12 | Carrier claims never create credits or invoices in the ERP |
| m3–m9 | Technical fixes for developers (ticket creation lock, explicit list of texts to keep or change, retirement script robustness, password never on a command line, deploy order written once in `docs/runbooks/deploy.md`) |
