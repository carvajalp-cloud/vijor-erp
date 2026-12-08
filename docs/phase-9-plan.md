# Phase 9 — Services 2027 (amendment A4, ADR-0018)

**Status:** proposed 2026-12-08, waiting for the owner's "aprobado". Branch `phase/9-servicios-2027` from
`phase/8-prospeccion` (5c47e4a). No deploy without the owner's confirmation.

**Goal:** a salesperson builds and sends a proposal of the 2027 monthly services in under 5 minutes without doing any
arithmetic. Prices come from catalogo, ventas computes, the PDF is generated, and the owner approves only proposals
with a discount or equipment.

> Production today is p24 (`feat/spam-correo`, child of 5c47e4a). Before any deploy of this branch, `feat/spam-correo`
> is merged into it (no overlap expected: p24 touches notificaciones' inbox reader).

## 1. Domain (ventas, `src/domain/`, decimal.js, no I/O)

### `serviceProposal.ts` (beside `proposal.ts`, sharing only its statuses and `nextStatus`)
Input:
```ts
{ preset?: "vigilado" | "negocio_seguro" | "siempre_abierto"; services?: ServiceCode[];
  sites: number; users: number; usesOwnInternet: boolean;
  internetLinks: { carrierCost: string; carrierCode: string; role: "principal" | "segundo"; site: number }[];
  ownSecondLink?: { description: string };            // customer's own second link (enables `respaldo`)
  equipment: { description: string; qty: number; unitCost: string; unitPrice: string }[];  // chargeType nrc
  installationPrice?: string;                          // admin only; default catalogue price
  discounts?: { block: "nrc" | "mrc"; amount: string; reason: string }[];
  catalogue: ServiceCatalogueSnapshot;                 // prices, costs, markup, carriers in force — passed in
}
```
Output: `{ lines[] (each with chargeType), nrc: Block, mrc: Block, firstPayment: {nrc, mrc, total},
contractValue12m: {nrc, mrcMonthly, months: 12, total}, margin: {mrcMonthly, nrc}, approval: "aprobada" | "por_aprobar",
priceTerms }`, `Block = { subtotal, discount, taxable, itbms, total }`.

Rules (error codes): `vigilado` and `instalacion` always, one per site (added by the preset, re-checked);
`respaldo` needs a `segundo` link or `ownSecondLink` (`respaldo_sin_segundo_enlace`); `internet_vijor` price =
cost × (1 + markup) half-up, a typed price lower than that → `margen_internet_minimo`; carrier not in force →
`operador_sin_convenio`; installation < 111.00 → `instalacion_bajo_piso`, < 125.00 only for admin
(`instalacion_solo_admin`); line without chargeType → `tipo_cargo_requerido`; `asistente_365` users ≥ 1;
discount only on one block, MRC discount ≤ the non-internet MRC (internet margin floor holds), NRC discount never
takes the installation below 111.00 per site (`descuento_bajo_piso`). ITBMS 7 % per block on the block's taxable
amount, half-up to 2 decimals. Approval: no discount, no equipment and installation at list price → `aprobada`;
otherwise `por_aprobar`.

### `commission.ts`
`commissionOf(priceTerms, eligible)` → `{ mrcPart, nrcPart, total }`: one month of MRC after discount, counting
`internet_vijor` as price − carrier cost; 10 % of max(0, NRC collected − NRC cost) (gateway 121.93 + installer 50.00
per site + equipment cost). Status `por_pagar` (held) → `liberada` (3 paid invoices of the account issued after the
signature) → `pagada` (admin marks). With the list prices the installation margin is negative (125 − 171.93), so the
NRC part is 0 unless equipment has margin.

### Required unit cases (ITBMS 7 %, half-up)
| Case | Data | MRC | ITBMS | MRC total | NRC total |
|---|---|---|---|---|---|
| Vigilado | 1 site, own internet | 25.00 | 1.75 | 26.75 | 133.75 |
| Negocio seguro | 1 site, 8 users, own internet | 116.00 | 8.12 | 124.12 | 133.75 |
| Siempre abierto | 1 site, 8 users, own main, second link cost 35.00 | 222.25 | 15.56 | 237.81 | 133.75 |
| Internet Vijor | main link cost 35.00 + Vigilado | 72.25 | 5.06 | 77.31 | 133.75 |
| Negocio seguro, blocks | NRC 125.00 + 8.75 = 133.75; MRC 116.00 + 8.12 = 124.12; first payment 257.87; 12 m = 133.75 + 12 × 124.12 = 1 623.19 |
| With equipment | 2 APs × 189.00 go into NRC only; MRC unchanged; status `por_aprobar` |
| Errors | link cost 35.00 at 45.00 → `margen_internet_minimo`; installation 100.00 → `instalacion_bajo_piso`; line without chargeType → `tipo_cargo_requerido` |

Plus: discount per block, carrier not in force, respaldo without second link, commission cases (Negocio seguro =
116.00; Siempre abierto = 175.00 + 12.25 = 187.25; partner = 0). ventas domain coverage gate ≥ 90 % lines / 85 % branches.

## 2. Catalogue (catalogo)
- Tables `services` (code, name, unit `sede|usuario|local|enlace`, chargeType, min qty, `legacy` false, sort),
  `service_prices` (version: price, internal cost, params JSON such as `INTERNET_MIN_MARKUP`, `INSTALLATION_FLOOR`, `EARLY_CANCELLATION_FEE` (150.00),
  gateway and installer cost; effective_from/to) and `carriers` (code, name, `resale_agreement_in_force`,
  agreement ref, expires_on). Admin API: `PUT /services/:code` (new version only when a value changes),
  `PUT /carriers/:code`. Public `GET /services` returns no cost; costs only on the admin route.
- Events `catalogo.servicio.publicado.v1`, `catalogo.operador.actualizado.v1`; republish includes them.
- Seed 2027 (table of ADR-0018 §3) + flags `asistente_whatsapp_24_7`, `reporte_mensual_automatico` OFF. Legacy plans
  and add-ons are not touched.

## 3. ventas (application, HTTP, PDF, messages)
- Read models `service_rm`, `carrier_rm` from the new events.
- Table `service_proposals` (`PS-YYYY-NNNN`, lead, inputs, priceTerms, statuses of `proposal.ts`, valid 15 days),
  `salespeople` (keycloak sub, e-mail, `commission_eligible`), `commissions`, `invoice_rm` (from
  `facturacion.factura.emitida` / `pago.registrado`: account, invoice, balance).
- `POST /service-proposals/preview` (live totals, no write), `GET /service-proposals/presets?sites&users` (example
  price per card), `POST /service-proposals`, `POST /:id/actions/{enviar_a_aprobacion,aprobar,devolver,anular}`,
  `POST /:id/send {channel: whatsapp|email}`, `GET /:id/pdf`. Costs and margin only for role admin.
- On send (`aprobada → enviada`) the proposal materialises a **quote** with the `services` snapshot, so the existing
  public link `/cotizacion/<id>` → acceptance → contract → WhatsApp-code signature → `ventas.contrato.firmado` is reused.
  Contract template **2027-01-A4** (comodato, 12 months, Internet Vijor with its carrier, no speed, pending lawyer),
  added to `A1_DECLARATION_TEMPLATES` and facturacion's template lists.
- On `ventas.contrato.firmado` with services: admin tasks (`lead_activities`, idempotent `auto_key`):
  «Comprar gateway a Intcomex — sede N» per site and «Agendar instalación con el instalador (US$50)» per site; and the
  commission row.
- PDF `infrastructure/pdf/service-proposal.html.ts`: #2E5BFF / #30098B, Poppins titles, Inter text (woff2 bundled,
  OFL), Vijor logo; one line per service; MRC table first, NRC table second, each with subtotal/ITBMS/total; box with
  «Primer pago = pago único + primer mes» (sum visible) and «Total del contrato a 12 meses» (formula visible); «US$X al
  mes» / «US$Y una sola vez»; «Funciona con tu internet actual» when it applies; valid 15 days; salesperson contact;
  legal texts marked «pendiente revisión de abogado». Never carrier, speed or SLA credit (guard test on PDF, message,
  public quote page and invoice).
