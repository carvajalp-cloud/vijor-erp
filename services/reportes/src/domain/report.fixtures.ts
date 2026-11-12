import type { ReportInput } from "./types.js";

/** Test fixtures (pure data) shared by the domain and PDF tests; only tests import this module. */

const at = (s: string) => new Date(s);

/** The simulator's default report URL base (CONTRACT §4.2 `/dev/netops/reports`). */
export const NETOPS_REPORT_BASE = "https://netops.example.test/r";

export const ISSUER ={ whatsappDisplay: "TEST 0000-0000", name: "TEST EMISOR, S.A.", ruc: "TEST-RUC-1", dv: "99" };

/** Deterministic November 2026 of a fictitious account, generated day 1 at 08:00 PA. */
export function fullInput(over: Partial<ReportInput> = {}): ReportInput {
  return {
    account: { accountId: "00000000-0000-4000-8000-000000000001", company: "TEST Ferretería <Uno> & Hijos", ruc: "155700000-1-2020", dv: "45", status: "activo" },
    period: "2026-11",
    generatedAt: at("2026-12-01T13:00:00Z"),
    envName: "dev",
    late: false,
    freshness: "ok",
    issuer: ISSUER,
    contracts: [
      { contractId: "c1", kind: "soporte", visitsIncluded: 2, startAt: at("2026-10-20T15:00:00Z"), endAt: at("2027-10-20T15:00:00Z"), effectiveEndAt: null, status: "activo" },
      { contractId: "c2", kind: "internet", visitsIncluded: 0, startAt: at("2026-10-20T15:00:00Z"), endAt: at("2027-10-20T15:00:00Z"), effectiveEndAt: null, status: "activo" },
    ],
    tickets: [
      {
        ticketId: "t1",
        number: "TK-2026-0101",
        kind: "soporte",
        subject: "Impresora sin conexión",
        status: "resuelto",
        openedAt: at("2026-11-03T14:00:00Z"),
        resolvedAt: at("2026-11-03T18:00:00Z"),
        closedAt: null,
        slaExempt: false,
        responseBusinessMin: 20,
        breachedRespuestaAt: null,
        breachedSitioAt: null,
      },
      {
        ticketId: "t2",
        number: "TK-2026-0102",
        kind: "soporte",
        subject: "Correo lento",
        status: "cerrado",
        openedAt: at("2026-11-10T14:00:00Z"),
        resolvedAt: at("2026-11-11T14:00:00Z"),
        closedAt: at("2026-11-12T14:00:00Z"),
        slaExempt: false,
        responseBusinessMin: 100,
        breachedRespuestaAt: at("2026-11-10T15:00:00Z"),
        breachedSitioAt: null,
      },
      {
        ticketId: "t3",
        number: "TK-2026-0103",
        kind: "solicitud",
        subject: "Microsoft 365: alta de ana@empresa.com",
        status: "resuelto",
        openedAt: at("2026-11-20T14:00:00Z"),
        resolvedAt: at("2026-11-20T14:00:00Z"),
        closedAt: null,
        slaExempt: true,
        responseBusinessMin: 0,
        breachedRespuestaAt: null,
        breachedSitioAt: null,
      },
      {
        ticketId: "t4",
        number: "TK-2026-0104",
        kind: "soporte",
        subject: "PC no enciende",
        status: "esperando_cliente",
        openedAt: at("2026-11-28T14:00:00Z"),
        resolvedAt: null,
        closedAt: null,
        slaExempt: false,
        responseBusinessMin: 15,
        breachedRespuestaAt: null,
        breachedSitioAt: null,
      },
      // Phase 8: tickets Vijor NetOps requested (channel monitor), without a response time of their own
      {
        ticketId: "t5",
        number: "TK-2026-0105",
        kind: "alerta_rmm",
        subject: "Disco casi lleno en SRV-01",
        status: "resuelto",
        openedAt: at("2026-11-07T15:00:00Z"),
        resolvedAt: at("2026-11-07T15:20:00Z"),
        closedAt: null,
        slaExempt: false,
        responseBusinessMin: null,
        breachedRespuestaAt: null,
        breachedSitioAt: null,
      },
      {
        ticketId: "t6",
        number: "TK-2026-0106",
        kind: "enlace",
        subject: "Internet caído en Sede principal",
        status: "resuelto",
        openedAt: at("2026-11-15T15:00:00Z"),
        resolvedAt: at("2026-11-15T16:20:00Z"),
        closedAt: null,
        slaExempt: false,
        responseBusinessMin: null,
        breachedRespuestaAt: null,
        breachedSitioAt: null,
      },
    ],
    visits: [
      { visitId: "v1", kind: "soporte", checkinAt: at("2026-11-04T14:00:00Z"), checkoutAt: at("2026-11-04T16:00:00Z"), onsiteDueAt: at("2026-11-04T15:00:00Z"), onsiteOk: true, billableExtra: false },
      { visitId: "v2", kind: "preventiva", checkinAt: at("2026-11-18T14:00:00Z"), checkoutAt: at("2026-11-18T15:00:00Z"), onsiteDueAt: null, onsiteOk: null, billableExtra: false },
    ],
    equipment: [
      { equipmentId: "e1", type: "servidor", hostname: "SRV-01", status: "activo", source: "manual" },
      { equipmentId: "e2", type: "laptop", hostname: "LAP-01", status: "activo", source: "manual" },
      { equipmentId: "e3", type: "impresora", hostname: "IMP-01", status: "activo", source: "manual" },
      // RMM rows are history since Phase 8 (mesa retires them): never counted
      { equipmentId: "e4", type: "laptop", hostname: "LAP-RMM", status: "activo", source: "rmm" },
      { equipmentId: "e5", type: "computadora", hostname: "PC-OLD", status: "retirado", source: "manual" },
    ],
    invoices: [
      { invoiceId: "i1", number: "FAC-2026-000101", issuedAt: at("2026-11-01T12:00:00Z"), dueDate: "2026-11-15", total: "484.18", balance: "242.09", status: "vencida" },
      { invoiceId: "i2", number: "FAC-2026-000150", issuedAt: at("2026-12-01T12:00:00Z"), dueDate: "2026-12-08", total: "452.50", balance: "452.50", status: "emitida" },
    ],
    creditNotes: [],
    m365Changes: [{ changeId: "m1", action: "alta", status: "aplicado", userPrincipalName: "ana@empresa.com", licensedUsers: 4, at: at("2026-11-20T14:00:00Z") }],
    accessEntries: [
      { id: "x1", at: at("2026-11-05T15:00:00Z"), source: "consulta", actorKind: "staff" },
      { id: "x2", at: at("2026-11-06T15:00:00Z"), source: "sesion_remota", actorKind: "staff" },
      { id: "x3", at: at("2026-11-07T15:00:00Z"), source: "portal_login", actorKind: "cliente" },
    ],
    technicalReport: { url: `${NETOPS_REPORT_BASE}/00000000-0000-4000-8000-000000000001/2026-11` },
    ...over,
  };
}

export function emptyInput(over: Partial<ReportInput> = {}): ReportInput {
  return fullInput({
    tickets: [],
    visits: [],
    equipment: [],
    invoices: [],
    creditNotes: [],
    m365Changes: [],
    accessEntries: [],
    technicalReport: null,
    ...over,
  });
}

