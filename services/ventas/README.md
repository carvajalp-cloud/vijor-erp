# services/ventas

Leads, pipeline, quoter, contracts with electronic signature, and the free pre-sale visit (data-model.md § ventas). Phase 1 shipped the public forms and the visit booking; Phase 2 the pipeline, the quoter, the automatic contract and the OTP signature. **Amendment A1** (market study, 2026-11-07) adds the price snapshot, Conecta as a managed link, one-time add-ons, automatic extra-visit quotes, contract template `2026-11-A1` with the data-processing annex and the remote-access clause, and the complete signature evidence.

## Public API (`/api/v1`, no token — the only paths the public host mounts, ADR-0006)
| Method | Path | Purpose |
|---|---|---|
| POST | `/leads` | a form (`kind`: cobertura, planes, cotizacion, contacto) → lead. Needs `consent: true` and a valid phone or email. |
| GET | `/visit-requests/availability` | free 2-hour slots (Panamá time), from mesa's last `mesa.agenda.cupos` snapshot |
| POST | `/visit-requests` | book a slot → `{ visitRequestId, leadId, token, status: "solicitada" }` |
| GET / DELETE | `/visit-requests/:id?token=` | status / cancel |
| GET | `/quotes/:id/public?token=` · `/quotes/:id/public/pdf?token=` | the quote the customer received; A1: `kind` (`plan` \| `visita_extra`), `extraVisit {ticketNumber, scheduledAt, visitsIncluded, acceptBy}`, statuses `enviada \| aceptada \| rechazada \| anulada \| vencida`; a plan quote without a price snapshot (created before A1) shows `vencida` |
| POST | `/quotes/:id/public/accept?token=` | plan quotes: accept + legal data (razón social, RUC/DV, representante, sitios, optional `securityContactEmail`) → contract created and sent automatically; refuses extra-visit and pre-A1 quotes (409 `quote`) |
| POST | `/quotes/:id/public/accept-extra-visit?token=` | A1: `{ consent: true }` → 200 `{ status: "aceptada", alreadyAnswered }`; 409 `quote` when rejected, voided or past the deadline |
| POST | `/quotes/:id/public/reject-extra-visit?token=` | A1: `{ reason? }` → 200 `{ status: "rechazada", alreadyAnswered }` (mesa cancels the visit; nothing is billed) |
| GET | `/contracts/:id/public?token=` · `/contracts/:id/public/pdf?token=` | the contract (the signed PDF once signed); A1: `declarations {version, items[3]}`, `templateVersion`, `documentSha256`, `channels` per the signing policy |
| POST | `/contracts/:id/public/otp?token=` | one-time code; WhatsApp only by default (`SIGN_OTP_CHANNELS`); e-mail only when allowed for that contract (400 `channel` otherwise) |
| POST | `/contracts/:id/public/sign?token=` | `{ code, signerName, signerIdType, signerIdNumber, signerRole, accepted, authorityDeclared, remoteAccessAuthorized }` → evidence + signed PDF; 400 `signerIdNumber`, 400 `code` (claimed), 409 `contract` (document altered), 503 `code` (PDF engine or storage down) |

Protection (brief §3): honeypot field `website`, Cloudflare Turnstile verified server-side, `@nestjs/throttler` (per real client since A1: trust proxy), Zod everywhere, capability tokens on every public resource, audit rows; OTP: 6 digits, 10 min, 5 attempts, single use, 1 per minute.

## ERP API (Keycloak roles `admin`, `ventas`)
Leads: `GET /leads?stage`, `GET /leads/:id` (timeline, visits, quotes, contracts), `POST /leads/manual`, `PATCH /leads/:id`, `POST /leads/:id/notes`. Quotes: `GET /catalog` (read models for the form; add-ons carry `billing`), `POST /quotes/preview`, `POST /leads/:id/quotes`, `GET /quotes?leadId=&kind=&visitId=&limit=`, `GET /quotes/:id` (`kind`, `visitId`, `priceTerms`, `rejectedAt`, `voidedAt`, `voidReason`), `POST /quotes/:id/send`. Contracts: `GET /contracts`, `GET /contracts/:id` (`templateVersion`, `pdfSha256`, `allowEmailOtp…`, signature evidence), `POST /contracts/:id/resend`, `POST /contracts/:id/allow-email-otp { reason }` (admin only; audited).

