# Task 2 — service datasheets on the web + new service «Servidores vigilados» in the ERP

Owner request (2026-12-17):
- the 6 current services and the new server service each get a datasheet, as a PDF and as a web page;
- the new service goes into the ERP with all its parts: sales, contract, support.

Do Task 1 first. Phase branch: `phase/14-fichas-servidores`, under the usual gates of `CLAUDE.md`. No deploy without the owner's «aprobado».

## Source of truth

- `docs/chat/fichas/servicios-vijor.json`:
  - per service: slug, catalogue code, tagline, price, steps (with who does each), what's included, who does what, requirements, exclusions, note;
  - the common conditions;
  - for servers: plans, installation, discount, response times, supported OS, exclusions, requirements, entry offer.
  - Copy is already in «tú». Do not invent copy or prices; ask Pablo if something is missing.
- `docs/chat/fichas/Vijor_Ficha_<slug>.pdf` (7) and `Vijor_Catalogo_fichas_servicios.pdf`.
- Never name a carrier on the web or in sales material (Phase 9 rule).

## A. catalogo (prices first; the site shows prices only from the catalogue)

- Add the server service to `services/catalogo/src/domain/services-data.ts`, under the Phase 9 model (`chargeType`, versioned `service_prices`):
  - `servidores_vigilancia` 35.00 MRC per server;
  - `servidores_administrado` 65.00 MRC per server, recommended;
  - `servidores_critico` 95.00 MRC per server;
  - `instalacion_servidor` 150.00 NRC per server;
  - volume rule: −15 % on the MRC from 10 servers. Pricing rules go in `domain/`, coverage gate.
- Check that the six existing services match the JSON (names, prices); report differences instead of changing them.

## B. apps/web (Cloudflare Workers, build-time catalogue snapshot)

1. `/servicios/<slug>` for the 7 services (static, from a typed copy of the JSON in `messages/es-PA.json`; prices from the snapshot). Sections:
   - header: name, tagline, price «US$X al mes»;
   - how it works (steps with who);
   - what's included (cards with icon);
   - who does what;
   - requirements;
   - what's not included;
   - note;
   - common conditions;
   - buttons: «Pide tu diagnóstico gratis» → `/cotizar?plan=<code>`, WhatsApp, «Descargar ficha (PDF)».
   - The servers page also shows:
     - the 3 plans, with «Recomendado» on Administrado;
     - the response-time table;
     - the supported OS;
     - the entry offer «Escaneo gratis de hasta 3 servidores».
2. PDFs served as static assets at `/fichas/<slug>.pdf` (copy from `docs/chat/fichas/`).
3. `/nuestros-servicios`: every card links to its page and PDF. Add the server card «desde US$35 por servidor al mes».
4. `/cotizar?plan=servidores`: ask the number of servers, the OS of each (Windows/Linux + version) and whether it faces the internet. Relay it through the existing signed lead path (`/api/leads` → ventas).
5. SEO:
   - a unique title and description per page;
   - JSON-LD `Service` + `Offer`;
   - the sitemap;
   - `llms.txt` with the 7 services and prices;
   - internal links from the home page and `/ciberseguridad`.
6. Tests: extend `tools/e2e/run-web-cf.sh`. Each page renders, each PDF is 200 with `application/pdf`, and the servers quote form relays.

## C. ventas

- The lead with `plan=servidores` stores a server inventory: name, OS and version, role, internet-facing.
- A proposal by plan × servers with the automatic volume discount, plus a funnel step «escaneo gratis» (inside the open stages, as in the Phase 8 prospecting rules) with the vulnerability report attached.
- `serviceProposal.ts` prices it. NRC and MRC blocks as in Phase 9.

## D. Contract

- New template version (for example `2027-01-A5`) = A4 + annex «Servidores vigilados», marked «pendiente revisión de abogado».
  - Add it to the template lists in ventas and facturacion, as `CLAUDE.md` requires.
- Annex clauses:
  - scope and exclusions as in the datasheet;
  - agreed maintenance window;
  - customer approval for reboots of critical servers and for out-of-cycle critical patches;
  - the customer keeps a current backup;
  - Vijor is not liable for third-party software failures caused by a vendor patch, and rolls the patch back when possible;
  - response times;
  - administrative access only through the vault, never stored in plain text in the ERP;
  - confidentiality;
  - systems without vendor support.
- **Show the annex text to Pablo before enabling it.**

## E. clientes, facturacion, contabilidad

- clientes: one `servicios` row covers the servers (the count per contract).
- facturacion: bills from the signed snapshot, as in Phase 9.
- contabilidad: `ingreso_servicios`. Ask the accountant whether the service needs its own account.

## F. mesa (support)

Ticket kinds / categories:
- servidor caído;
- señal de ataque (→ the existing `incidente_seguridad` flow when confirmed);
- vulnerabilidad crítica;
- vulnerabilidad alta;
- parche fallido;
- ventana de parches.

Clocks from the datasheet:

| Category | Notice | Fix |
|---|---|---|
| Servidor caído / señal de ataque | 15 min | Immediate attention |
| Critical | 1 h | 72 h with approval |
| High | 4 business h | 7 days |

Rules in `domain/`; sweep as today.

## G. notificaciones

Templates for WhatsApp and e-mail:
- servidor caído;
- vulnerabilidad crítica (what, which server, what we will do, a link to approve the patch);
- ventana de parches programada (24 h before);
- resultado de la ventana;
- informe mensual listo.

New template rows with versions. List the Meta names to register.

## H. reportes

Monthly section per account and server:
- vulnerabilities found, fixed and pending;
- patches applied;
- availability;
- alerts.

## I. Technical side: outside the ERP (Phase 8 rule)

- The scanner, alert manager and patching tools run outside the ERP, in their own VM or container: Wazuh for vulnerabilities and alerts, Action1 for patches.
- **integraciones** is the only ERP module that talks to them. Same pattern as NetOps: HMAC webhook in, idempotent, re-published as `integraciones.*`, tickets into the single queue.
- Severity:
  - in the CISA KEV list, or CVSS 9–10 → critical;
  - internet-facing → one level up.
- No action that changes a server without a recorded approval (Pablo's, or the customer's per plan).
- `*_MODE=simulated` everywhere until the owner creates the accounts. List the accounts and keys he must create.

## Done when

- `pnpm test` is green and the e2e suites touched are green.
- `pnpm demo:servidores` walks the whole path: lead → scan → proposal → contract → servers registered → alert → ticket → notice → report.
- There is a README per touched module, and `CLAUDE.md` has a Phase 14 section.
- Then stop for the owner's «aprobado».