- Message (notificaciones code `propuesta_servicios`, WhatsApp + e-mail): two fixed lines «Pago mensual (MRC): US$X
  al mes, con ITBMS» and «Pago único (NRC): US$Y una sola vez, con ITBMS», then the PDF link. Meta template
  `vijor_propuesta_servicios` to approve (outside the 24-h window WhatsApp needs it).

## 4. Other modules
- `@vijor/events`: optional `priceTerms.services`; `invoiceLineSource` + `servicios`; the two catalogo events.
- clientes: contract row kind `servicios` (sites, users) when the snapshot has services; pass-through of priceTerms.
- facturacion: lines source `servicios` from the snapshot only; NRC once on the first invoice, MRC monthly (prorated
  like the others); first invoice PDF in two sections «Pago único (NRC)» / «Pago mensual (MRC)», later invoices MRC
  only; early cancellation before 12 months = one line of US$150.00 (`EARLY_CANCELLATION_FEE` from the snapshot) on
  the closing invoice, gateway returned (§6 decision 3). No first-month guarantee on services.
- contabilidad: role `ingreso_servicios` (seeded to the support revenue account until the accountant says otherwise);
  `internet_vijor` → `ingreso_conecta` like A2. reportes/mercadeo: accept the new source value.
- mesa: tickets allowed on a `servicios` row (no SLA credit). integraciones: sends its sites to NetOps.
- apps/erp: lead card button «Propuesta de servicios» → 3-step wizard (Paquete · Datos · Resumen) as in the brief;
  all numbers from `/preview`; copy in `messages/es-PA.json`, "tú"; real `<button>`s, labels, keyboard; cost and margin
  only for admin; «Enviar a Pablo para aprobar» when approval is needed. Admin pages: Servicios 2027 (prices/costs)
  and Operadores (agreement checkbox). The old quote form is **updated to the new catalogue**: its plan/Conecta
  part is replaced by the 2027 services (same wizard rules, all numbers from ventas); A3 "Otros productos" lines and
  project proposals stay. Legacy contracts keep billing from their snapshots.