## Rules (`src/domain`, tested at the cent, ≥ 90 % lines)
`quote.ts` — the only place that computes a quote: plan + the add-on price per user above the plan, Conecta one line per site (`<catalogue name> — <sede>`), add-ons monthly or one-time by `billing`, combo on the support plan only (never Conecta, never add-ons), installation free while the promotion is available then its fallback price (one-time), ITBMS of the plan (or of the request for a plan-less quote) half-up; `priceTermsOf` is the snapshot a signed contract keeps (D2); `extraVisitAcceptBy` is the extra-visit deadline (start − `EXTRA_VISIT_ACCEPT_LEAD_MIN`, never earlier than 60 min after sending, never after the start). `contract.ts` — COT/CON numbering, 12-month term, OTP policy, SHA-256, template `2026-11-A1`, signer ID normalisation (cédula, pasaporte, RUC), the three signing declarations (A1 set and the legacy set for contracts issued before A1). `legal.ts` — the subprocessor list of Annex B (d) and `hasPendingSubprocessors()`. `lead.ts` — Panamá phone normalisation, spam heuristics, attribution cleaning (`cleanAttribution`, `sanitizeReferrer`, Phase 6). No price number is written in a PDF template: every amount comes from the quote or contract snapshot.

## Price snapshot (D2, D3)
A quote stores `price_terms` at creation (plan, Conecta price per site, extra-user and extra-visit prices, ITBMS rate, combo %, SLA credit %, installation value). The contract copies it (plan name and included visits come from it, not from `plan_rm`), `ventas.contrato.firmado.v1.priceTerms` carries it, and nothing re-prices a signed contract. A plan quote without a snapshot (created before A1) can no longer be accepted.

## Extra-visit quotes (D10)
`mesa.visita_extra.requerida.v1` → the account's first lead → price from the signed contract's `priceTerms.extraVisitPrice` (fallback: the `visita_adicional` add-on only when `billing = unico`; never a monthly line) → a `visita_extra` quote (idempotent by `visit_id`, unique index `quotes_visit_uq`) rendered and sent at once, `validUntil = acceptBy`, with the ticket's correlation. The customer accepts or rejects on the public page (`ventas.cotizacion.aceptada.v1 {kind "visita_extra"}` / `ventas.visita_extra.rechazada.v1`); `mesa.visita_extra.anulada.v1` voids the quote (`anulada`, never billed). Visits flagged before ventas A1 ran are re-emitted by mesa `POST /admin/extra-visits/republish`. Since Phase 4 (§17 H9) both `cotizacion.enviada` and `cotizacion.aceptada` of a `visita_extra` quote carry `extraVisit.unitPrice` (`{ amount, currency: "USD" }`, pre-ITBMS) = the quote's own `priceTerms.extraVisitPrice` (snapshot or catalogue source alike), and facturacion bills that accepted price.

## Attribution (Phase 6, D28–D29)
`POST /leads` and `POST /visit-requests` accept an optional `attribution` object: the flat fields `source`, `medium`, `campaign`, `content`, `term` (≤ 200), `referrer`, `landingPath` (≤ 500) are the **last non-direct touch** (Phase-1 meaning), plus `clickIdKind` (`gclid` | `fbclid` | `msclkid` — the kind only, never the click id), `at` (ISO date-time with zone) and `firstTouch` (the first visit, same fields) captured first-party by apps/web. Unknown keys are stripped at both levels; an unknown `clickIdKind` or a malformed `at` is a 400. `cleanAttribution` (`src/domain/lead.ts`) then keeps only what the event contract carries: values trimmed and cut at 200 characters, referrers reduced to `origin + path` by `sanitizeReferrer` (no query, fragment or credentials; a non-http(s) or invalid URL is dropped), `at` normalised to UTC ISO, a `firstTouch` nested inside `firstTouch` dropped. The cleaned object is stored as is in `leads.attribution` (jsonb, no migration), returned by `GET /leads/:id` and carried by `ventas.lead.creado.v1.attribution` (`Attribution` of `@vijor/events`, optional, additive); mercadeo builds first/last-touch reports from that event only. A Phase-1 body (flat fields only) behaves exactly as before.

