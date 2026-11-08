# Runbook — cutover of vijornetworks.com to the new site

Contract: Phase 7 CONTRACT §2 F7, §18.7, D1, D14; critique B6, M4, M5, m11. Written for the owner to approve and
execute; **nothing here was executed in Phase 7**. Until this cutover the current engine (the host Caddy on the
current server, serving the holding page) keeps serving `vijornetworks.com`; `lajavrac.com` already redirects to
`vijornetworks.com` (301) and is **never touched** — neither by this runbook nor by anything else.

This runbook is self-contained: every command is here. `<new-ip>` = the public IPv4 of the new production host (T1);
`<old-ip>` = the public IPv4 of the current server; `<repo>` = `/opt/vijor-erp` on the production host. The checks
(`ops parity`, `ops redirects-check`, `ops caddy-diff`) run from any machine with Node 22 and a checkout where
`tools/ops` is built (the build host): `OPS="node tools/ops/dist/cli.js"`.

## When to use

Once, when the go/no-go checklist (§5 below) is all "yes" and the owner has signed it — to move the apex
`vijornetworks.com` from the holding page to the new site. Also its rollback (§7) during the first 7 days.

## Who

- Decides and signs go/no-go, and is the decision owner for a rollback: Vijor's owner.
- Edits DNS: the person who controls the DNS zone (go-live O2).
- Executes the host steps and the checks: the owner or the person he names, available for **2 hours after the switch**.

## Prerequisites

- Production stack deployed and healthy for 24 h (`deploy.md`), backups and a drill OK on production
  (`backup-restore.md`), alerts reaching the owner.
- Topology decided (go-live O1): **T1** = new host, the apex A record moves; **T2** = same host resized, the host
  Caddyfile changes.
- The legacy URL list from Google Search Console merged into `infra/caddy/legacy-redirects.csv` and the edge image
  rebuilt with it (§4).
- Lawyer/accountant items of go-live C/D resolved or explicitly accepted; privacy and cookies pages final.

## Steps

### 1. What changes and what never changes

| Name | Today | After the cutover |
|---|---|---|
| `vijornetworks.com` (apex) | current server → holding page (`/var/www/vijornetworks-holding`) | **new edge** → new site (web) |
| `erp.`, `portal.`, `tecnico.`, `id.`, `api.`, `grafana.`, `status.vijornetworks.com` | do not exist | new records → new edge (created days before; no impact on the old site) |
| `www.vijornetworks.com` | current server → 301 to `https://vijornetworks.com/` | **unchanged** (still the current server; its 301 now lands on the new site) |
| `lajavrac.com`, `www.lajavrac.com` | current server → 301 to `https://vijornetworks.com/` | **unchanged — never touched** |
| `vilmia.com`, `www.vilmia.com`, `app.vilmia.com`, `api.vilmia.com` | current server → 301 to `https://vijornetworks.com/` | **unchanged** |
| MX, TXT (SPF, DKIM, DMARC, verifications) | e-mail provider | **unchanged** (e-mail unaffected) |

In T2 the host Caddyfile changes **only** in the `vijornetworks.com { … }` block (plus new blocks for the new
subdomains); the block `www.vijornetworks.com, vilmia.com, www.vilmia.com, app.vilmia.com, api.vilmia.com,
lajavrac.com, www.lajavrac.com { redir https://vijornetworks.com/ permanent }` and the `http://` block stay
byte-for-byte identical. This is proven with `ops caddy-diff` before every reload.

How the edge files behave (read before T0):

- **T2 cutover file** (`infra/caddy/host/Caddyfile.cutover`): the apex block becomes `reverse_proxy 127.0.0.1:8088`,
  and the **7 new subdomains** (`erp`, `portal`, `tecnico`, `id`, `api`, `grafana`, `status`) are in **one combined
  block** that also proxies to `127.0.0.1:8088` (the `vijor/edge` container in `CADDY_MODE=behind_host`).
- **`www` stays on the old host**: the `www.{$APEX}` block of `infra/caddy/prod/Caddyfile` is **commented out**;
  uncomment it only if the owner later decides to move `www` (staging, or T1 later), with its DNS record.
- **Admin allow-list** (`ADMIN_ALLOW_CIDRS`, O10) matches **`client_ip`, not `remote_ip`**. In T2 this is the
  `X-Forwarded-For` value written by the host Caddy (the TCP peer is always the Docker bridge). **Empty = nobody**
  can reach Grafana, the Uptime Kuma admin UI or the Keycloak console — fill it before T0 if you need them.
