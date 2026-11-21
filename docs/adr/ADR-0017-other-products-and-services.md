# ADR-0017 — Otros productos y servicios: quote, contract and bill anything Vijor sells

**Status:** accepted (2026-11-21, amendment A3; owner decisions final) · **Deciders:** owner, Claude ·
**Amends:** ADR-0011 (pricing and the price snapshot: a new optional part `priceTerms.items`), ADR-0012 (billing: a new
component kind and line source), ADR-0014 (a new revenue role and account)

## Context
The owner wants to quote from a lead anything Vijor sells, not only the support plan and Conecta: computers, printers,
networks and wifi, cameras, Microsoft 365 and other licences, and one-off work or projects (the public site's "Equipos
y licencias" lines). There are no list prices for these: the salesperson types each price. A quote may contain only
these lines. They are billed like the installation (one-time, with the first invoice) or with the monthly invoice.

Owner decisions (final, 2026-11-21):
- The first-month guarantee covers **none** of these lines.
- Their revenue posts to a **new** revenue account, added the way the early-termination work added
  `gasto_penalidad_operador` and accounts 6201/2103.
- ITBMS 7 %, no combo discount, up to 50 lines, a required description, a quantity, a unit price before ITBMS and
  billing `unico` or `mensual`.
- Contract template `2026-11-A3` with market-standard sale clauses, pending the lawyer's review.
- Mobile-first ERP form (390 px, 44–48 px targets, no drop-down lists); the support-plan choice becomes a button group.

## Decision

### 1. The lines travel in the price snapshot (`priceTerms.items`)
`@vijor/events` `priceTermsSchema.items[]`: `{ kind, description (1–200), qty (1–10 000), unitPrice (2 dp, pre-ITBMS),
billing unico|mensual }`, at most 50. Kinds `computadoras | impresoras | redes | camaras | licencias | proyecto` with
their Spanish labels (`ITEM_KIND_LABEL`); line code `producto_<kind>` and line text "<Label>: <description>"
(`itemLineCode`, `itemLineDescription`). The path is the resold link's (A2): ventas body → `quote.ts` →
`priceTerms` → `ventas.contrato.firmado` → clientes pass-through on `clientes.contrato.activado` → facturacion
`BillingTerms.items`. Additive: v1 of every subject is kept; old payloads parse unchanged.

### 2. ventas
- The quote rule is: a support plan, a Conecta site **or** at least one line. `quote.ts` prices the lines after the
  add-ons and before the installation, never in the combo (the combo base holds only the support lines).
- An items-only quote has no plan to take the ITBMS rate from: it uses the catalogue's rate (the active support plan's,
  `CatalogRmService.itbmsRate`), and the snapshot keeps it.
- `quoteSplit()` (domain) gives the one-time and the monthly parts, each before ITBMS, ITBMS and total, **from the
  stored values** (`lines`, `discount`, `total`, `monthlyTotal`), so quotes stored before A3 split the same way. The ERP
  preview, the public quote, the quote PDF ("Resumen de pagos") and the contract PDF use it.
- A contract with only lines has `planCode "productos"` and `planName "Otros productos y servicios"`
  (`ITEMS_PLAN_CODE`/`ITEMS_PLAN_NAME`); `ventas.contrato.firmado.users` stays ≥ 1 (schema) and clientes ignores it.

### 3. Contract template 2026-11-A3
A2 + the lines. Without lines A3 prints exactly the A2 clauses. With lines it adds, pending the lawyer's review:
«Otros productos y servicios» (the lines with their prices; no combo; not covered by the guarantee; one-time with the
first invoice, monthly with the fee), «Entrega y aceptación» (5 business days to report a missing item or defect),
«Propiedad y riesgo» (pass on delivery), «Garantía de los equipos» (manufacturer's warranty passed through, Vijor manages
the claim), «Garantía de los trabajos de instalación» (30 calendar days of workmanship), «Devoluciones» (only for
defects), «Pago de los productos y servicios» (unused part of a monthly line credited on termination; one-time not
refunded) and, with a licence line, «Licencias de software» (vendor terms, e.g. Microsoft). The clauses that only make
sense with a service — renewal, termination, suspension, SLA, the monitoring agent — print only with support, Conecta
or a monthly line; the guarantee prints only with support or Conecta and says it excludes the lines. A3 keeps the A1
signing declarations (`A1_DECLARATION_TEMPLATES`) and has the termination clause (facturacion
`TEMPLATES_WITH_TERMINATION_CLAUSE`, `TEMPLATES_WITH_LINK_TERMINATION`).

