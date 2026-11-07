# apps/web — vijornetworks.com

Public site (Next.js 15 App Router, React 19, Tailwind 4, `@vijor/ui`). It knows only two services (ADR-0006): **catalogo** (plans, promotions, promise flags, equipment) and **ventas** (forms, free-visit booking), both called server-side; the browser never talks to a service.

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

## Quotes and signature (`/cotizacion/<id>?token=`, `/firma/<id>?token=`)
- **Plan quote**: the customer accepts with the legal data and, optionally, an e-mail for security and personal-data notices (`securityContactEmail`) → ventas generates the contract.
- **Signature** (A1): the code goes to the verified WhatsApp only (the e-mail button appears only when ventas allows it for that contract); the page shows the SHA-256 of the document presented for signature; the signer gives the name, the identity document (type + number), the role and checks the three declarations served by ventas (`declarations`, never written in the site).
- **Extra visit** (A1): a visit beyond the plan's included visits is quoted automatically by ventas (`kind "visita_extra"`). The same page shows the price (one-time charge, ITBMS included), the deadline and the answer: "Aceptar la visita adicional" (consent box) or "No la necesito" (`components/extra-visit-answer.tsx` → `POST /api/cotizaciones/<id>?accion=aceptar_visita|rechazar_visita` → ventas `accept-extra-visit` / `reject-extra-visit`). The answered, cancelled (`anulada`) and expired (`vencida`) states have their own text; a 409 shows ventas' Spanish message.
- Every route handler forwards the visitor's IP (first `x-forwarded-for` hop) and the browser's `user-agent` to ventas (`lib/ventas.ts` `clientCtx`), the evidence of the acceptance and the signature.

## Run
```
cp .env.example .env                 # CATALOGO_URL, VENTAS_URL, NEXT_PUBLIC_*
pnpm --filter @vijor/web dev         # http://localhost:3100
pnpm --filter @vijor/web test        # unit (format helpers, security list)
pnpm --filter @vijor/web build && pnpm --filter @vijor/web start
pnpm --filter @vijor/web test:e2e    # Playwright, needs the site + catalogo + ventas + mesa running (see docs/runbooks/dev.md)
```

## Pending from the owner (brief §9)
Logo (replaces the text wordmark in `components/logo.tsx`), founder photo + quote (`src/content/founder.json`, `public/fundador.jpg`), guides as markdown (`content/guides/README.md`), lawyer-reviewed legal texts (`messages/es-PA.json → legal`), real Turnstile keys (staging).
