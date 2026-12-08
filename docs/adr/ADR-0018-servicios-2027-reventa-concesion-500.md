# ADR-0018 — Services 2027, «Internet Vijor» under concession No. 500 (amendment A4)

**Status:** proposed (2026-12-08), owner decisions recorded 2026-12-08, waiting for the owner's "aprobado" · **Deciders:** owner, Claude
**Amends:** ADR-0011 (and its addendum A2), ADR-0017 (A3). **Does not touch:** ADR-0016 (ERP puro / NetOps).

> Numbering note: the owner's brief called this "ADR-0016, amendment A2". Both names are taken (ADR-0016 = ERP puro and
> Vijor NetOps; A2 = the resold link of 2026-11-21; A3 = other products, ADR-0017). This record is therefore
> **ADR-0018 / amendment A4**. Content is the brief's.

## Context
1. Vijor Networks, S.A. holds ASEP concession **No. 500** (reventa de servicios de telecomunicaciones, Resolución AN
   No. 20172-Telco of 21 April 2025). A2 already let a Conecta site carry a resold link with a sales-entered price.
2. ADR-0011 (Context §1) recalls that resale also needs **a contract with the carrier that authorizes it**; selling
   without concession *or without that agreement* is an infraction (DE 73/1997 art. 298.8, fine art. 300). A2 recorded
   the carrier per link but never checked the agreement.
3. For 2027 the owner wants a monthly-services catalogue a salesperson can quote in under 5 minutes without doing any
   arithmetic: five services, a resold internet line priced from the carrier's public price, one installation, three
   package presets, and a PDF that never confuses the one-time charge with the monthly charge.

## Decision
1. **New catalogue line «Internet Vijor»** (code `internet_vijor`): internet sold in Vijor's name. The carrier
   (Cable & Wireless, Ovnicom, Ufinet, …) is an **internal field**. It is printed **only in the contract** (where the
   concession requires naming the underlying carrier). It never appears in a proposal, its PDF, the site, WhatsApp or
   e-mail messages, invoices or reports. A guard test asserts it for every output.
2. **Carrier agreement check.** catalogo keeps a small `carriers` table administered by the admin: name, internal code,
   checkbox **«convenio de reventa vigente con <operador>»**, agreement reference and optional expiry date. ventas
   refuses an `internet_vijor` line whose carrier is not marked in force (`operador_sin_convenio`); the ERP lists only
   carriers in force. An expired date counts as not in force.
3. **Catalogue 2027** (versioned prices as in A1: a change opens a new version, nothing is rewritten):

   | Code | Customer name | Charge | Unit | Price | Internal cost (admin only) |
   |---|---|---|---|---|---|
   | `vigilado` | Internet vigilado | MRC | site | 25.00 | 1.00 |
   | `respaldo` | Siempre en línea (gestión del segundo enlace) | MRC | site | 20.00 | 0.00 |
   | `seguridad` | Seguridad administrada | MRC | site | 35.00 | 8.25 |
   | `asistente_365` | Asistente por WhatsApp + Microsoft 365 administrado | MRC | user (min 1) | 7.00 | 3.00 |
   | `wifi_resenas` | Wifi de clientes con reseñas | MRC | local | 39.00 | 1.00 |
   | `internet_vijor` | Internet Vijor | MRC | link | carrier cost × (1 + `INTERNET_MIN_MARKUP`) | carrier cost |
   | `instalacion` | Instalación con equipo incluido | NRC | site | 125.00, floor 111.00 | gateway 121.93 + installer 50.00 |

   `INTERNET_MIN_MARKUP = 0.35` is a versioned catalogue parameter. Packages are presets, not prices: *Vigilado*,
   *Negocio seguro* (vigilado + seguridad + asistente_365), *Siempre abierto* (vigilado + respaldo + second link +
   seguridad + asistente_365 + wifi_resenas).
