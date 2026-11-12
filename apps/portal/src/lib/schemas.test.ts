import { describe, expect, it } from "vitest";

import {
  accessLogSchema,
  altaBody,
  billingSchema,
  equipmentListSchema,
  invoicesSchema,
  isReportToken,
  isUuid,
  m365ChangeResultSchema,
  m365ViewSchema,
  meSchema,
  messageBody,
  paymentSetupSchema,
  reportListSchema,
  ticketBody,
  ticketDetailSchema,
  ticketListSchema,
} from "./schemas";

const ID = "0193f0c2-7a10-7c3e-9b61-3f2a5d8e9c01";
const money = { amount: "107.00", currency: "USD" };

describe("answers of the services (CONTRACT §5)", () => {
  it("clientes /portal/me", () => {
    const me = meSchema.parse({
      accountId: ID,
      company: "TEST Ferretería",
      ruc: "1",
      dv: "2",
      status: "activo",
      whatsapp: "61124242",
      billingEmail: "a@b.test",
      sites: [{ siteId: ID, name: "Principal", address: "Calle 50" }],
      contracts: [{ number: "CT-1", kind: "soporte", planName: "Negocio", users: 12, visitsIncluded: 2, startAt: "2026-10-01", endAt: "2027-10-01", status: "activo" }],
      m365: { linked: true, portalChangesEnabled: true },
      internalNote: "never shown",
    });
    expect(me).not.toHaveProperty("internalNote");
  });

  it("clientes M365 view and change result (password only when present)", () => {
    const change = { id: ID, action: "alta", status: "aplicado", userPrincipalName: "ana@x.com", displayName: "Ana", requestedByName: "Luis", app: "portal", errorCode: null, at: "2026-11-07T10:00:00Z" };
    const user = { id: ID, userPrincipalName: "ana@x.com", displayName: "Ana", enabled: true, licensed: true, protected: false, source: "portal", createdAt: "2026-11-07T10:00:00Z" };
    expect(m365ViewSchema.parse({ available: true, linked: true, domain: "x.com", sku: { skuId: ID, name: "Básico" }, licensedUsers: 3, enabledUsers: 3, licences: { total: 25, consumed: 3 }, users: [user], changes: [change], graphMode: "simulated" }).users).toHaveLength(1);
    expect(m365ChangeResultSchema.parse({ change, user, temporaryPassword: "Xy7!", replayed: false }).temporaryPassword).toBe("Xy7!");
    expect(m365ChangeResultSchema.parse({ change, user: null, replayed: true }).temporaryPassword).toBeUndefined();
  });

  it("mesa ticket detail keeps only messages and status rows", () => {
    const d = ticketDetailSchema.parse({
      id: ID,
      number: "TK-2026-0001",
      subject: "S",
      description: null,
      status: "nuevo",
      statusLabel: "Nuevo",
      openedAt: "2026-11-07T10:00:00Z",
      resolvedAt: null,
      closedAt: null,
      customerSummary: null,
      site: null,
      events: [{ id: "e", kind: "mensaje", direction: "in", authorName: "Luis", body: "hola", at: "2026-11-07T10:00:00Z" }],
      visits: [],
    });
    expect(d.events).toHaveLength(1);
    expect(() => ticketDetailSchema.parse({ ...d, events: [{ ...d.events[0], kind: "nota" }] })).toThrow();
  });

  it("facturacion and reportes", () => {
    const inv = invoicesSchema.parse({
      invoices: [{ id: ID, number: "FAC-2026-000001", fiscalNumber: null, cufe: "FE-SIM-1", kind: "mensual", period: "2026-11", issuedAt: "2026-11-01T12:00:00Z", dueDate: "2026-11-15", total: money, balance: money, status: "pendiente", testDocument: true, payUrl: "http://localhost:3100/factura/x?token=y" }],
      creditNotes: [],
    });
    expect(inv.invoices[0]?.payUrl).toContain("/factura/");
    expect(() => invoicesSchema.parse({ invoices: [{ ...inv.invoices[0], status: "borrador" }], creditNotes: [] })).toThrow();
    expect(billingSchema.parse({ method: null, autopay: false, balanceDue: money, overdue: false, suspended: false, pendingSetup: null }).autopay).toBe(false);
    expect(reportListSchema.parse([{ id: ID, period: "2026-10", periodLabel: "octubre de 2026", status: "generado", generatedAt: "2026-11-01T13:00:00Z", late: false }])).toHaveLength(1);
    const log = accessLogSchema.parse({ items: [{ id: "x", at: "2026-11-07T10:00:00Z", source: "consulta", actor: { kind: "staff", name: "Ana", app: "erp" }, resource: "ticket", resourceLabel: "TK-1", action: "consulta" }], nextCursor: null });
    expect(log.items[0]?.detail).toEqual({});
  });
});