- The edge runs with **`admin off`**: there is no hot reload. Any edge config change (allow-list, redirect map,
  DNS-01) is a **new edge image tag + restart** (`deploy.md` §12 "Edge config change").
- **DNS-01** (T1 option below): build the edge image with `--build-arg CADDY_DNS_MODULE=…`, **then** add
  `acme_dns <provider> {$CADDY_DNS_API_TOKEN}` to `infra/caddy/prod/snippets/mode-tls.caddy` (both are needed; the
  directive fails on an image without the module).

### 2. DNS/TTL plan and certificates

**Zone inventory (T−7 days).** Export the zone from the DNS provider and fill this table; keep the export with the
cutover records.

| Record | Type | Current value (fill in) | Current TTL | Planned change |
|---|---|---|---|---|
| `vijornetworks.com` | A | `<old-ip>` | | T−48 h TTL 300 → T0 `<new-ip>` (T1) / unchanged (T2) → T+7 d TTL 3600 |
| `vijornetworks.com` | AAAA | (none expected) | | **none** unless Docker IPv6 is enabled on the new host (O15) |
| `www.vijornetworks.com` | A / CNAME | `<old-ip>` | | unchanged |
| `erp`, `portal`, `tecnico`, `id`, `api`, `grafana`, `status` | A | — | — | create at T−3 d or earlier: `<new-ip>` (T1) / `<old-ip>` (T2), TTL 300 |
| `vijornetworks.com` | CAA | (fill; none = any CA) | | must allow `letsencrypt.org` (`0 issue "letsencrypt.org"`) if a CAA exists |
| `vijornetworks.com` | MX / TXT | (fill) | | unchanged |
| `lajavrac.com`, `vilmia.com` (other zones) | — | (fill) | | unchanged |

Checks on the inventory:

- **HSTS `includeSubDomains` (critique m11):** the new edge sends `Strict-Transport-Security: max-age=31536000;
  includeSubDomains` on the apex. After the first visit browsers refuse plain HTTP for **every** `*.vijornetworks.com`
  for a year. Confirm in the inventory that no subdomain is HTTP-only (old panels, devices, `autodiscover`, mail
  webmail, printers…). If one exists, give it HTTPS first or stop and decide before T0.
- **AAAA (critique M4):** without Docker IPv6 on the new host, docker-proxy rewrites IPv6 sources and every IPv6
  visitor shares one rate-limit key. Default: **publish no AAAA** for the apex and the subdomains (O15). Remove any
  existing apex AAAA at T−48 h together with the TTL change.
- **CAA:** `dig +short CAA vijornetworks.com` — empty or containing `letsencrypt.org`.

Timeline:

| When | Action |
|---|---|
| T−7 d | zone inventory; legacy URL list merged (§4); staging parity green |
| T−3 d (or earlier) | create the new subdomain records (TTL 300). **Their certificates are issued by HTTP-01 as soon as the records reach the edge** (first HTTPS request): open `https://erp.vijornetworks.com/login` etc. once and check the padlock |
| T−48 h | lower the apex A (and AAAA, if any) TTL to **300 s** |
| T0 | switch (§6) |
| T+7 d | raise the TTLs back to 3600 s; rollback window closes |

**Apex certificate (critique B6, decision O14).**

- **T1 default (HTTP-01 at T0):** Let's Encrypt cannot issue the apex certificate to the new host while the apex
  still points to the old server, so the new host gets it **at T0** (Caddy retries the order in the background; the
  first successful one follows the DNS change). Until then the new edge cannot complete TLS for the apex at all, so
  the pre-switch production parity goes through a tunnel to the web container (§3). Expected
  window < 2 minutes; it is **measured and recorded** (§6). Before T0, port 80 must be open on the new host, CAA OK,
  and ACME already proven on `staging.vijornetworks.com` (the staging edge obtained its certificates).
- **T1 option DNS-01 (before T0, no window):** only if the DNS provider has a Caddy module: rebuild the edge with
  `--build-arg CADDY_DNS_MODULE=github.com/caddy-dns/<provider>@<pinned version>`, add `acme_dns <provider>
  {$CADDY_DNS_API_TOKEN}` to `infra/caddy/prod/snippets/mode-tls.caddy`, set `CADDY_DNS_API_TOKEN` (S24, zone-scoped
  token) in `.env.production`, deploy the edge; the apex certificate is then issued days before T0.
- **T2:** the host Caddy already holds the apex certificate; no window. New subdomains: see §6 T2 stage A.

### 3. Content parity check

Always **after a warm-up pass** (the web image bakes build-time fallbacks; ISR replaces them on the first requests —
critique M5):