4. **Mandatory content:** every service proposal has `vigilado` and `instalacion` per site; `respaldo` needs a second
   link (an `internet_vijor` line marked *segundo enlace*, or the customer's own second link described). `internet_vijor`
   is never below cost × 1.35 (`margen_internet_minimo`); the installation is never below 111.00
   (`instalacion_bajo_piso`); only an admin may lower it, and a lower installation is a discount.
5. **NRC and MRC are always apart.** Every line carries `chargeType` `nrc` (one-time: installation, equipment) or `mrc`
   (monthly: services, internet); a line without it is invalid (`tipo_cargo_requerido`). Totals are two blocks, each
   with its own subtotal, ITBMS (7 %, half-up to 2 decimals on the block subtotal) and total, plus
   `firstPayment = NRC total + first MRC total` and `contractValue12m = NRC total + 12 × MRC total`. No loose "total".
   A discount applies to one block, never to "the total"; it is approved by the owner.
6. **Approval:** a service proposal without discount and without equipment lines is approved automatically
   (`borrador → aprobada`); otherwise `por_aprobar` and an admin approves. Same statuses and transitions as
   `proposal.ts`. (Project proposals keep "always approved".)
7. **Snapshot:** the proposal freezes its prices in `price_terms`. `PriceTerms` gains an **optional** `services` block
   (lines with code, unit, qty, unit price, chargeType, site, link role, carrier) and the two block totals. Optional
   field = additive, so no `.v2` event; deployed consumer-first (D38). facturacion bills only from that snapshot.
8. **Legacy catalogue:** Conecta (and `enlace_reventa`) and the support plans Básico, Negocio, Empresa stay as they are
   for signed contracts: prices, versions, snapshots and billing untouched. The new wizard never offers them.
9. **Unchanged from ADR-0011:** no speed is promised (the speed is not even stored for `internet_vijor`), no SLA or
   carrier credit is mentioned, ITBMS 7 % (business internet is taxed). Time promises («24/7», automatic monthly
   report) only behind content flags `asistente_whatsapp_24_7` and `reporte_mensual_automatico`, OFF until the real
   service exists (golden rule).
10. **Comodato and term:** contract of 12 months; the gateway stays in comodato and is returned when the service ends;
    ending before 12 months = a fixed **US$150.00 early-cancellation charge** (owner, 2026-12-08; versioned catalogue
    parameter `EARLY_CANCELLATION_FEE`), billed once by facturacion with the closing invoice. Contract template **2027-01-A4**, every legal text marked
    "pendiente revisión de abogado".
11. **Commission** (ventas): one month of the new MRC (for `internet_vijor` only the margin, never the carrier cost) +
    10 % of the gross margin collected on installation and equipment (never negative); held as `por_pagar` until the
    account has 3 paid invoices. Users flagged `commission_eligible = false` (the partner) generate none.

## Alternatives considered
- **Reuse `enlace_reventa` (A2) for Internet Vijor:** it lives inside Conecta, stores speed and prints the carrier on
  the quote. Rejected: the new line must hide the carrier and must not carry a speed.
- **A `.v2` PriceTerms / `ventas.propuesta_servicios.*.v1` events:** not needed, an optional block is additive (as A2
  and A3 did). They are created only if implementation proves a consumer must react to the proposal itself.
- **Free-text carrier with no agreement check:** rejected, it is exactly the infraction ADR-0011 described.

## Consequences
- catalogo: new tables `services`, `service_prices` (price, internal cost, parameters, versions) and `carriers`; new
  events `catalogo.servicio.publicado.v1`, `catalogo.operador.actualizado.v1`; seed 2027 + republish.
- ventas: `src/domain/serviceProposal.ts` and `src/domain/commission.ts` (coverage gate 90/85), proposal table, PDF,
  admin tasks, commissions, `salespeople.commission_eligible`; reads facturacion events for the 3-paid-invoices rule.
- clientes: a contract row of kind `servicios` (sites, users of `asistente_365`). mesa may open tickets on it;
  integraciones sends its sites to NetOps. **Vigilado is delivered by Vijor NetOps** (ready, owner 2026-12-08):
  monitoring, carrier claim, WhatsApp notice and report are NetOps's; the ERP only sells and bills it (ADR-0016: never
  a monitoring feature in the ERP).
- The legacy quote form is **replaced** by the new catalogue: it no longer offers Conecta or the support plans
  (owner, 2026-12-08); A3 "Otros productos" and project proposals stay.
- facturacion: new line source `servicios`; NRC once on the first invoice and MRC monthly, first invoice in two
  sections; early-termination of the comodato. contabilidad: role `ingreso_servicios`; `internet_vijor` posts as
  `ingreso_conecta` like A2 until the accountant asks otherwise.
- **Before a real customer signs:** lawyer review of 2027-01-A4; at least one carrier with its agreement marked in
  force; integraciones with `NETOPS_MODE=real` in production so the new sites reach NetOps; Meta template `vijor_propuesta_servicios` approved.
