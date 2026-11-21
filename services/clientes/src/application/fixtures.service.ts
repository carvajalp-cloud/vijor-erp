import { createHash } from "node:crypto";

import { BadRequestException, ConflictException, Inject, Injectable } from "@nestjs/common";
import type { ContratoFirmado, EventOf } from "@vijor/events";
import { DB, type Database, ENV, KeycloakAdminClient, LOGGER, type Logger } from "@vijor/service-kit";
import { and, asc, eq, ne, sql } from "drizzle-orm";
import { v5 as uuidv5, v7 as uuidv7 } from "uuid";

import * as schema from "../infrastructure/db/index.js";
import { type GraphDirectory, SimulatedGraphDirectory, simulatedSkuId } from "../infrastructure/graph/index.js";

import { AccountsService } from "./accounts.service.js";
import { GRAPH_DIRECTORY, M365Service } from "./m365.service.js";

type Db = Database<typeof schema>;

/**
 * Prefixes the reportes dev sweep holds (CONTRACT D29, WORKPACKAGES §0): a fixture account outside them would get its
 * previous-month report generated and sent at once.
 */
export const HELD_FIXTURE_PREFIXES = ["TEST WP ", "TEST DEMO5 ", "TEST E2E"] as const;

/** Namespace of the fixture's simulated Microsoft directory ids (uuidv5 of the company): stable across calls. */
const FIXTURE_TENANT_NAMESPACE = "0b7d1f52-6a3e-4c1b-9e2d-5f8a7c6b4d31";

export interface PortalFixtureInput {
  company: string;
  email: string;
  password: string;
  m365?: boolean | undefined;
}

export interface PortalFixtureResult {
  accountId: string;
  contactId: string;
  keycloakUserId: string;
  email: string;
  contractId: string;
  m365: { tenantId: string; domain: string } | null;
}

export interface ConectaFixtureInput {
  company: string;
  startDaysAgo?: number | undefined;
  sites?: string[] | undefined;
  internetLinks?: { site: string; monthlyPrice: string; speedMbps: number; carrier: string }[] | undefined;
}

export interface ConectaFixtureResult {
  accountId: string;
  contracts: { id: string; kind: string; resoldLinkSites: string[] }[];
}

const conflict = (code: string, message: string, path = ""): ConflictException => new ConflictException({ message, errors: [{ path, code, message }] });

/** First day of the previous Panamá month (UTC−5 all year), 00:00 PA. */
export function previousPanamaMonthStart(now: Date): Date {
  const pa = new Date(now.getTime() - 5 * 3_600_000);
  let y = pa.getUTCFullYear();
  let m = pa.getUTCMonth() - 1;
  if (m < 0) {
    m = 11;
    y -= 1;
  }
  return new Date(Date.UTC(y, m, 1, 5, 0, 0));
}

/** `testwpportal-1a2b3c`: letters/digits of the company (no accents) + 6 hex of its hash. */
export function fixtureSlug(company: string): string {
  const base = company
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 24);
  return `${base || "empresa"}-${createHash("sha256").update(company).digest("hex").slice(0, 6)}`;
}

/**
 * `POST /dev/fixtures/portal` (CONTRACT §5.1, dev/test only): a customer account with a portal user that can sign in
 * (onboarding through `AccountsService.onboard` with a synthetic signed contract: plan Básico, 5 users, start = first
 * day of the previous Panamá month, no price terms, so billing never bills it by itself), and optionally a simulated
 * Microsoft 365 directory with 3 users (one `admin@` holding "Global Administrator"). Idempotent by company.
 */
