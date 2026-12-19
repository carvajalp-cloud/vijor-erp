# Runbook — deploy (first install of a host, regular releases)

Contract: Phase 7 CONTRACT §2 F1, §7, D1–D10. Scripts: `infra/compose/vijor.sh`, `infra/deploy/deploy.sh`,
`infra/deploy/order.txt`. Nothing in this runbook was executed in Phase 7: the hosting decision (go-live O1) is open
and **no deploy happens without the owner's explicit confirmation**.

Conventions used below:

- `<repo>` = the checkout on the host (suggested `/opt/vijor-erp`); every command runs from there.
- `<env>` = `staging` or `prod`; `<envfile>` = `infra/compose/.env.staging` or `infra/compose/.env.production`.
- `<apex>` = `staging.vijornetworks.com` (staging) or `vijornetworks.com` (prod).
- `<tag>` = the release tag of the images (Phase 7 built `p7`); web is tagged per environment: `<tag>-staging`, `<tag>-prod`.
- Values in `<…>` are placeholders. Never paste a real secret into a chat, a ticket, OneDrive or this repository.

> Este documento está partido por secciones en `deploy/` (19-12-2026, sin cambios de contenido). Lee solo la sección que necesitas.

- [When to use](deploy/01-when-to-use.md) (0 KB)
- [Who](deploy/02-who.md) (0 KB)
- [Prerequisites](deploy/03-prerequisites.md) (1 KB)
- [Steps](deploy/04-steps.md) (0 KB)
- [1. Prepare the host (once per host)](deploy/05-1-prepare-the-host-once-per-host.md) (2 KB)
- [2. Get the code of the release](deploy/06-2-get-the-code-of-the-release.md) (0 KB)
- [3. The environment file (never committed, mode 600)](deploy/07-3-the-environment-file-never-committed-mode-600.md) (4 KB)
- [4. The secret files (compose secrets)](deploy/08-4-the-secret-files-compose-secrets.md) (1 KB)
- [5. Images on the host](deploy/09-5-images-on-the-host.md) (2 KB)
- [6. Validate the configuration (nothing starts)](deploy/10-6-validate-the-configuration-nothing-starts.md) (0 KB)
- [7. First deploy](deploy/11-7-first-deploy.md) (2 KB)
- [8. Keycloak after the first start](deploy/12-8-keycloak-after-the-first-start.md) (1 KB)
- [9. Catalogue seed (staging and prod, once)](deploy/13-9-catalogue-seed-staging-and-prod-once.md) (1 KB)
- [10. Web warm-up pass (after every web deploy)](deploy/14-10-web-warm-up-pass-after-every-web-deploy.md) (0 KB)
- [11. Smoke test (every deploy)](deploy/15-11-smoke-test-every-deploy.md) (2 KB)
- [12. Regular releases](deploy/16-12-regular-releases.md) (1 KB)
- [12b. Phase 8 release note — retire the monitoring service, deploy integraciones (authoritative release order)](deploy/17-12b-phase-8-release-note-retire-the-monitoring-ser.md) (5 KB)
- [12c. A3 release note — other products and services (ADR-0017)](deploy/18-12c-a3-release-note-other-products-and-services-ad.md) (1 KB)
- [13. Daily operation notes](deploy/19-13-daily-operation-notes.md) (0 KB)
- [Verification](deploy/20-verification.md) (0 KB)
- [Rollback/abort](deploy/21-rollback-abort.md) (0 KB)