### 4. clientes: one contract row of kind `productos`
`contractKindSchema` gains `productos`. When the signed snapshot has lines, onboarding adds one row: 0 users, 0 visits,
no sites, `planCode "productos"`; `planCode "productos"` creates no support row. Auto-renew is on only if a line is
monthly. A row that does not renew gets no 60-day notice and, when its term ends, the daily lifecycle closes it
(`cancelado`, exit `no_renovacion`, `clientes.contrato.cancelado`), so an account with only one-time products closes at
the end of the term like any other. The first-month guarantee never applies to this row (`cancellationPlan` with
`guarantee: false`). Kind columns are plain `text` in every database: no migration.

### 5. facturacion
The `productos` component bills its monthly lines in advance (source `productos`, ref
`producto:<component>:<period>:<idx>`, prorated by Panamá days, no combo); its one-time lines go once on the
subscription's first invoice, like the installation (ref `producto_unico:<subscription>:<idx>`). `fullMonth` /
`matchesSignedTotal` include the monthly lines; the first invoice waits for the `productos` row. The guarantee never
credits a `productos` line (not a guarantee source; a `garantia` exit on the row is treated as an early end); on
cancellation the unused part of a monthly line is credited (`UNSERVED_SOURCES`). Invoice line source `productos` is
added to the events enum (consumer-first).

### 6. contabilidad
Role `ingreso_productos` (25 roles), mapped from line source `productos`; default chart account **4106 "Venta de
equipos, licencias y proyectos"** (the next free income code, pending the accountant's review). A chart seeded earlier
gets the account and the role row on boot (`ChartSeed.upgrade`), as A2 did; if the accountant already used code 4106
the role stays unmapped and those invoices wait as `pendiente` (`rol_sin_cuenta`) until mapped in "Plan de cuentas".

### 7. The other consumers
mesa (`CONTRACT_KINDS`, `contract_rm.kind`; `pickContract` still picks soporte then internet: the row gives no SLA,
visits or ticket contract), reportes (types), integraciones (the row is never merged into `account_rm`: NetOps never
sees it), mercadeo (no change: text kind, segments test soporte/internet) and notificaciones (role label) accept the
kind; renewal notices of a non-renewing row are never emitted.

### 8. Front ends
apps/erp: section «Otros productos y servicios» with six big buttons that add a line, «Pago único» / «Mensual» as a
button group, the preview split; the plan choice is a button group. The ERP keeps a copy of the kinds and labels
(`src/lib/quote-items.ts`) because it does not depend on `@vijor/events` — change both together. apps/web: the
public quote shows «Resumen de pagos» and «Total (pago único)» for a one-time sale; the signing page hides the fee and
the term of a one-time sale.

## Consequences
- Deploy consumer-first: every consumer of clientes and facturacion events before the producers (release note in
  `docs/runbooks/deploy.md` §12c). No migration anywhere.
- The WhatsApp quote message (`vijor_cotizacion_enviada`, Meta-approved) prints "Mensualidad: $0.00" for a one-time
  sale, and the welcome message speaks of "tu departamento de TI" for a products-only customer: owner items.
- A products-only customer is still pushed to NetOps as a customer without services (as any account before its first
  contract): owner item.
- All A3 legal text is pending the lawyer's review; the 5-day review period and the 30-day workmanship warranty are
  the market defaults the owner asked for.
