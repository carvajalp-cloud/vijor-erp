# apps/web — vijornetworks.com

Public site (Next.js 15 App Router, React 19, Tailwind 4, `@vijor/ui`). It knows only two services (ADR-0006): **catalogo** (plans, promotions, promise flags, equipment) and **ventas** (forms, free-visit booking), both called server-side; the browser never talks to a service.

## Pages (brief §6)
`/` · `/internet` (+ `/internet/<slug>` guides) · `/wifi/<slug>` · `/soporte-ti` · `/otros-servicios` (+ `/microsoft-365`, `/equipos`, `/camaras`, `/impresion`) · `/catalogo` (+ `/catalogo/<slug>`, no prices) · `/nosotros` · `/contacto` · `/agenda` (+ `/agenda/<id>?token=` status) · `/terminos` · `/privacidad` · `/cookies` · `sitemap.xml` · `robots.txt` · Open Graph image.

## The golden rule in code
`components/promise.tsx` (`IfFlag`, `flagOn`) reads `catalogo /flags`; every promise block (visits, SLA lines, combo, guarantee, WhatsApp support…) renders only when its flag is implemented. `soporte-ti/page.tsx` shows how the conditions list and the FAQ are assembled flag by flag. Prices come only from `catalogo /plans` (`plan-cards.tsx`).

## Copy
All visitor-facing text lives in `messages/es-PA.json` (`lib/t.ts`). Spanish of Panamá, "tú", no technical acronyms.

## Forms and booking
`components/lead-form.tsx` (four kinds) and `components/booking.tsx` post to the site's own route handlers (`src/app/api/*`), which call ventas. Honeypot field `website`, Cloudflare Turnstile (`NEXT_PUBLIC_TURNSTILE_SITE_KEY`; dev uses the always-pass test key), consent checkbox, UTM/referrer attribution. The booking shows mesa's real slots (via ventas' read model) and `/agenda/<id>` follows the saga until `confirmada`/`rechazada`.

## Run
```
cp .env.example .env                 # CATALOGO_URL, VENTAS_URL, NEXT_PUBLIC_*
pnpm --filter @vijor/web dev         # http://localhost:3100
pnpm --filter @vijor/web test        # unit (format helpers)
pnpm --filter @vijor/web build && pnpm --filter @vijor/web start
pnpm --filter @vijor/web test:e2e    # Playwright, needs the site + catalogo + ventas + mesa running (see docs/runbooks/dev.md)
```

## Pending from the owner (brief §9)
Logo (replaces the text wordmark in `components/logo.tsx`), founder photo + quote (`src/content/founder.json`, `public/fundador.jpg`), guides as markdown (`content/guides/README.md`), lawyer-reviewed legal texts (`messages/es-PA.json → legal`), real Turnstile keys (staging).
