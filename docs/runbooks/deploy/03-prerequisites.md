## Prerequisites

1. Go-live checklist (`go-live-checklist.md`) section A decided: O1 topology, host sizes (production 4 vCPU / 16 GB,
   staging 2 vCPU / 8 GB, CONTRACT §7.3), O2 DNS editor, O3 how images reach the host.
2. **Staging deployed and verified before production** — always, for the first install and for every release.
3. **First production deploy — hard prerequisites (B4):** real WhatsApp Cloud API (secrets-inventory S9) and a real
   SMTP relay on port 587 (S10). notificaciones refuses to boot with simulated adapters when `ENV_NAME=prod`, and every
   alert of the monitoring goes through it. Also S17 (Turnstile): ventas refuses to boot without `TURNSTILE_SECRET`
   outside dev/test. Every other credential can follow per adapter (`adapters.md`).
4. DNS records for the new subdomains exist (see `cutover.md` §2) — for staging: `staging`, `erp.staging`,
   `portal.staging`, `tecnico.staging`, `id.staging`, `api.staging` (+ `grafana.staging`, `status.staging` only if
   obs runs there). Production subdomains are created days before the cutover; the apex moves only at the cutover.
5. The images of the release exist on the build host: `pnpm images:build` (builds one image at a time under the build
   lock; never on a host that serves traffic) plus the per-environment web image (Step 5).
6. Free disk ≥ 12 GB on the host's Docker root and ≥ 5 GB on `/` (deploy.sh refuses below 5 GB).