describe("as-built answers (fix round 1)", () => {
  it("mesa ticket list items and equipment items", () => {
    expect(
      ticketListSchema.parse([
        { id: ID, number: "TK-2026-0001", subject: "S", status: "nuevo", statusLabel: "Nuevo", channel: "portal", openedAt: "2026-11-07T10:00:00Z", resolvedAt: null, lastActivityAt: "2026-11-07T10:00:00Z" },
      ]),
    ).toHaveLength(1);
    const eq = { id: ID, type: "computadora", typeLabel: "Computadora", hostname: "PC-01", os: null, serial: null, siteName: null, source: "manual", status: "activo" };
    expect(equipmentListSchema.parse([eq])[0]?.status).toBe("activo");
    // Phase 8: an older mesa that still sends the RMM fields is accepted, and they are dropped
    expect(equipmentListSchema.parse([{ ...eq, lastSeenAt: null, assetId: "agent-1" }])[0]).not.toHaveProperty("assetId");
  });

  it("facturacion: period and cufe may be null, credit notes, payment setup", () => {
    const inv = { id: ID, number: "FAC-2026-000002", fiscalNumber: null, cufe: null, kind: "unica", period: null, issuedAt: "2026-11-01T12:00:00Z", dueDate: "2026-11-15", total: money, balance: money, status: "vencida", testDocument: true, payUrl: null };
    const note = { id: ID, number: "NC-2026-000001", fiscalNumber: null, invoiceNumber: "FAC-2026-000002", issuedAt: "2026-11-02T12:00:00Z", total: money };
    const parsed = invoicesSchema.parse({ invoices: [inv], creditNotes: [note] });
    expect(parsed.invoices[0]?.period).toBeNull();
    expect(parsed.creditNotes[0]?.invoiceNumber).toBe("FAC-2026-000002");
    expect(paymentSetupSchema.parse({ url: "http://localhost:3100/medio-de-pago/x?token=y", expiresAt: "2026-11-08T10:00:00Z", reused: true }).reused).toBe(true);
    expect(billingSchema.parse({ method: { gateway: "paguelofacil", label: "Visa ···· 4242" }, autopay: true, balanceDue: money, overdue: true, suspended: false, pendingSetup: { url: "http://localhost:3100/medio-de-pago/x?token=y", expiresAt: "2026-11-08T10:00:00Z" } }).overdue).toBe(true);
  });

  it("reportes access-log items: null actor name, remote-session (old rmm and Phase-8 netops ids) and m365 details", () => {
    const log = accessLogSchema.parse({
      items: [
        { id: "netops:acc-1", at: "2026-11-10T10:00:00Z", source: "sesion_remota", actor: { kind: "staff", name: "Técnico Demo", app: "api" }, resource: "equipos", resourceLabel: "PC-01", action: "cambio", detail: { hostname: "PC-01", action: "sesion_remota" } },
        { id: "rmm:s1", at: "2026-11-07T10:00:00Z", source: "sesion_remota", actor: { kind: "staff", name: "tecnico1", app: "api" }, resource: "equipos", resourceLabel: "PC-01", action: "cambio", detail: { hostname: "PC-01", action: "script" } },
        { id: "m365:c1", at: "2026-11-07T10:00:00Z", source: "m365", actor: { kind: "cliente", name: null, app: "portal" }, resource: "microsoft_365", resourceLabel: "ana@x.com", action: "cambio", detail: { action: "alta", status: "fallido", upn: "ana@x.com", errorCode: "m365_error" } },
      ],
      nextCursor: "abc",
    });
    expect(log.items[0]?.id).toBe("netops:acc-1");
    const otro = accessLogSchema.parse({
      items: [{ id: "netops:acc-2", at: "2026-11-10T11:00:00Z", source: "sesion_remota", actor: { kind: "staff", name: "Técnico Demo", app: "api" }, resource: "equipos", resourceId: null, resourceLabel: null, action: "cambio", detail: { hostname: "SRV-NETOPS-01", action: "otro" } }],
      nextCursor: null,
    });
    expect(otro.items[0]?.detail["action"]).toBe("otro");
    expect(otro.items[0]?.detail["hostname"]).toBe("SRV-NETOPS-01");
    expect(log.items[2]?.actor.name).toBeNull();
    expect(log.items[2]?.detail["errorCode"]).toBe("m365_error");
  });
});

describe("bodies sent by the browser", () => {
  it("ticket and message bodies", () => {
    expect(ticketBody.safeParse({ clientRequestId: ID, subject: "No hay internet" }).success).toBe(true);
    expect(ticketBody.safeParse({ clientRequestId: ID, subject: "x" }).success).toBe(false);
    expect(ticketBody.safeParse({ clientRequestId: ID, subject: "Abc", accountId: ID }).success).toBe(false); // strict: never an account from the browser
    expect(messageBody.safeParse({ clientRequestId: ID, body: " " }).success).toBe(false);
  });

  it("alta alias rule (§5.1)", () => {
    const base = { clientRequestId: ID, firstName: "Ana", lastName: "Pérez" };
    expect(altaBody.parse({ ...base, alias: "Ana.Perez" }).alias).toBe("ana.perez");
    expect(altaBody.safeParse({ ...base, alias: "ana..perez" }).success).toBe(false);
    expect(altaBody.safeParse({ ...base, alias: "a".repeat(65) }).success).toBe(false);
  });

  it("ids and report tokens", () => {
    expect(isUuid(ID)).toBe(true);
    expect(isUuid("../x")).toBe(false);
    expect(isReportToken("a".repeat(48))).toBe(true);
    expect(isReportToken("a".repeat(47))).toBe(false);
    expect(isReportToken(null)).toBe(false);
  });
});