```bash
# warm <base> [<host:port:ip>] — requests every sitemap URL twice (the sitemap lists https://<apex>/… URLs; with a
# --resolve the base's scheme/port replace them so the requests reach the right edge)
warm() { for i in 1 2; do curl -fsSk ${2:+--resolve "$2"} "$1/sitemap.xml" | grep -oE '<loc>[^<]+' | sed 's/<loc>//' |
  sed -E "s#^https://[^/]+#$1#" | while read -r u; do curl -sk ${2:+--resolve "$2"} -o /dev/null -w "%{http_code} $u\n" "$u"; done; sleep 10; done; }
```

1. Staging: `warm https://staging.vijornetworks.com` then
   `$OPS parity --base https://staging.vijornetworks.com --sitemap` — every sitemap URL 200, a title, no forbidden text
   (`TEST `, `VilmIA`, `Vilmia`, `La Javrac`, `Lajavrac`, `localhost`, `vijor.test`, `127.0.0.1`, `DOCUMENTO DE PRUEBA`,
   `Entorno de pruebas`), canonical host correct. Exit 0.
2. Production before the switch:
   - T1 **with DNS-01** (apex certificate already issued): `warm https://vijornetworks.com vijornetworks.com:443:<new-ip>`
     then `$OPS parity --base https://vijornetworks.com --sitemap --resolve vijornetworks.com:443:<new-ip>`.
   - T1 **without DNS-01** (default): before T0 the new edge has **no certificate** for the apex, and Caddy then
     refuses the TLS handshake for that name — `--insecure` does not help. Check the content on the web container
     directly through an SSH tunnel (the edge headers and redirects are the same image already proven on staging):
     ```bash
     WEBIP=$(ssh deploy@<new-ip> 'cd /opt/vijor-erp && docker inspect -f "{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}" $(bash infra/compose/vijor.sh prod ps -q web)' | awk '{print $1}')
     ssh -N -L 13100:$WEBIP:3100 deploy@<new-ip> &
     warm http://vijornetworks.com:13100 vijornetworks.com:13100:127.0.0.1
     $OPS parity --base http://vijornetworks.com:13100 --sitemap --resolve vijornetworks.com:13100:127.0.0.1
     kill %1
     ```
     The apex through the edge is checked right after the switch (§6 step 4).
   - T2: the edge listens only on the host's loopback (`127.0.0.1:8088`, plain HTTP behind the host Caddy). From the
     machine with the checkout open a tunnel and resolve the apex to it:
     ```bash
     ssh -N -L 18088:127.0.0.1:8088 deploy@<old-ip> &        # T2 host = the current server
     warm http://vijornetworks.com:18088 vijornetworks.com:18088:127.0.0.1
     $OPS parity --base http://vijornetworks.com:18088 --sitemap --resolve vijornetworks.com:18088:127.0.0.1
     kill %1
     ```
3. Manual items (owner): flags in production switched per go-live G (only those whose prerequisites are real); legal
   pages `/privacidad`, `/terminos`, `/cookies` final; prices on `/soporte-ti` and `/internet` come from the catalogue
   (+ ITBMS note); the WhatsApp button opens the right number; a site form submits with the real Turnstile widget and
   **the lead appears in the ERP**; Lighthouse **mobile ≥ 90** on `/`, `/internet`, `/soporte-ti` (PageSpeed Insights
   after T0, or `pnpm lighthouse` against staging before).

### 4. Redirect map

The old site's URLs that may be indexed or bookmarked go to their new equivalent with a 301. Initial list
(`infra/caddy/legacy-redirects.csv`):

| From | To | Source |
|---|---|---|
| `/legal/privacidad` | `/privacidad` | storefront 2026 |
| `/legal/terminos` | `/terminos` | storefront 2026 |
| `/legal/cookies` | `/cookies` | storefront 2026 |
| `/agentes`, `/agentes/*` | `/` | VilmIA marketing page |
| `/plataforma` | `/` | storefront 2026 |
| `/servicios`, `/soporte`, `/planes`, `/precios` | `/soporte-ti` | common paths |
| `/index.html` | `/` | holding page |

Complete it (go-live O13) from Google Search Console of the current property: **Pages → Indexed** (export) and
**Performance → Pages**, last 16 months (export). For each old path that the new site does not serve, add a line
`from,to,301,search console,<note>` to the CSV. Rules: `to` must be a page of the new site (it must answer 200), no
chains (a `to` is never another `from`), `*` only as the last segment, exact paths also match with a trailing slash,
and never redirect a path the new site serves (`/nosotros`, `/contacto`, `/privacidad`, `/terminos`, `/cookies`,
`/catalogo/*`, `/internet/*`, `/wifi/*`, `/soporte-ti`, …). Then:

```bash
$OPS render-redirects            # regenerates infra/caddy/prod/snippets/legacy-redirects.caddy (findings → fix the CSV)
$OPS render-redirects --check    # 0 = snippet equals the CSV
# rebuild and deploy the edge image (deploy.md §12 "Edge config change"), staging first, then:
$OPS redirects-check --base https://staging.vijornetworks.com
$OPS redirects-check --base https://vijornetworks.com --resolve vijornetworks.com:443:<new-ip>   # T1 before T0, only with DNS-01
# T1 without DNS-01: the staging run above is the pre-switch proof (same edge image and CSV); production is checked at §6 step 4.
```

`redirects-check` asserts each `from` returns its code with `Location` = `to`, each `to` returns 200, no loops, and an
unknown path returns the new site's 404 page.

### 5. Go/no-go checklist (all "yes"; signed and dated by the owner)

| # | Item | Yes/No | Evidence |
|---|---|---|---|
| 1 | Production stack healthy for 24 h (no critical alert) | | Grafana `vijor-overview` |
| 2 | Production backup + restore drill OK | | drill report `.md` |
| 3 | Alerts reach the owner by e-mail (and WhatsApp when the Meta templates exist) | | test alert (observability.md) |
| 4 | Uptime Kuma public monitors green (new subdomains) | | Kuma |
| 5 | Parity (staging and production pre-switch) and redirects green | | command output |
| 6 | Certificates obtainable: T1 port 80 reachable on `<new-ip>`, CAA OK, subdomain certificates already issued; T2 n/a | | `curl -sI http://<new-ip>/` |
| 7 | Staff sign in to the ERP with OTP (admins) | | |
| 8 | A test customer signs in to the portal (with MFA if `PORTAL_MFA_ENFORCED=true`) | | |
| 9 | Rollback rehearsed on staging (§7 steps with the staging names) | | date |
| 10 | Owner available for 2 h after the switch; no change freeze or business event conflicts (not invoicing day 1, not day 15/18) | | |
| 11 | Lawyer/accountant items of go-live C/D resolved or explicitly accepted | | |
| 12 | Zone inventory done; no HTTP-only subdomain; apex TTL 300 s for ≥ 48 h; no AAAA unless Docker IPv6 | | zone export |

Signed: ______________________ Date/time (Panamá): ______________

### 6. Execution

**T1 (new host):**

1. Note the time (Panamá) — **T0**. In the DNS provider set `vijornetworks.com` A = `<new-ip>` (TTL 300). Do not
   touch any other record.
2. Watch propagation and the edge:
   ```bash
   watch -n 15 'dig +short vijornetworks.com @1.1.1.1; dig +short vijornetworks.com @8.8.8.8'
   ssh deploy@<new-ip> 'cd /opt/vijor-erp && bash infra/compose/vijor.sh prod logs -f --since 5m edge' | grep -E '"vijornetworks.com"|obtain|certificate'
   ```
   Restart the edge **once**, and only after **both** the authoritative name servers
   (`dig +short vijornetworks.com @<authoritative-ns>`) **and** a public resolver (`dig +short vijornetworks.com @1.1.1.1`)
   return `<new-ip>`: before T0 its attempts failed and Caddy backs off between retries (after the first failure it
   logs `will retry ... retrying_in 60`, growing afterwards), while a restart issues a new order within about 1 s
   (measured 0.5 s): `ssh deploy@<new-ip> 'cd /opt/vijor-erp && bash infra/compose/vijor.sh prod restart edge'`
   (a few seconds of unavailability of the new hostnames only). **Do not restart repeatedly during propagation**:
   each restart against a half-propagated name burns Let's Encrypt's limit of **5 failed authorizations per hostname
   per hour**. Details: `infra/caddy/README.md`, section "Certificates in T1".
3. **Measure the certificate issuance window**: write down (a) the time of the first request for `vijornetworks.com`
   seen in the edge log, (b) the time of the log line saying the certificate was obtained. Expected < 2 minutes after
   (a). If not obtained 15 minutes after (a) → rollback trigger (§7).
4. Verify: `curl -sI https://vijornetworks.com/` (200, valid certificate, HSTS once), then
   `$OPS parity --base https://vijornetworks.com --sitemap` and `$OPS redirects-check --base https://vijornetworks.com`;
   submit a site form (lead in the ERP); `https://www.vijornetworks.com/` and `https://lajavrac.com/` still answer 301
   to `https://vijornetworks.com/` (from the old server, untouched) and land on the new site; Kuma green.
5. Wait **2 hours** with alerts quiet, the edge log free of 5xx bursts, forms working. Then announce (owner).

