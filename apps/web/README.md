# apps/web — vijornetworks.com

Public site (Next.js 15 App Router, React 19, Tailwind 4, `@vijor/ui`). It knows three services (ADR-0006): **catalogo** (plans, promotions, promise flags, equipment), **ventas** (forms, free-visit booking, quotes, signature) and, since Phase 4, **facturacion** (the customer's tokenized invoice and payment-method pages), all called server-side; the browser never talks to a service.

## Pages (brief §6)
`/` · `/internet` (+ `/internet/<slug>` guides) · `/wifi/<slug>` · `/soporte-ti` · `/otros-servicios` (+ `/microsoft-365`, `/equipos`, `/camaras`, `/impresion`) · `/catalogo` (+ `/catalogo/<slug>`, no prices) · `/nosotros` · `/contacto` · `/agenda` (+ `/agenda/<id>?token=` status) · `/terminos` · `/privacidad` · `/cookies` · `sitemap.xml` · `robots.txt` · Open Graph image.

## The golden rule in code
`components/promise.tsx` (`IfFlag`, `flagOn`) reads `catalogo /flags`; every promise block (visits, SLA lines, combo, guarantee, WhatsApp support…) renders only when its flag is implemented, and a catalogo error hides them all (fail-closed). `soporte-ti/page.tsx` shows how the conditions list and the FAQ are assembled flag by flag (A1 adds `visitas_incluidas` → the preventive-visit note, `precio_congelado_12m` and `salida_por_sla`, both OFF until their controls exist).

**Prices come only from catalogo** — no price is written in the copy or a component: plans from `/plans` (`plan-cards.tsx`), the installation price from `/promotions` (`fallbackPrice`), and the add-ons from `/addons` (`getAddons`, `addonPrice`): "Usuario adicional" (`usuario_adicional`, behind `precios_planes`) and "Visita adicional en sitio" (`visita_adicional`, behind `precios_planes` + `visita_adicional_cotizada`). Prices are shown "más ITBMS" with the rate of the plan (`ratePercent`). The copy keeps `{price}` / `{rate}` placeholders.

## Seguridad y continuidad (home, A1)
Right after the hero: the Mastercard figure with its source next to it (always shown together, `security-stat` / `security-source`, a sourced fact and not a promise), then the list "Lo que hacemos por tu seguridad y tu continuidad" with one bullet per implemented flag, in a fixed order (`lib/security.ts` `securityItems`: `respuesta_remota_2h`, `aviso_incidentes_seguridad`, `respaldo_probado_mensual`, `monitoreo_antivirus`, `mfa_cuentas`); the title shows only when at least one bullet is ON. The hero promises no result ("te ayudamos a proteger…").

## Conecta (`/internet`)
Conecta is the management of the network of the office over the internet service the customer contracts with its own provider: no speeds, no technologies offered as if Vijor sold the link, no failover, no carrier credit in the copy. The price is a fixed price per site ("por sede, más ITBMS. No incluye el servicio de internet.").

## Copy
All visitor-facing text lives in `messages/es-PA.json` (`lib/t.ts`). Spanish of Panamá, "tú", no technical acronyms.

## Forms and booking
`components/lead-form.tsx` (four kinds) and `components/booking.tsx` post to the site's own route handlers (`src/app/api/*`), which call ventas. Honeypot field `website`, Cloudflare Turnstile (`NEXT_PUBLIC_TURNSTILE_SITE_KEY`; dev uses the always-pass test key), consent checkbox, UTM/referrer attribution. The booking shows mesa's real slots (via ventas' read model) and `/agenda/<id>` follows the saga until `confirmada`/`rechazada`.

## Attribution (Phase 6, CONTRACT D28)
First-party only: no cookie, no third-party script, no visible change. `components/attribution-capture.tsx` (a server component rendered once in the root layout) emits one small inline `<script>` (`captureScript()` of `lib/attribution.ts`, the self-contained `attributionCore` serialized with `toString`) that reads the URL and referrer at load and stores the touch when the browser is idle (`requestIdleCallback`, else `setTimeout`). It is not a client component on purpose: a client component in the root layout adds a layout chunk to every page and cost Lighthouse mobile points on `/`. It runs once per document load; client-side navigations carry no utm and no external referrer, so they are never a touch. The rules: a touch exists when the URL has `utm_*` or a click id (`gclid`, `fbclid`, `msclkid`, stored as the kind only, never the value) or the referrer is another site (stored as origin + path, no query). The browser keeps `{ v: 1, first, last }` under `vijor_atr_v1` for 90 days: `first` is set once (again after 90 days), `last` is replaced by every later non-direct touch. `lead-form.tsx` and `booking.tsx` send `attribution = { ...last, at, clickIdKind, firstTouch: first }`; without stored state (private mode, blocked storage) they send the current URL's fields, and storage errors never block a submit. `NEXT_PUBLIC_ATTRIBUTION_STORAGE=session` switches to `sessionStorage` (lawyer fallback L3); the value is inlined at build time and `turbo.json` declares no `env` for it, so switching it needs `corepack pnpm turbo run build --filter=@vijor/web --force`. ventas passes the fields through to `ventas.lead.creado.attribution`; mercadeo classifies them.

## Quotes and signature (`/cotizacion/<id>?token=`, `/firma/<id>?token=`)
- **Plan quote**: the customer accepts with the legal data and, optionally, an e-mail for security and personal-data notices (`securityContactEmail`) → ventas generates the contract.
- **Signature** (A1): the code goes to the verified WhatsApp only (the e-mail button appears only when ventas allows it for that contract); the page shows the SHA-256 of the document presented for signature; the signer gives the name, the identity document (type + number), the role and checks the three declarations served by ventas (`declarations`, never written in the site).
- **Extra visit** (A1): a visit beyond the plan's included visits is quoted automatically by ventas (`kind "visita_extra"`). The same page shows the price (one-time charge, ITBMS included), the deadline and the answer: "Aceptar la visita adicional" (consent box) or "No la necesito" (`components/extra-visit-answer.tsx` → `POST /api/cotizaciones/<id>?accion=aceptar_visita|rechazar_visita` → ventas `accept-extra-visit` / `reject-extra-visit`). The answered, cancelled (`anulada`) and expired (`vencida`) states have their own text; a 409 shows ventas' Spanish message.
- Every route handler forwards the visitor's IP (first `x-forwarded-for` hop) and the browser's `user-agent` to ventas (`lib/ventas.ts` `clientCtx`), the evidence of the acceptance and the signature.

## Invoices and automatic payment (Phase 4, `/factura/<id>?token=`, `/cobro-automatico/<id>?token=`)
Both pages are tokenized links that facturacion sends by WhatsApp and e-mail (through notificaciones): `robots: noindex`, not in the sitemap and not linked from the site; the id (UUID) and the 48-hex token are validated before anything is called. `lib/facturacion.ts` is the server-side bridge (`FACTURACION_URL`, every answer Zod-validated; a drifted or unreachable service shows the "not found" text).
- **Invoice** (`/factura/<id>`): number, issue date, "Vence el" from the Panamá `dueDate` facturacion sends (never computed from `dueAt`), status ("Pendiente de pago", "Pagada", "Acreditada", "Vencida"), lines, totals with the invoice's ITBMS rate, the CUFE with the DGI query link, the PDF (`/api/facturas/<id>?token=&accion=pdf`) and the credit notes (`&accion=pdf_nc&nc=<id>`). With a balance: "Pagar ahora" with **Yappy** or **card** (only the gateways facturacion lists in `/status.gateways`) → `POST /api/facturas/<id>?accion=pagar` → the provider's page (real) or the test buttons (simulated). Back from a payment (`?estado=volver|pagado`) the page shows the thanks once facturacion says `pagada`, or waits and re-reads every 5 s.
- **Payment method** (`/cobro-automatico/<id>`): only the automatic methods, **card and ACH** (`/status.pullGateways`); Yappy is never an automatic method (it stays "Pagar con Yappy" on each invoice, CONTRACT §17 B4). The authorization text comes from facturacion (versioned, the consent evidence) with the "Texto pendiente de revisión de abogado." note; the box is required; `POST /api/cobro-automatico/<id>?accion=iniciar {gateway, consent: true}` forwards the IP and user agent (`clientCtx`). The card or account data are typed only on the provider's page.
- **Simulated gateway** (dev/test): the banner "Pasarela de prueba: no se cobra dinero real." and the test controls ("Aprobar/Rechazar pago de prueba", "Registrar medio de prueba" with a behaviour: approve always, reject the first charge of each invoice, reject always). `?accion=simular` checks the page token first and then calls facturacion's `POST /dev/pagos/sessions/:id/complete`; when facturacion refuses it (403: not dev/test, or the real gateway) the site answers 404.
- Copy in `messages/es-PA.json → billing`. The flag-gated lines `promises.cobro_automatico` and `support.conditions.billing` say "tarjeta o ACH … También puedes pagar con Yappy." and show only while `cobro_automatico` is ON. No price is written on these pages: every amount comes from the invoice.

## Run
```
cp .env.example .env                 # CATALOGO_URL, VENTAS_URL, FACTURACION_URL, NEXT_PUBLIC_*
pnpm --filter @vijor/web dev         # http://localhost:3100
pnpm --filter @vijor/web test        # unit (format helpers, security list, attribution)
pnpm --filter @vijor/web build && pnpm --filter @vijor/web start
pnpm --filter @vijor/web test:e2e    # Playwright, needs the site + catalogo + ventas + mesa (+ facturacion, simulated, for pagos.spec.ts) running (see docs/runbooks/dev.md)
```

## Pending from the owner (brief §9)
Logo (replaces the text wordmark in `components/logo.tsx`), founder photo + quote (`src/content/founder.json`, `public/fundador.jpg`), guides as markdown (`content/guides/README.md`), lawyer-reviewed legal texts (`messages/es-PA.json → legal`), real Turnstile keys (staging).