- mesa/integraciones: Vigilado is delivered by Vijor NetOps (ready); the ERP only sells and bills it and pushes the
  sites through integraciones (`NETOPS_MODE=real` in production, owner's deploy step).

## 5. Deploy order (consumer-first, D38) — not executed in this phase
events → contabilidad, reportes, mercadeo (accept `servicios` source) → clientes + facturacion → mesa → integraciones →
notificaciones (template) → ventas → catalogo (migration + seed 2027 + republish) → erp. Migrations: catalogo, ventas,
clientes, facturacion, contabilidad (additive only).

## 6. Owner decisions (2026-12-08)
1. **Tests, e2e and `pnpm demo:servicios`** run on a throwaway stack on the server: separate compose project
   `vijor-p9test` (Postgres + NATS + Gotenberg, own volumes and ports, `nice`, one service at a time, at a quiet
   hour), removed at the end. Production databases are never used.
2. **Old quote form:** updated to the new catalogue (§4 apps/erp).
3. **Early cancellation:** fixed US$150.00 before 12 months; the gateway is returned.
4. **Website vijornetworks.com:** out of this phase.
5. **Vigilado** is sold now: Vijor NetOps delivers it; the ERP only bills it.

## 7. Commits (English, Conventional)
`docs: ADR-0018 and phase 9 plan` → `feat(events)` → `feat(catalogo)` (+ migration, seed) → `feat(ventas): service
proposal domain` → `feat(ventas): proposals, PDF, tasks, commission` → `feat(clientes|facturacion|contabilidad|mesa|
integraciones)` → `feat(notificaciones)` → `feat(erp)` → `test` → `chore(demo): demo:servicios` → `docs: CLAUDE.md Phase 9`.

## 8. Done when
Unit cases green and coverage gate met; integration (catalogo, ventas, facturacion) and the wizard e2e green where §6.1
says; `pnpm demo:servicios` builds the three proposals, approves the one with equipment, signs Negocio seguro and
checks the purchase/installation tasks and the snapshot in facturacion; CLAUDE.md «Phase 9 specifics»; summary and
review commands handed to the owner. No deploy.