**T2 (same host, behind the host Caddy):**

Stage A (T−3 d, new subdomains only; apex unchanged — optional but recommended, so their certificates exist before T0):

```bash
sudo cp -p /etc/caddy/Caddyfile /etc/caddy/Caddyfile.pre-stage-a-$(date +%Y%m%d)
diff -u /etc/caddy/Caddyfile <repo>/infra/caddy/host/Caddyfile.current && echo "LIVE = REPO COPY"   # must be identical; else STOP and regenerate the cutover file
{ cat <repo>/infra/caddy/host/Caddyfile.current; sed -n '/^# New Vijor hostnames/,$p' <repo>/infra/caddy/host/Caddyfile.cutover; } > /tmp/Caddyfile.stage-a
$OPS caddy-diff <repo>/infra/caddy/host/Caddyfile.current /tmp/Caddyfile.stage-a          # 0 findings
sudo caddy validate --adapter caddyfile --config /tmp/Caddyfile.stage-a
sudo cp /tmp/Caddyfile.stage-a /etc/caddy/Caddyfile && sudo systemctl reload caddy
```

T0:

1. `sudo cp -p /etc/caddy/Caddyfile /etc/caddy/Caddyfile.pre-cutover-$(date +%Y%m%d)`
2. `diff -u /etc/caddy/Caddyfile.pre-cutover-<date> /tmp/Caddyfile.stage-a` (or `Caddyfile.current` if stage A was
   skipped) — the live file must be the expected one; otherwise STOP.
3. `$OPS caddy-diff <repo>/infra/caddy/host/Caddyfile.current <repo>/infra/caddy/host/Caddyfile.cutover` → **0 findings**
   (only the `vijornetworks.com` block differs; the www/vilmia/lajavrac block and `http://` block identical).
4. `sudo caddy validate --adapter caddyfile --config <repo>/infra/caddy/host/Caddyfile.cutover`
5. `sudo cp <repo>/infra/caddy/host/Caddyfile.cutover /etc/caddy/Caddyfile && sudo systemctl reload caddy`
6. Same verification as T1 step 4 and the 2-hour watch (`journalctl -u caddy -f` for the host side).

### 7. Rollback to the current engine (any time in the first 7 days)

Triggers (any one): error rate visible to visitors (5xx bursts in the edge log, Kuma red > 5 min); forms failing;
parity red after the switch; **apex certificate still not issued 15 minutes after DNS propagation reached the edge**
(counted from the first apex request seen in the edge log, not from T0). Decision owner: Vijor's owner.

- **T1:** set `vijornetworks.com` A back to `<old-ip>` (TTL 300). The current server still serves the holding page,
  untouched, with its own certificate (valid; it renews normally once traffic returns). Propagation ≤ 300 s.
- **T2:** `sudo cp -p /etc/caddy/Caddyfile.pre-cutover-<date> /etc/caddy/Caddyfile && sudo caddy validate --adapter caddyfile --config /etc/caddy/Caddyfile && sudo systemctl reload caddy`.
- Leads, quotes and contracts created on the new site during the window stay in the ERP (no data loss); answer them
  normally.
- After a rollback: write down the cause, fix it in staging, repeat §5 before a new attempt.

### 8. After the cutover

- T+7 d: TTLs back to 3600 s; delete `/etc/caddy/Caddyfile.pre-*` only after that (T2).
- Google Search Console: add the property for the new site (Domain property via DNS TXT, or URL prefix), submit
  `https://vijornetworks.com/sitemap.xml`, inspect the home page.
- 30-day watch of 404s in the edge logs (Grafana → Loki: `{service="edge"} |= "\"status\":404"`), adding real old
  paths to `legacy-redirects.csv` (rebuild the edge each time).
- The current server (O12): by default it keeps serving `www.vijornetworks.com`, `lajavrac.com`, `www.lajavrac.com`,
  `vilmia.com` and its subdomains with their 301s, untouched. Its future is a separate owner decision.

## Verification

- `https://vijornetworks.com/` serves the new site with a valid certificate; parity and redirects-check exit 0.
- `curl -sI https://lajavrac.com/ | grep -i location` → `https://vijornetworks.com/` (unchanged behaviour).
- Kuma public monitors green; no critical alert for 2 h; the issuance window and the go/no-go sheet filed.

## Rollback/abort

- Abort before T0: change nothing (the apex record and the host Caddyfile are untouched until §6).
- Rollback after T0: §7. Never edit or reload the redirect block of lajavrac/vilmia/www.

Last reviewed: 2026-11-08 (Phase 7, not yet executed)