@Injectable()
export class FixturesService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) private readonly env: { TENANT_ID: string; ENV_NAME: string },
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(AccountsService) private readonly accounts: AccountsService,
    @Inject(M365Service) private readonly m365: M365Service,
    @Inject(KeycloakAdminClient) private readonly keycloak: KeycloakAdminClient,
    @Inject(GRAPH_DIRECTORY) private readonly graph: GraphDirectory,
  ) {}

  async portal(input: PortalFixtureInput, now = new Date()): Promise<PortalFixtureResult> {
    const company = input.company.trim();
    if (!HELD_FIXTURE_PREFIXES.some((p) => company.startsWith(p))) {
      const message = `La empresa de prueba debe empezar con ${HELD_FIXTURE_PREFIXES.map((p) => `"${p}"`).join(", ")}.`;
      throw new BadRequestException({ message, errors: [{ path: "company", code: "prefijo_no_retenido", message }] });
    }
    if (this.keycloak.simulated) throw conflict("keycloak_simulado", "Keycloak está simulado: ese usuario no podría iniciar sesión en el portal.");
    if (input.m365 && (this.m365.graphMode !== "simulated" || !(this.graph instanceof SimulatedGraphDirectory))) {
      throw conflict("m365_no_simulado", "El directorio de Microsoft 365 de prueba solo existe con GRAPH_MODE=simulated.");
    }
    const email = input.email.trim().toLowerCase();

    const accountId = await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`clientes-fixture:${company}`}))`);
      const [existing] = await tx
        .select({ id: schema.accounts.id })
        .from(schema.accounts)
        .where(and(eq(schema.accounts.company, company), eq(schema.accounts.tenantId, this.env.TENANT_ID)))
        .orderBy(asc(schema.accounts.createdAt))
        .limit(1);
      if (existing) return existing.id;
      const r = await this.accounts.onboard(tx, this.signedContract(company, email, now), undefined, now);
      return r.accountId;
    });

    const [contact] = await this.db
      .select()
      .from(schema.contacts)
      .where(and(eq(schema.contacts.accountId, accountId), eq(schema.contacts.email, email)));
    if (!contact) throw conflict("conflicto_fixture", "Esa empresa de prueba ya existe con otro correo.", "email");
    const keycloakUserId = contact.keycloakUserId ?? (await this.rebindOrphanUser(accountId, contact.id, email, now));
    await this.keycloak.setPassword(keycloakUserId, input.password, { temporary: false });

    const [contract] = await this.db
      .select({ id: schema.contracts.id })
      .from(schema.contracts)
      .where(eq(schema.contracts.accountId, accountId))
      .orderBy(asc(schema.contracts.createdAt))
      .limit(1);
    if (!contract) throw conflict("conflicto_fixture", "La empresa de prueba no tiene contrato.");

    let m365: PortalFixtureResult["m365"] = null;
    if (input.m365 && this.graph instanceof SimulatedGraphDirectory) {
      const linked = await this.m365.view(accountId, "staff");
      if (linked.linked && linked.tenantId && linked.domain) {
        m365 = { tenantId: linked.tenantId, domain: linked.domain };
      } else {
        const msTenantId = uuidv5(company, FIXTURE_TENANT_NAMESPACE);
        const domain = `${fixtureSlug(company)}.onmicrosoft.com`;
        await this.graph.seedUser(msTenantId, { userPrincipalName: `admin@${domain}`, displayName: "Administración TI", directoryRoles: ["Global Administrator"] });
        await this.graph.seedUser(msTenantId, { userPrincipalName: `maria.lopez@${domain}`, displayName: "María López" });
        await this.graph.seedUser(msTenantId, { userPrincipalName: `carlos.ruiz@${domain}`, displayName: "Carlos Ruiz" });
        await this.m365.link(accountId, { msTenantId, domain, defaultSkuId: simulatedSkuId(msTenantId), portalChangesEnabled: true }, "dev-fixture", now);
        m365 = { tenantId: msTenantId, domain };
      }
    }
    this.log.info({ accountId, contactId: contact.id, m365: m365 !== null }, "dev portal fixture ready");
    return { accountId, contactId: contact.id, keycloakUserId, email, contractId: contract.id, m365 };
  }

  /**
   * The fixture's contact has no portal user: onboarding refused it (§19 B4). Dev/test only, the one case the fixture
   * repairs is an orphan: the Keycloak user of that e-mail still carries the `accountId` of an account that no longer
   * exists in clientes (a `TEST ` cleanup deleted it). That user is re-bound to this account. A staff user, or a user
   * bound to an account that still exists (any tenant), is never moved: 409 `usuario_en_otra_cuenta` as before.
   */
  private async rebindOrphanUser(accountId: string, contactId: string, email: string, now: Date): Promise<string> {
    const taken = () => conflict("usuario_en_otra_cuenta", "Ese correo ya tiene un usuario en otra cuenta o es del equipo.", "email");
    if (this.env.ENV_NAME !== "dev" && this.env.ENV_NAME !== "test") throw taken();
    const user = { email, firstName: "Cliente", lastName: "Portal", roles: ["cliente"] };
    // the guard itself tells staff (refused first) from another account's user and returns the user's id; it writes nothing when it refuses
    const probe = await this.keycloak.ensureCustomerUser({ ...user, accountId });
    if (probe.refused === "staff_role") throw taken();
    if (probe.refused === "other_account") {
      if (await this.boundToAnotherAccount(probe.id, accountId)) throw taken();
      const rebound = await this.keycloak.ensureUser({ ...user, attributes: { accountId } });
      if (rebound.id !== probe.id) throw taken();
      this.log.warn({ accountId, contactId, keycloakUserId: probe.id }, "dev portal fixture: orphan portal user re-bound (its account no longer exists)");
    }
    await this.db.transaction((tx) => this.accounts.bindPortalUser(tx, accountId, contactId, probe.id, "dev-fixture", now));
    return probe.id;
  }

  /**
   * `POST /dev/fixtures/conecta` (A2, dev/test only): a Negocio + Conecta account whose signed contract carries the A1
   * price terms with resold links (`priceTerms.internetLinks`), started `startDaysAgo` days ago (default 60, outside the
   * 30-day guarantee), for the ERP «Calcular terminación anticipada» e2e spec. Onboarded like a real signature, so
   * `clientes.contrato.activado` gives facturacion the subscription with the same terms. No portal user is created.
   */
  async conecta(input: ConectaFixtureInput, now = new Date()): Promise<ConectaFixtureResult> {
    const company = input.company.trim();
    if (!HELD_FIXTURE_PREFIXES.some((p) => company.startsWith(p))) {
      const message = `La empresa de prueba debe empezar con ${HELD_FIXTURE_PREFIXES.map((p) => `"${p}"`).join(", ")}.`;
      throw new BadRequestException({ message, errors: [{ path: "company", code: "prefijo_no_retenido", message }] });
    }
    const startAt = new Date(now.getTime() - (input.startDaysAgo ?? 60) * 86_400_000);
    const sites = input.sites ?? ["Sede principal", "Sucursal"];
    const links = input.internetLinks ?? [{ site: sites[0] ?? "Sede principal", monthlyPrice: "95.00", speedMbps: 200, carrier: "TEST Operador" }];
    const hash = createHash("sha256").update(`${company}:${now.toISOString()}`).digest("hex");
    const digits = (BigInt(`0x${hash.slice(0, 12)}`) % 10_000_000n).toString().padStart(7, "0");
    const whatsapp = `+5076${digits}`;
    const email = `conecta+${hash.slice(0, 6)}@vijor.test`;
    const p: EventOf<typeof ContratoFirmado>["payload"] = {
      contractId: uuidv7(),
      number: `CON-FIX-${hash.slice(0, 6).toUpperCase()}`,
      leadId: uuidv7(),
      quoteId: uuidv7(),
      account: {
        company,
        ruc: `FIX-${hash.slice(0, 10)}`,
        dv: "00",
        legalRepresentative: "Cliente Conecta",
        billingEmail: email,
        whatsapp,
        contacts: [{ name: "Cliente Conecta", role: "Administrador", phone: whatsapp, email, portalAccess: false }],
        sites: sites.map((name) => ({ name, address: "Ciudad de Panamá", onsiteCoverage: true })),
      },
      planCode: "negocio",
      planName: "Negocio",
      users: 15,
      visitsIncluded: 1,
      monthlyTotal: { amount: "471.51", currency: "USD" },
      termMonths: 12,
      startAt: startAt.toISOString(),
      internet: { planCode: "conecta", sites },
      pdfKey: "fixtures/conecta/contrato.pdf",
      ndaKey: "fixtures/conecta/anexo.pdf",
      signature: { method: "otp_whatsapp", signerName: "Cliente Conecta", at: startAt.toISOString(), pdfSha256: "0".repeat(64) },
      priceTerms: {
        pricedAt: startAt.toISOString(),
        currency: "USD",
        itbmsRate: "0.07",
        supportPlan: { code: "negocio", name: "Negocio", price: "375.00", maxUsers: 15, visitsIncluded: 1 },
        internetPlan: { code: "conecta", name: "Conecta: gestión de enlace por sede", pricePerSite: "79.00" },
        internetLinks: links,
        extraUserPrice: "20.00",
        extraVisitPrice: "40.00",
        installationValue: "300.00",
        installationWaived: true,
        comboPercent: "10",
        slaCreditPercent: "10",
        slaCreditCapPercent: "100",
      },
      templateVersion: "2026-11-A1",
    };
    const { accountId } = await this.db.transaction((tx) => this.accounts.onboard(tx, p, undefined, now));
    const contracts = await this.db
      .select({ id: schema.contracts.id, kind: schema.contracts.kind, resoldLinkSites: schema.contracts.resoldLinkSites })
      .from(schema.contracts)
      .where(eq(schema.contracts.accountId, accountId))
      .orderBy(asc(schema.contracts.createdAt));
    this.log.info({ accountId, contracts: contracts.length }, "dev conecta fixture ready");
    return { accountId, contracts: contracts.map((c) => ({ id: c.id, kind: c.kind, resoldLinkSites: Array.isArray(c.resoldLinkSites) ? (c.resoldLinkSites as string[]) : [] })) };
  }

  /** A contact or an account other than `accountId` (any tenant) still holds this Keycloak user. */
  private async boundToAnotherAccount(keycloakUserId: string, accountId: string): Promise<boolean> {
    const [contact] = await this.db
      .select({ id: schema.contacts.id })
      .from(schema.contacts)
      .where(and(eq(schema.contacts.keycloakUserId, keycloakUserId), ne(schema.contacts.accountId, accountId)))
      .limit(1);
    if (contact) return true;
    const [account] = await this.db
      .select({ id: schema.accounts.id })
      .from(schema.accounts)
      .where(and(ne(schema.accounts.id, accountId), sql`${schema.accounts.keycloakUserIds} @> ${JSON.stringify([keycloakUserId])}::jsonb`))
      .limit(1);
    return account !== undefined;
  }

  /** The synthetic `ventas.contrato.firmado` of the fixture (deterministic RUC and WhatsApp from the company). */
  private signedContract(company: string, email: string, now: Date): EventOf<typeof ContratoFirmado>["payload"] {
    const hash = createHash("sha256").update(company).digest("hex");
    const digits = (BigInt(`0x${hash.slice(0, 12)}`) % 10_000_000n).toString().padStart(7, "0");
    const whatsapp = `+5076${digits}`;
    return {
      contractId: uuidv7(),
      number: `CON-FIX-${hash.slice(0, 6).toUpperCase()}`,
      leadId: uuidv7(),
      quoteId: uuidv7(),
      account: {
        company,
        ruc: `FIX-${hash.slice(0, 10)}`,
        dv: "00",
        legalRepresentative: "Cliente Portal",
        billingEmail: email,
        whatsapp,
        contacts: [{ name: "Cliente Portal", role: "Administrador", phone: whatsapp, email, portalAccess: true }],
        sites: [{ name: "Sede principal", address: "Ciudad de Panamá", onsiteCoverage: true }],
      },
      planCode: "basico",
      planName: "Básico",
      users: 5,
      visitsIncluded: 1,
      // no price terms and no amount: facturacion never bills a fixture by itself (CONTRACT §5.1)
      monthlyTotal: { amount: "0.00", currency: "USD" },
      termMonths: 12,
      startAt: previousPanamaMonthStart(now).toISOString(),
      pdfKey: "fixtures/portal/contrato.pdf",
      ndaKey: "fixtures/portal/anexo.pdf",
      signature: { method: "otp_whatsapp", signerName: "Cliente Portal", at: now.toISOString(), pdfSha256: "0".repeat(64) },
    };
  }
}