The `ventas.lead.creado.v1` envelope `actor` tells mercadeo who started the contact (D16/M2, `initiatedByContact`): a lead created from an inbound WhatsApp (`PipelineService.applyWhatsappInbound`) carries `actor: { kind: "system" }` (plus the causing message's correlation when the consumer passes it); a lead created by staff in the ERP (`POST /leads/manual`) carries `{ kind: "user", id }` and is never enrolled in a seguimiento; a site-form lead carries no actor (`source: "web"` is enough).

## Signature evidence (D19–D23, D35)
`signature_events` stores: signer ID type and normalised number, role, the authority and remote-access declarations (`declarations` verbatim, `authority_declared`, `remote_access_authorized`), the verified phone (null for an e-mail code, with `evidence.emailFallback`), the consumed code (`otp_code`) and its request/expiry/consumption times and failed attempts, the time, the client IP (trust proxy `loopback, linklocal, uniquelocal`) and the browser's user agent (forwarded by apps/web), the **SHA-256 of the presented document** (`pdf_sha256` = `contracts.pdf_sha256`, computed at issue) and the **SHA-256 of the signed document** (`signed_pdf_sha256`), the template version and the environment. The code is claimed atomically before any rendering, the stored document is re-hashed against its issue hash (409 `documento alterado`), and the final transaction re-checks the status under `FOR UPDATE`: one code signs once (one `ventas.contrato.firmado`, one `ventas.promocion.consumida`). The signer's ID number never leaves ventas in an event (Ley 81, data minimisation).

## PDFs and files
Quotes, contracts and the evidence page are HTML (`src/infrastructure/pdf/*.html.ts`, Spanish of Panamá) rendered by Gotenberg and stored in the Garage bucket `contratos` (`quotes/<id>/…`, `contracts/<id>/…`). The signed PDF is the stored unsigned bytes + one evidence page merged by Gotenberg (`PdfService.merge`, `contracts/<id>/<number>-firmado.pdf`); the customer gets it by link (`/firma/<id>?token=`) with its SHA-256 (`contrato_firmado`, notificaciones). Staff verification: `sha256sum` of the downloaded file = `signed_pdf_sha256`. Every clause, annex item, declaration and evidence line is **pendiente revisión de abogado**: the contract header and footer print "Texto pendiente de revisión de abogado (plantilla 2026-11-A1)" and the quote footer "Condiciones pendientes de revisión de abogado (plantilla 2026-11-A1)".

## Env (A1)
`SIGN_OTP_CHANNELS` (default `whatsapp`; comma list of `whatsapp`, `email`), `EXTRA_VISIT_ACCEPT_LEAD_MIN` (default 120, 0–1440). No new secret.

## Gate before the first real signature (contract A1 §0.7 — owner checklist, nothing blocks automatically)
- [ ] The lawyer reviewed the template; every clause becomes `aprobada por abogado` in a new template version (this removes the review marker).
- [ ] An encrypted password manager is in use for customer credentials (clause «Acceso remoto y custodia de credenciales», Annex B a).
- [ ] A real Tactical RMM records every remote session (date, time, technician, device) and "remote sessions only through Tactical RMM" is in force.
- [ ] The subprocessor table of Annex B (d) has every provider and country filled in (`hasPendingSubprocessors()` is false).
- [ ] WhatsApp Business templates are approved, or e-mail is real, for the signing code and the notices.
- [ ] Staff use two-step verification on the administration tools (recommended).

## Events
Publishes `ventas.lead.creado|actualizado`, `ventas.visita.solicitada|cancelada`, `ventas.cotizacion.enviada|aceptada` (A1: `kind`, `extraVisit`, `total`), `ventas.contrato.enviado|firmado` (A1: `link`, `templateVersion`, `priceTerms`, signature extras), `ventas.firma.otp_generado`, `ventas.promocion.consumida`, `ventas.visita_extra.rechazada` (A1). Consumes `catalogo.plan|addon|promocion|regla_descuento.*` (read models `plan_rm`, `addon_rm` with `billing`, `promo_rm`, `discount_rm`), `mesa.visita.confirmada|rechazada`, `mesa.agenda.cupos` (`slot_rm`), `mesa.visita_extra.requerida|anulada` (A1), `clientes.cuenta.creada` (lead → `ganado`), `notificaciones.whatsapp.recibido` (timeline or new lead).

## Run
```
cp .env.example .env              # add S3_ACCESS_KEY / S3_SECRET_KEY from the root .env
pnpm --filter @vijor/ventas dev   # http://localhost:3011/api/v1/docs
pnpm --filter @vijor/ventas test  # domain + API (needs the dev stack: Postgres, NATS, Gotenberg, Garage); stop the running ventas first
```
The integration suites snapshot and restore the catalogue read models they touch, so the live quoter keeps the catalogue values after a test run.
