# Go-live checklist — every owner decision and action still open

Contract: Phase 7 CONTRACT §19, §1.1 (O1–O15), §0.4. One line per decision or action with the **default in force**
until the owner decides, **who** acts, what it is **needed for** (S = staging, P = first production deploy,
C = cutover of vijornetworks.com, L = later / per adapter) and its **status** on 2026-11-08. Nothing was deployed in
Phase 7: every infrastructure line is "open".

## When to use

Before staging, before the first production deploy and before the cutover: every line needed for that milestone is
"done" or explicitly accepted by the owner with its default. Then quarterly (section J).

## Who

The owner decides and signs; the lawyer (section C, marked [LEGAL]) and the accountant (section D, [CONTADOR]) review
their items; the person who operates the hosts executes the actions.

## Prerequisites

Read `docs/phase-7-plan.md` (summary) and, per line, the runbook it names.

## Steps

Go through sections A–J; write the date and the evidence in the status column (or in the owner's copy of this file).

## A. Hosting & infrastructure

| Id | Decision / action | Default in force | Who | Needed for | Status |
|---|---|---|---|---|---|
| A1 | **O1** hosting: T1 new production host + separate staging host / T2 today's server resized / option 2 one large server | T1 (production 4 vCPU / 16 GB, staging 2 vCPU / 8 GB, CONTRACT §7.3) | owner | S, P | open |
| A2 | **O2** DNS provider and who edits the records | the current provider; the owner edits | owner | S, C | open |
| A3 | **O3** container registry | `docker save \| ssh docker load` from the build host; GHCR once the GitHub repository exists | owner | S, P | open |
| A4 | **O4** Azure storage account: region (personal data abroad, Ley 81 de 2019 — annex C3), LRS/GRS, soft delete 14 d, immutability | region chosen with the lawyer; LRS; soft delete 14 d; no immutability | owner + lawyer | P | open |
| A5 | **O5** backup age key custody; second drill-only key? | owner creates the key offline; identity kept on the production host read-only so the monthly drill runs (trade-off in `backup-restore.md` §Key custody) | owner | S, P | open |
| A6 | **O6** retention | 7 daily / 4 weekly / 12 monthly / 5 yearly (yearly = fiscal records; accountant confirms D7) | owner + accountant | P | default in force |
| A7 | **O9** staff OTP scope | administrators only (flow `vijor browser`) | owner | P | default in force |
| A8 | **O10** IP allow-list for Grafana, Kuma admin and the Keycloak admin console (`ADMIN_ALLOW_CIDRS`) | empty = nobody (deny all) | owner | S, P | open |
| A9 | **O11** public status page `status.<apex>` | yes, read-only, six public monitors | owner | P | default in force |
| A10 | **O12** today's server after the cutover | keeps serving lajavrac/vilmia/www redirects, untouched | owner | C | default in force |
| A11 | **O15** Docker IPv6 on the new host, or no AAAA for the apex | no AAAA | owner | C | default in force |
| A12 | VM sizes per §7.3 (production 16 GB incl. obs ≈ 12.5 GB of limits; staging 8 GB without obs) | as listed | owner | S, P | open |
| A13 | Tactical RMM VM (2 vCPU / 4 GB, DNS `rmm`, `mesh`, `rmm-api`) and its own stack | not built; monitoreo absent in prod until real | owner | L | open |
| A14 | GitHub repository + GHCR (the deploy workflow stays inert until `DEPLOY_ENABLED`) | no GitHub; git bundles to OneDrive | owner | L | open |
| A15 | `/etc/vijor-host` on each host (`staging` / `prod`) | absent everywhere (nothing can start) | operator | S, P | open |
| A16 | Firewall: T1 only 80/443 public + SSH from allow-listed IPs; T2 bridge → host 443 | — | operator | S, P | open |
| A17 | SSH keys only (no password, no root login), fail2ban | — | operator | S, P | open |
| A18 | Time sync (NTP, clock in UTC) | — | operator | S, P | open |
| A19 | OS update policy: unattended security updates, monthly reboot window, Docker upgrades staging first | — | owner | S, P | open |
| A20 | Docker Engine ≥ 27 and Compose ≥ 2.29 recorded per host | — | operator | S, P | open |

## B. Credentials

Every row of `secrets-inventory.md`. **Hard prerequisites of the first production deploy (B4): S9 WhatsApp Cloud API
and S10 SMTP on port 587 — notificaciones does not boot in production with simulated adapters; S17 Turnstile — ventas
does not boot without it.** Everything else can follow per adapter (`adapters.md`).

| Id | Credential | Default in force | Who | Needed for | Status |
|---|---|---|---|---|---|
| S1 | Postgres admin password | generated on the host | operator | S, P | not provided |
| S2 | Postgres role passwords (10 modules + Keycloak) | generated | operator | S, P | not provided |
| S3 | Redis password | generated | operator | S, P | not provided |
| S4 | NATS user/password | generated | operator | S, P | not provided |
| S5 | Garage secrets + S3 key pair | generated | operator | S, P | not provided |
| S6 | Keycloak bootstrap admin | generated; removed after the first personal admin | operator | S, P | not provided |
| S7 | `CLIENTES_SERVICE_SECRET`, `VIJOR_OPS_SECRET` | generated | operator | S, P | not provided |
| S8 | Auth.js secrets (erp, portal, tecnico) | generated | operator | S, P | not provided |
| S9 | **WhatsApp Cloud API** + approved templates | staging simulated | owner | **P (hard)** | not provided |
| S10 | **SMTP relay 587** (+ SPF/DKIM/DMARC) | staging simulated | owner | **P (hard)** | not provided |
| S11 | Microsoft Graph app + consents | simulated (`no_disponible` outside dev) | owner | L | not provided |
| S12 | Tactical RMM | simulated; monitoreo absent in prod | owner | L | not provided |
| S13 | PAC | simulated; billing off | owner + accountant | L | not provided |
| S14 | Yappy | simulated | owner | L | not provided |
| S15 | Card processor | simulated | owner | L | not provided |
| S16 | ACH | simulated | owner | L | not provided |
| S17 | **Turnstile** secret + site key | Cloudflare test keys only in the rehearsal | owner | **S, P (hard)** | not provided |
| S18 | Azure Blob SAS / connection string | staging local target | owner | P | not provided |
| S19 | Backup age key pair | none | owner | S, P | not provided |
| S20 | Grafana admin | generated | operator | P | not provided |
| S21 | Alert webhook secret | generated | operator | S, P | not provided |
| S22 | Uptime Kuma admin + metrics key | created in Kuma | operator | P | not provided |
| S23 | ACME e-mail | — | owner | S, P | not provided |
| S24 | DNS account; API token only with DNS-01 | HTTP-01 (no token) | owner | C | not provided |
| S25 | GitHub/GHCR token | no registry | owner | L | not provided |

## C. Lawyer [LEGAL]

| Id | Item | Default in force | Who | Needed for | Status |
|---|---|---|---|---|---|
| C1 | Contract template `2026-11-A1`: every clause, annex, declaration and notice ("Texto pendiente de revisión de abogado" stays visible on the PDFs until a reviewed template version) | marked pending | lawyer | P (before the first real customer signs) | open |
| C2 | Signature evidence (ID, role, three declarations, WhatsApp code, IP and browser, SHA-256s; storing the used code; time-stamping or qualified signature for large contracts) | as built in A1 | lawyer | P | open |
| C3 | **Data-processing annex (Annex B)**: names and countries of the hosting, backup and storage providers — **including backups stored in the chosen Azure region (Ley 81 de 2019, personal data abroad)** | to be filled after A1/A4 | lawyer + owner | P | open |
| C4 | Remote-access authorization and credential-custody clause | as built in A1 | lawyer | P | open |
| C5 | A1 lawyer list: Res. AN 10130-Telco and its exclusion of customers with a negotiated SLA, the claim mandate, Res. ANTAI-DG-003-2026, the start of the 72 hours, Ley 45 arts. 74–77 wording, Ley 478 clause, retention of the evidence, ASEP consultation (agent model, point-to-point links, failover) | — | lawyer | P | open |
| C6 | Phase 4 (L1–L5): payment authorization, suspension notice, ITBMS on the termination charge, retention of billing evidence, refund wording | — | lawyer | before `BILLING_ENABLED=true` | open |
| C7 | Phase 5 (L1–L3): Microsoft 365 mandate, bitácora privacy note (shows staff names and e-mails), its retention (2 years) | — | lawyer | before `m365_administrado` / `reporte_mensual` in prod | open |
| C8 | Phase 6: follow-up basis ("the person contacted us"), consent evidence, 90-day origin storage vs the cookies page, unsubscribe texts, retention | — | lawyer | before `MARKETING_ENABLED=true` | open |
| C9 | Privacy, terms and cookies pages final | current texts | lawyer | C | open |
| C10 | Portal MFA customer notice (texts in the portal are final; the notice by WhatsApp/e-mail before the switch) | — | lawyer + owner | before `PORTAL_MFA_ENFORCED=true` | open |
| C11 | Security-incident notices under Ley 81 (ANTAI and affected people; who decides, within which term) | procedure in `incident.md` | lawyer + owner | P | open |
| C12 | Clauses behind `precio_congelado_12m`, `salida_por_sla`, `contrato_12_meses`, `confidencialidad_nda` | flags OFF | lawyer | before switching those flags | open |

## D. Accountant [CONTADOR]

| Id | Item | Default in force | Who | Needed for | Status |
|---|---|---|---|---|---|
| D1 | Chart of accounts and concept mapping (ERP "Plan de cuentas") | initial seed | accountant | before `BILLING_ENABLED=true` | open |
| D2 | ITBMS summary and detail (informative, "pendiente revisión del contador") | as built | accountant | billing | open |
| D3 | Treatment of gateway fees, card ITBMS withholding (50 %), refunds | Phase 4 rules | accountant | billing | open |
| D4 | CSV export format | BOM, CRLF, Spanish headers, RUC and DV apart | accountant | billing | open |
| D5 | Taxes on the Conecta management fee (other than ITBMS?) | ITBMS 7 % only | accountant | billing | open |
| D6 | PAC provider choice and issuer data (`ISSUER_RUC`, `ISSUER_DV`, `ISSUER_NAME`, `ISSUER_ADDRESS`, branch, point of sale) | values in the template, to confirm | accountant + owner | before `PAC_MODE=real` | open |
| D7 | **Retention of `facturas`, facturacion and contabilidad backups**: 5 yearly sets (Código Fiscal / Código de Comercio, D20) | 5 yearly | accountant | P | open |
| D8 | Fees in the env template (Yappy 1 % min $0.02 cap $10.70; card 3.5 % + $0.50) match the signed contracts | template values | accountant + owner | before payments real | open |

## E. Amendment A1 open decisions (defaults in force)

| Id | Decision | Default in force | Who | Needed for | Status |
|---|---|---|---|---|---|
| E1 | Preventive visit counts as the included visit (corrective visits are $40 extras) | yes | owner | P | default in force |
| E2 | Extra-visit deadline: accept up to 2 h before (≥ 1 h to answer); unanswered → cancelled; accepted but absent → not billed | as stated | owner | P | default in force |
| E3 | Early termination = waived installation prorated by months left only | as stated | owner + lawyer | P | default in force |
| E4 | SLA exit after 3 breaches in 90 days; SLA credit 10 % per breached ticket, cap 100 % of the support fee; no credit for Conecta-only | as stated | owner | P | default in force |
| E5 | Signature by WhatsApp code only (e-mail code per contract by an admin with a reason) | WhatsApp only | owner | P | default in force |
| E6 | Security notices: 24 h / 48 h reminders, internal 66 h / 72 h; optional security contact | as built | owner | P | default in force |
| E7 | Site: "+ ITBMS" note; the Mastercard figure (check against the report); menu label "Conecta"; old-site guides reviewed for ISP wording | as built | owner | C | open |
| E8 | 4G failover stays out (equipment item without price; summary text?) | out | owner | L | default in force |
| E9 | Carrier credit request automatic once per outage > 6 h; no resend or 30-day follow-up | as built | owner | L | default in force |
| E10 | Price adjustment at renewal: no tool (notice says same conditions and prices) | none | owner | L | default in force |
| E11 | Public signing links keep serving the signed copy (expire some days after signing?) | keep | owner | L | default in force |
| E12 | Automatic production guard blocking contract issue until this checklist is complete | not built | owner | P | open |
| E13 | Encrypted password manager for customer credentials; "remote sessions only through Tactical RMM" rule | — | owner | P | open |

## F. Earlier owner items (copied with their current defaults)

| Id | Item (phase plan) | Default in force | Who | Needed for | Status |
|---|---|---|---|---|---|
| F4-1 | Installation not refunded by the guarantee; accepted extra visits billed in the guarantee month | as stated | owner | billing | default in force |
| F4-2 | Due date 5 days; suspension on overdue day 18 after a day-15 notice by WhatsApp and e-mail (48 h) | as stated | owner | billing | default in force |
| F4-3 | SLA credit basis = month's support fee after the combo, per ticket | as stated | owner | billing | default in force |
| F4-4 | Combo kept for the month in which Conecta ends | as stated | owner | billing | default in force |
| F4-5 | No early-termination charge when only one of two services is cancelled | as stated | owner | billing | default in force |
| F4-6 | Yappy is not an automatic charge (needs a merchant-initiated service from Banco General) | pay-now only | owner | billing | default in force |
| F4-7 | Combo only when support and Conecta are signed together | as stated | owner | billing | default in force |
| F4-8 | A quote with another monthly add-on is billed by hand | as stated | owner | billing | default in force |
| F4-9 | While suspended, monitoring opens no ticket for any RMM alert (staff still see them) | as stated | owner | billing | default in force |
| F4-10 | ITBMS withheld by state entities recorded by staff with the certificate | as stated | owner | billing | default in force |
| F4-11 | Before production: choose PAC and gateways, sandbox credentials, Meta-approved billing templates, lawyer review (C6); production starts with billing off; owner reviews the first catch-up invoices before switching it on | billing off | owner | billing | open |
| F5-1 | Report on day 1 at 8:00, including weekends and holidays | as stated | owner | reports | default in force |
| F5-2 | Report to the account's WhatsApp and billing e-mail; link valid 45 days | as stated | owner | reports | default in force |
| F5-3 | Bitácora contents as built, kept two years | as stated | owner + lawyer | reports | default in force |
| F5-4 | Every portal user sees everything of the account (limit Microsoft 365 management to marked contacts?) | everyone | owner | L | open (question) |
| F5-5 | Blocking a Microsoft 365 user frees the licence, keeps data; deletion by staff on request | as stated | owner | L | default in force |
| F5-6 | Microsoft 365 licences not billed by Vijor | not billed | owner | L | default in force |
| F5-7 | A contact who already has a login user does not get portal access automatically | by hand | owner | L | default in force |
| F5-8 | Report shows "Saldo vencido" and "Por vencer" separately | as stated | owner | reports | default in force |
| F5-9 | Before production: Microsoft app registration and consents, report templates (`vijor_reporte_mensual`), lawyer review (C7) | — | owner | reports, L | open |
| F6-1 | Initial chart of accounts and mapping reviewed by the accountant (D1) | seed | accountant | billing | open |
| F6-2 | Accounting months close in any order; only an administrator reopens, with a reason | as stated | owner | P | default in force |
| F6-3 | "BAJA"/"STOP" by WhatsApp stops follow-ups and promotions; from a customer also opens a ticket | as stated | owner | P | default in force |
| F6-4 | Follow-up sequences start off; campaigns need admin approval | as stated | owner | P | default in force |
| F6-5 | "Quiero recibir novedades" checkbox on the site? | not built | owner | L | open (question) |
| F6-6 | Send window Mon–Fri 8–18, Sat 8–12, never Sundays/holidays; max 1 promo/week and 4/month per person | as stated | owner | marketing | default in force |
| F6-7 | Follow-ups only for people who contacted Vijor themselves | as stated | owner | marketing | default in force |
| F6-8 | Accountant e-mail receives month-close/reopen/pending messages; marketing replies to the sales mailbox | as stated | owner | P | default in force |
| F6-9 | Before production: Meta templates for follow-ups and campaigns; accountant review (D1–D5); lawyer review (C8) | — | owner | marketing | open |

## G. Content flags per environment (golden rule)

"Dev today" read from `GET /flags` on 2026-11-08 (15 ON, 11 OFF). **Production starts with every flag OFF** (catalogo
seed) and the owner switches each one only when its prerequisite is true **in production** — the ERP shows the lock
text while it is not. Staging follows the same rule with its own adapters. Phase 7 added and switched no flag.

| Flag | Dev today | Production at first deploy | Control / production prerequisite | Status |
|---|---|---|---|---|
| `precios_planes` | ON | OFF | catalogue prices (no external credential) | open |
| `instalacion_gratis` | ON | OFF | catalogue promotion and its counter | open |
| `visita_gratis_2h` | ON | OFF | catalogue + real technician capacity in mesa | open |
| `respuesta_remota_2h` | ON | OFF | mesa SLA (built) + real WhatsApp and e-mail for the customer notices | open |
| `en_sitio_siguiente_dia` | ON | OFF | mesa visits (built) + real WhatsApp and e-mail + Meta templates | open |
| `visitas_incluidas` | ON | OFF | mesa visit quota (built) + real WhatsApp and e-mail | open |
| `un_solo_responsable` | ON | OFF | mesa assignment (built) + real WhatsApp and e-mail | open |
| `soporte_whatsapp_ilimitado` | ON | OFF | `WHATSAPP_MODE=real` + `EMAIL_MODE=real` + Meta-approved templates | open |
| `internet_lo_resolvemos` | ON | OFF | real WhatsApp + e-mail + monitoreo real (RMM) and `/status.unmonitoredInternetSites` empty | open |
| `aviso_incidentes_seguridad` | ON | OFF | real WhatsApp + e-mail (72-hour notices) | open |
| `visita_adicional_cotizada` | ON | OFF | real WhatsApp + e-mail (extra-visit quote and answer) | open |
| `cobro_automatico` | ON | OFF | `billingLock`: `BILLING_ENABLED=true`, PAC real, payments real with **card and ACH** | open |
| `combo_10` | ON | OFF | `billingLock`: PAC real with billing on | open |
| `garantia_primer_mes` | ON | OFF | `billingLock`: PAC real + payments real (any gateway) | open |
| `reporte_mensual` | ON | OFF | `reportLock`: `REPORTS_ENABLED=true`, storage + Gotenberg, real WhatsApp, e-mail and RMM | open |
| `precio_congelado_12m` | off | OFF | `billingLock` (PAC real) + lawyer approval of the clause (C12) | open |
| `salida_por_sla` | off | OFF | `billingLock` (PAC real) + lawyer approval of the clause (C12) | open |
| `contrato_12_meses` | off | OFF | lawyer approval of the contract text (C1, C12) | open |
| `confidencialidad_nda` | off | OFF | lawyer approval of the NDA text (C12) | open |
| `monitoreo_antivirus` | off | OFF | RMM lock: real Tactical RMM verified in staging | open |
| `respaldo_nube` | off | OFF | RMM lock: real Tactical RMM (backup convention verified) | open |
| `usuario_adicional_automatico` | off | OFF | RMM lock: real Tactical RMM (device counts) + billing | open |
| `confidencialidad_bitacora` | off | OFF | RMM lock + remote-session audit verified (monitoreo README step 8) | open |
| `respaldo_probado_mensual` | off | OFF | RMM lock: real Tactical RMM | open |
| `m365_administrado` | off | OFF | `graphLock`: Graph real + `PORTAL_MFA_ENFORCED=true` outside dev | open |
| `mfa_cuentas` | off | OFF | `NO_CONTROL` ("Sin control implementado: no se puede publicar todavía"): **needs the Microsoft 365 MFA report per customer account (Graph) — not built**; prerequisites already in place: `PORTAL_MFA_ENFORCED=true` + Graph real (`mfaLock`, Phase 7) | not buildable yet |

Deviation recorded for the owner (CONTRACT §0.4, critique B1): the task note "portal MFA = mfa_cuentas control" was not
followed — the promise is about the customer's Microsoft 365 accounts, so portal MFA is only its prerequisite.

## H. Environment switches per environment

Values at the first deploy → after the credentials / decisions (`adapters.md`):

| Id | Variable | Staging | Production at first deploy | Then | Status |
|---|---|---|---|---|---|
| H1 | `BILLING_ENABLED` | false | false | true after PAC + gateways real and C6/D1–D6 (owner reviews the first catch-up invoices) | open |
| H2 | `REPORTS_ENABLED` | false | false | true with storage, Gotenberg, real WhatsApp/e-mail/RMM | open |
| H3 | `MARKETING_ENABLED` | false | false | owner decision after C8 and Meta templates | open |
| H4 | `MARKETING_WA_TEMPLATES_REQUIRED` | true | true | stays true | default in force |
| H5 | `PORTAL_MFA_ENFORCED` (**O8**) | false | false | owner's date + customer notice (C10); one line shared by portal and services; MFA smoke after | open |
| H6 | `WHATSAPP_MODE` / `EMAIL_MODE` | simulated | **real (from the first deploy, B4)** | — | open |
| H7 | `GRAPH_MODE` | simulated | simulated (`no_disponible`) | real per `adapters.md` | open |
| H8 | `RMM_MODE` | simulated | simulated (monitoreo absent) | real per `adapters.md` | open |
| H9 | `PAC_MODE` / `PAYMENTS_MODE` | simulated | simulated (billing off) | real per `adapters.md` | open |
| H10 | `KEYCLOAK_ADMIN_MODE` | real | real | — (clientes refuses simulated outside dev/test) | default in force |
| H11 | `BACKUP_RETENTION_DAILY/WEEKLY/MONTHLY/YEARLY` | 7/4/12/5 | 7/4/12/5 | per O6/D7 | default in force |
| H12 | `BACKUP_TARGET` | local | azure | — | open |
| H13 | `NOTIF_INTERNAL_WHATSAPP`, `NOTIF_INTERNAL_EMAIL` (**O7**), `NOTIF_ACCOUNTANT_EMAIL`, `NOTIF_MARKETING_REPLY_TO` | owner's test contacts | owner's contacts | — | open |
| H14 | `TOPOLOGY` / `CADDY_MODE` | T1 / tls | per O1 | — | open |

## I. Cutover decisions

| Id | Decision | Default in force | Who | Needed for | Status |
|---|---|---|---|---|---|
| I1 | Date and window (not day 1, 15 or 18 of the month; owner free 2 h after) | — | owner | C | open |
| I2 | Who edits DNS at T0 (O2) | owner | owner | C | open |
| I3 | **O13** legacy URL list from Google Search Console merged into `legacy-redirects.csv` | initial 11 lines | owner | C | open |
| I4 | **O14** apex certificate: HTTP-01 at T0 with a measured window, or DNS-01 beforehand (S24) | HTTP-01 at T0 | owner | C | default in force |
| I5 | Who verifies (parity, redirects, forms, Kuma) | owner + operator | owner | C | open |
| I6 | Rollback triggers (`cutover.md` §7) accepted | as written | owner | C | open |
| I7 | Go/no-go sheet signed (`cutover.md` §5) | — | owner | C | open |

## J. Operations

| Id | Item | Default in force | Who | Needed for | Status |
|---|---|---|---|---|---|
| J1 | Alert recipients and hours (O7): `NOTIF_INTERNAL_*`, `ALERT_EMAIL_TO` | the owner, 24/7 for critical | owner | P | open |
| J2 | Who answers critical alerts (15 min business hours / 1 h outside) | the owner | owner | P | open |
| J3 | Meta-approved WhatsApp template for `alerta_operacion` / `alerta_operacion_resuelta` (until then e-mail is the reliable channel) | e-mail only | owner | P | open |
| J4 | Monthly review of the drill report (day 1) | owner | owner | P | open |
| J5 | Quarterly credential review: expiries (Graph secret, SAS, tokens), rotation dates, `secret-scan` 0 | owner | owner | P | open |
| J6 | Monthly review of backup size and Azure cost (`vijor_backup_last_set_bytes`) | owner | owner | P | open |
| J7 | Post-incident notes kept with the operations records | owner | owner | P | open |
| J8 | Keycloak post-import checklist (`bash infra/keycloak/provision.sh`, items 1–8) ticked per environment, then `provision.sh --verify` OK (`deploy.md` Step 8) | — | operator | S, P | open |

## Verification

- Staging: every line needed for S done or accepted. First production deploy: every P line, including the hard
  prerequisites S9, S10, S17. Cutover: every C line and the signed go/no-go sheet.
- `pnpm demo:phase7` on the dev server confirmed this file has sections A–J and 26 flag rows (structure only).

## Rollback/abort

A decision can be revisited at any time; a changed default is applied through the runbook that owns it (env change →
`deploy.md`/`rollback.md`; flags → the ERP, switching OFF always works).

Last reviewed: 2026-11-08 (Phase 7, not yet executed)
