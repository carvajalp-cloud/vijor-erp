# services/ventas

Leads, pipeline, quoter, contracts with digital signature, and the free pre-sale visit (data-model.md § ventas). Phase 1 shipped the public forms and the visit booking; **Phase 2 ships the pipeline, the quoter, the automatic contract and the OTP signature**.

## Public API (`/api/v1`, no token — the only paths the public host mounts, ADR-0006)
| Method | Path | Purpose |
|---|---|---|
| POST | `/leads` | a form (`kind`: cobertura, planes, cotizacion, contacto) → lead. Needs `consent: true` and a valid phone or email. |
| GET | `/visit-requests/availability` | free 2-hour slots (Panamá time), from mesa's last `mesa.agenda.cupos` snapshot |
| POST | `/visit-requests` | book a slot → `{ visitRequestId, leadId, token, status: "solicitada" }` |
| GET / DELETE | `/visit-requests/:id?token=` | status / cancel |
| GET | `/quotes/:id/public?token=` · `/quotes/:id/public/pdf?token=` | the quote the customer received |
| POST | `/quotes/:id/public/accept?token=` | accept + legal data (razón social, RUC/DV, representante, sitios) → contract created and sent automatically |
| GET | `/contracts/:id/public?token=` · `/contracts/:id/public/pdf?token=` | the contract (signed PDF once signed) |
| POST | `/contracts/:id/public/otp?token=` | one-time code by WhatsApp or email (`ventas.firma.otp_generado` → notificaciones) |
| POST | `/contracts/:id/public/sign?token=` | `{ code, signerName, accepted: true }` → evidence (ip, user agent, time, SHA-256 of the document) + signed PDF |

Protection (brief §3): honeypot field `website`, Cloudflare Turnstile verified server-side, `@nestjs/throttler`, Zod everywhere, capability tokens on every public resource, audit rows; OTP: 6 digits, 10 min, 5 attempts, single use, 1 per minute.

## ERP API (Keycloak roles `admin`, `ventas`)
Leads: `GET /leads?stage`, `GET /leads/:id` (timeline, visits, quotes, contracts), `POST /leads/manual` (phone/email/in person), `PATCH /leads/:id` (stage, owner, lost reason, contact), `POST /leads/:id/notes`. Quotes: `GET /catalog` (read models for the form), `POST /quotes/preview`, `POST /leads/:id/quotes`, `GET /quotes[?leadId]`, `GET /quotes/:id`, `POST /quotes/:id/send`. Contracts: `GET /contracts`, `GET /contracts/:id`, `POST /contracts/:id/resend`.

## Rules (`src/domain`, tested at the cent)
`quote.ts`: plan + $15 per extra user, Conecta per site, add-ons, combo −10 % on the support plan only with internet in the quote, installation free while the promotion is available then $200 (one-time), ITBMS 7 % half-up. `contract.ts`: COT/CON numbering per year, 12-month term (month-end clamped), OTP policy, document hash. `lead.ts`: Panamá phone normalisation, spam heuristics, attribution whitelist.

## Events
Publishes `ventas.lead.creado|actualizado`, `ventas.visita.solicitada|cancelada`, `ventas.cotizacion.enviada|aceptada`, `ventas.contrato.enviado|firmado`, `ventas.firma.otp_generado`, `ventas.promocion.consumida`. Consumes `catalogo.plan|addon|promocion|regla_descuento.*` (read models `plan_rm`, `addon_rm`, `promo_rm`, `discount_rm`), `mesa.visita.confirmada|rechazada`, `mesa.agenda.cupos` (`slot_rm`), `clientes.cuenta.creada` (lead → `ganado`), `notificaciones.whatsapp.recibido` (timeline or new lead).

## PDFs and files
Quotes and contracts are rendered from HTML (`src/infrastructure/pdf/*.html.ts`, Spanish of Panamá, NDA annex, signature evidence page) through Gotenberg and stored in Garage bucket `contratos` (`quotes/<id>/…`, `contracts/<id>/…`). The legal wording is a draft pending the lawyer's review (brief §9).

## Run
```
cp .env.example .env              # add S3_ACCESS_KEY / S3_SECRET_KEY from the root .env
pnpm --filter @vijor/ventas db:generate
pnpm --filter @vijor/ventas dev   # http://localhost:3011/api/v1/docs
pnpm --filter @vijor/ventas test  # domain + API (needs the dev stack: Postgres, NATS, Gotenberg, Garage)
```
