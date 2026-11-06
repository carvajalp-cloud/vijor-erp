# ADR-0005 — Identity: Keycloak as the single sign-on for staff, technicians and customers

Status: proposed · Date: 2026-11-06

## Context
Three authenticated front ends (erp, portal, tecnico), ten APIs, six roles (`admin, ventas, tecnico, coordinador, contador, cliente`), customers created automatically when a contract is signed. The brief fixes Keycloak (OIDC).

## Decision
- **One realm `vijor`**, exported to `infra/keycloak/realm-vijor.json` and imported on first start (dev, staging, prod have the same shape, different secrets).
- **Public OIDC clients with PKCE**: `erp`, `portal`, `tecnico` (Authorization Code + PKCE, no client secret in browsers). The public site `apps/web` has **no** Keycloak dependency.
- **Realm roles** = the six roles; a user has one or more. Customers (`cliente`) carry a user attribute `accountId` mapped into the token, so every API can scope "my tickets / my invoices" without a lookup.
- **APIs validate JWTs locally** (RS256 against the realm JWKS, cached) through the `service-kit` guard; `@Roles('ventas','admin')` on handlers; customer-scoped endpoints additionally assert `token.accountId === resource.accountId`.
- **Customer provisioning**: `clientes` creates the portal user (and resets/invites by email) through the Keycloak Admin API when it handles `ventas.contrato.firmado`; `clientes.cuenta.creada` carries the Keycloak user ids. This is an infrastructure call, allowed by ADR-0003.
- **No service accounts between services** (there are no service-to-service calls). Webhooks are authenticated by provider signature/secret, not by Keycloak.
- MFA (TOTP) required for `admin`; optional for the rest; brute-force protection on; sessions 8 h for staff, 30 days remember-me for `cliente` (portal) — all realm settings in the export.

## Consequences
- One login for everything internal; the customer never sees Keycloak branding except on the login page, themed with the brand (`infra/keycloak/theme`).
- Keycloak is the heaviest infrastructure piece (JVM, ~0.7–1 GB) — accounted for in the capacity section of the proposal.
