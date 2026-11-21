# ADR-0011 — Conecta as a managed link, and pricing v2

**Status:** accepted (2026-11-07, owner "aprobado" on the market-study corrections; implemented as amendment A1 right
after Phase 3) · **Deciders:** owner, Claude

## Context
The market study of 2026-11-06 (§7, §9 and annex D, with articles and sources) found two problems with the catalogue
approved in Phase 0:

1. **Selling the link is resale.** Marketing and billing another concessionaire's internet service in Vijor's name is
   "reventa de servicios de telecomunicaciones" (ASEP service No. 500; DE 73/1997 art. 63; definition "el mercadeo y
   facturación de un servicio de telecomunicaciones prestado por otro concesionario" in Res. AN 20596-Telco). It needs
   an ASEP concession and a contract with the ISP that authorizes the resale; "la promoción, mercadeo y reventa … sin
   concesión propia, o sin convenio" is an infraction (art. 298.8) fined B/.100,000–250,000 (art. 300). The site and
   the welcome message said "Vendemos el enlace", offered fibre, satellite, dedicated and point-to-point links and a
   4G/5G failover, and "somos tu proveedor de internet".
2. **Prices below cost once a technician is hired.** At $300 (Negocio, 15 users) and $450 (Empresa, 25 users) the
   gross margin falls to 7–11 % with a paid technician (loaded cost ≈ $1,200/month, plus ≈ $7 of tools per endpoint,
   1.5 visits/month budgeted at $24 each). At $375 and $550 it is 24–29 % in year 1 and 45–49 % at scale, still below
   the local comparables (WIT $650 for 15 PCs; MouLANier $450 for 5–15 users).

The owner approved the new prices, the managed-link model and the included visits 1/1/2 (applied in Phase 3), and
asked for everything else as a short amendment after Phase 3.

## Decision
1. **Conecta is an IT service over the link the customer contracts and pays to its own ISP**: router/firewall and
   Wi-Fi access point in comodato, link monitoring, and management of claims before the customer's provider under an
   express mandate (the customer gives its account data and any authorization letter the carrier asks for). Vijor
   never sells, resells, bills or promotes the carrier's service and never promises speeds; Conecta includes no mobile
   backup link. Code `conecta` and type `internet` stay (they are load-bearing); the catalogue name becomes
   "Conecta: gestión de enlace por sede" and the quote/contract line "Conecta: gestión de enlace por sede — <sede>";
   $79.00 per site + ITBMS 7 % (internet for businesses is taxed; only residential and educational internet access is
   exempt, art. 1057-V CF).
2. **Claims as a service to the customer**: each outage keeps the carrier's claim number and its duration; when it
   exceeds 360 minutes the claim e-mail asks the carrier, on the customer's behalf, for the proportional credit of the
   fixed charge, citing DE 73 art. 244. Res. AN 10130-Telco (prorated credit over 6 hours) is not cited by number
   until its final text is verified, and no page of the site promises any credit.
3. **Pricing v2**: Básico $150 (5 users, 1 visit), Negocio $375 (15 users, 1 visit), Empresa $550 (25 users,
   2 visits), extra user $20/month, extra on-site visit $40 one-time; combo −10 % on the support fee while Conecta is
   active and installation (free with a cap, then $200) unchanged. The preventive visit counts as one of the included
   visits; any other on-site visit is an extra visit, quoted automatically at the price the customer signed and done
   only if accepted before a deadline (2 hours before the visit by default).
4. **Every price is a version**: plan prices in `plan_prices`, add-on prices in the new `addon_prices`; a change closes
   the open version and opens a new one at the moment the catalogue seed (or the admin API) runs; nothing is
   rewritten and nothing is future-dated while ventas' read model ignores effective dates.
5. **Contracts freeze their prices and terms** (`price_terms` snapshot on the quote, copied to the contract and to
   `ventas.contrato.firmado`): a price may change only for a renewal, with 60 days' written notice and a free exit.
6. **Not approved, not built**: managed server, extra site, Protección+, 4G failover, the month-to-month variant,
   vertical landing pages and renaming the free visit stay out of the catalogue and the site.

## Alternatives considered
- **Concession No. 500 (resale)**: contract with an ISP, an annual application window, a control fee of up to 1 % of
  gross revenue and audited financial statements every year — disproportionate before the first customers; it can be
  revisited if Conecta grows.
- **Agent with a written agreement** (the ISP contracts and invoices the customer; Vijor refers for a commission):
  possibly without a concession by the literal text of art. 298.8, but pending a formal ASEP consultation (owner's
  task); if pursued it gets its own ADR.
- **Keep $300/$450/$15**: below cost at realistic technician ratios; rejected by the owner.
- **Month-to-month at +25 %**: proposed by the study, not approved; recorded only.
- **4G failover sold and billed by Vijor**: a mobile line contracted and billed in Vijor's name would itself be
  resale. If the owner ever approves the failover, the SIM is contracted in the customer's name and billed by its
  carrier, and Vijor supplies only the router and the management.

## Consequences
- The site, quotes, contracts and messages describe Conecta as link management: the technology menu, carrier
  recommendations, point-to-point links, "Consultar cobertura", the failover card and "proveedor de internet" are
  removed; the welcome message is rewritten.
- Monitoring adds the carrier claim number, the customer's carrier account and the credit request over 6 hours.
- Contracts move to template 2026-11-A1 — proportional early termination, informed renewal with a free exit,
  penalty-free exit after repeated SLA breaches, price frozen for the term, no unilateral modification and no
  liability limitation (Ley 45/2007 arts. 74 and 77), a data-processing annex (Ley 81/2019, DE 285/2021 arts. 47–49)
  and a remote-access authorization (Ley 478/2025) — all pending the owner's lawyer and marked as such on the PDFs.
- **Before the first real customer signs**, the owner confirms: lawyer review; an encrypted password manager; a real
  Tactical RMM that records every remote session; named subprocessors with their countries; WhatsApp Business
  templates or real e-mail for the code and the notices. Nothing blocks automatically unless the owner asks for a
  production guard.
- Phase 4 (billing) must never invoice the carrier's service; must bill every charge from the contract snapshot,
  Conecta-only customers per site from the quote lines (clientes stores their internet contract with a $0.00 monthly
  total), extra visits only when their quote was accepted and the visit checked out, the early-termination charge and
  the SLA credit (support fee only) exactly as the A1 template says, and a cancellation from the date the customer
  chose.
- Three content flags (`precio_congelado_12m`, `salida_por_sla`, `respaldo_probado_mensual`) and `mfa_cuentas` stay OFF
  until their controls exist; `visita_adicional_cotizada` and `aviso_incidentes_seguridad` go ON only when the A1
  demo proves their chains.
- Any later price change follows the same versioning; a dated change first needs a version-aware `plan_rm` in ventas.

## Addendum A2 (2026-11-21): resold link under concession No. 500

Status: accepted by the owner ("según lo recomendado"); contract text pending lawyer review.

Vijor Networks, S.A. holds the ANSP/ASEP concession No. 500 for the "Servicio de Reventa de Servicios de
Telecomunicaciones" (Resolución AN No. 20172-Telco, 21 April 2025). The decision above that Conecta is only the
management of the customer's own link is **superseded in part**: Conecta is "internet gestionado por sede" and each site's
link is either (a) resold by Vijor under the concession or (b) the customer's own link, managed by Vijor.

- Catalogue: `conecta` keeps code, price and versions; new add-on `enlace_reventa` (monthly, `pricing cotizado`, no list
  price) — the price is quoted per site because speed, zone and carrier vary.
- Quote: per Conecta site an optional resold-link line with a sales-entered monthly price, speed and carrier; the combo
  stays on the support plan only; totals and ITBMS include the link; `priceTerms.internetLinks` is the snapshot.
- Contract template 2026-11-A2: both modalities; for (a) the concession and resolution are named, the link's service
  levels are those of the underlying carrier and Vijor manages claims with that carrier.
- Billing: monthly line from the signed snapshot; no event enum changes.
