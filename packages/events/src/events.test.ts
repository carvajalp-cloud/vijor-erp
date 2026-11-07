import { describe, expect, it } from "vitest";

import {
  ALL_EVENTS,
  AlertaCritica,
  ConteoEquiposMensual,
  ContratoActivado,
  CuentaActualizada,
  EVENTS_BY_SUBJECT,
  LeadCreado,
  PlanActualizado,
  MODULES,
  SlaIncumplido,
  TicketCreado,
  VisitaCheckin,
  VisitaConfirmada,
  streamNameFor,
} from "./index.js";

const base = {
  id: "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b2c",
  occurredAt: "2026-11-06T12:00:00.000Z",
  tenantId: "vijor",
  correlationId: "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b2d",
};

describe("event definitions", () => {
  it("every subject is <module>.<entity>.<event>.v<N> and the module is known", () => {
    for (const ev of ALL_EVENTS) {
      expect(ev.subject).toMatch(/^[a-z]+\.[a-z_]+\.[a-z_]+\.v\d+$/);
      expect(MODULES).toContain(ev.producer);
      expect(ev.subject.startsWith(`${ev.producer}.`)).toBe(true);
    }
  });

  it("subjects are unique", () => {
    expect(EVENTS_BY_SUBJECT.size).toBe(ALL_EVENTS.length);
  });

  it("stream naming follows ADR-0003", () => {
    expect(streamNameFor("ventas")).toBe("VIJOR_VENTAS");
  });
});

describe("PlanActualizado", () => {
  it("accepts a valid event and refuses a float price", () => {
    const payload = {
      planCode: "negocio",
      type: "soporte",
      name: "Negocio",
      price: { amount: "300.00", currency: "USD" },
      maxUsers: 15,
      visitsIncluded: 2,
      recommended: true,
      active: true,
      itbmsRate: "0.07",
      effectiveFrom: "2026-11-06T00:00:00.000Z",
    };
    const ok = PlanActualizado.safeParse({ ...base, type: "catalogo.plan.actualizado", version: 1, producer: "catalogo", payload });
    expect(ok.success).toBe(true);

    const bad = PlanActualizado.safeParse({
      ...base,
      type: "catalogo.plan.actualizado",
      version: 1,
      producer: "catalogo",
      payload: { ...payload, price: { amount: "300", currency: "USD" } },
    });
    expect(bad.success).toBe(false);
  });

  it("refuses the wrong producer for the subject", () => {
    const r = PlanActualizado.safeParse({
      ...base,
      type: "catalogo.plan.actualizado",
      version: 1,
      producer: "ventas",
      payload: {},
    });
    expect(r.success).toBe(false);
  });
});

describe("LeadCreado", () => {
  it("requires consent and a known need", () => {
    const r = LeadCreado.safeParse({
      ...base,
      type: "ventas.lead.creado",
      version: 1,
      producer: "ventas",
      payload: {
        leadId: "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b2e",
        source: "web",
        channel: "formulario_soporte",
        contact: { name: "Ana", phone: "50761124242" },
        need: "soporte",
        consent: true,
      },
    });
    expect(r.success).toBe(true);
  });
});

// ── Phase 3 (CONTRACT §3.7) ──────────────────────────────────────────────────

const T = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b2e";
const A = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b2f";
const SLA = { responseMin: 120, onsiteNextBusinessDay: true };
const ADDRESS = "Calle 50, Edificio Demo, Ciudad de Panamá";

/** The 24 new subjects of Phase 3 and the 2 whose payload grew (additive optional fields). */
const PHASE3_SUBJECTS = [
  "mesa.visita.confirmada.v1",
  "mesa.ticket.creado.v1",
  "mesa.ticket.actualizado.v1",
  "mesa.ticket.resuelto.v1",
  "mesa.ticket.cerrado.v1",
  "mesa.sla.escalado.v1",
  "mesa.sla.incumplido.v1",
  "mesa.visita.checkin.v1",
  "mesa.visita.checkout.v1",
  "mesa.visita.sin_checkin.v1",
  "mesa.visita_extra.requerida.v1",
  "mesa.equipo.inventariado.v1",
  "monitoreo.alerta.critica.v1",
  "monitoreo.alerta.resuelta.v1",
  "monitoreo.conteo_equipos.mensual.v1",
  "monitoreo.respaldo.fallido.v1",
  "monitoreo.respaldo.estado.v1",
  "monitoreo.enlace.caido.v1",
  "monitoreo.enlace.recuperado.v1",
  "monitoreo.parche.aplicado.v1",
  "monitoreo.inventario.actualizado.v1",
  "monitoreo.acceso.registrado.v1",
  "monitoreo.sondeo.estado.v1",
  "clientes.contrato.activado.v1",
  "clientes.cuenta.actualizada.v1",
  "clientes.usuarios.actualizados.v1",
] as const;

const SAMPLES: Record<string, unknown> = {
  "mesa.visita.confirmada.v1": { visitId: T, ticketId: A, accountId: A, at: "2026-11-13T13:00:00.000Z", durationMin: 120, technicianId: T, technicianName: "Técnico Vijor", address: ADDRESS, kind: "soporte", ticketNumber: "TK-2026-0042", siteId: T, siteName: "Sede principal", customerWhatsapp: "50761234567", contactName: "Ana Pérez", billableExtra: false },
  "mesa.ticket.creado.v1": { ticketId: T, number: "TK-2026-0042", accountId: A, channel: "whatsapp", kind: "incidente", priority: "critica", status: "nuevo", subject: "No tenemos internet en la oficina", conversationId: T, customerWhatsapp: "50761234567", openedAt: "2026-11-12T15:00:00.000Z", slaExempt: false, slaPolicyCode: "estandar", slaClockStartsAt: "2026-11-12T15:00:00.000Z", slaResponseDueAt: "2026-11-12T17:00:00.000Z", classification: { rule: "incidente:internet_caido|prioridad:critica", auto: true }, notifyCustomer: true },
  "mesa.ticket.actualizado.v1": { ticketId: T, number: "TK-2026-0042", accountId: A, conversationId: T, customerWhatsapp: "50761234567", notifyCustomer: true, change: "respuesta", status: "en_proceso", previousStatus: "nuevo", kind: "incidente", priority: "critica", assigneeId: A, assigneeName: "Técnico Vijor", eventRef: A, replyText: "Ya estamos revisando tu conexión.", replyAuthor: "Coordinación Vijor", slaPaused: false, slaResponseDueAt: "2026-11-12T17:00:00.000Z", firstResponseAt: "2026-11-12T15:20:00.000Z", at: "2026-11-12T15:20:00.000Z" },
  "mesa.ticket.resuelto.v1": { ticketId: T, number: "TK-2026-0042", accountId: A, contractId: A, company: "Cliente Demo SA", conversationId: T, customerWhatsapp: "50761234567", requesterName: "Ana Pérez", channel: "whatsapp", kind: "incidente", priority: "critica", openedAt: "2026-11-12T15:00:00.000Z", resolvedAt: "2026-11-12T18:30:00.000Z", resolvedBy: "Técnico Vijor", resolutionCode: "resuelto_remoto", customerSummary: "Reiniciamos el router y la conexión volvió.", firstResponseAt: "2026-11-12T15:20:00.000Z", responseBusinessMin: 20, slaExempt: false, slaOk: true, breached: { respuesta: false, sitio: false }, notifyCustomer: true },
  "mesa.ticket.cerrado.v1": { ticketId: T, number: "TK-2026-0042", accountId: A, conversationId: T, closedAt: "2026-11-15T15:00:00.000Z", closedBy: "Coordinación Vijor", resolutionCode: "resuelto_remoto", resolvedAt: "2026-11-12T18:30:00.000Z", firstResponseAt: "2026-11-12T15:20:00.000Z" },
  "mesa.sla.escalado.v1": { ticketId: T, number: "TK-2026-0042", accountId: A, company: "Cliente Demo SA", level: 60, escalatedTo: "coordinador", assigneeId: A, assigneeName: "Técnico Vijor", priority: "critica", subject: "No tenemos internet en la oficina", dueAt: "2026-11-12T17:00:00.000Z", elapsedBusinessMin: 60, firedAt: "2026-11-12T16:00:00.000Z", simulated: false },
  "mesa.sla.incumplido.v1": { ticketId: T, number: "TK-2026-0042", accountId: A, contractId: A, kind: "respuesta", dueAt: "2026-11-12T17:00:00.000Z", breachedAt: "2026-11-12T17:01:00.000Z", period: "2026-11", channel: "whatsapp", ticketKind: "incidente", priority: "critica", subject: "No tenemos internet en la oficina", simulated: false },
  "mesa.visita.checkin.v1": { visitId: T, ticketId: A, ticketNumber: "TK-2026-0042", accountId: A, kind: "soporte", technicianId: T, technicianName: "Técnico Vijor", at: "2026-11-13T13:05:00.000Z", deviceAt: "2026-11-13T13:04:30.000Z", receivedAt: "2026-11-13T13:05:02.000Z", geo: { lat: 8.9824, lng: -79.5199, accuracyM: 12 }, scheduledAt: "2026-11-13T13:00:00.000Z", address: ADDRESS, late: false, early: false, onsiteDueAt: "2026-11-13T22:00:00.000Z", onsiteOk: true },
  "mesa.visita.checkout.v1": { visitId: T, ticketId: A, accountId: A, contractId: A, kind: "soporte", technicianId: T, at: "2026-11-13T14:35:00.000Z", deviceAt: "2026-11-13T14:34:40.000Z", receivedAt: "2026-11-13T14:35:01.000Z", geo: { lat: 8.9824, lng: -79.5199 }, checkinAt: "2026-11-13T13:05:00.000Z", durationMin: 90, summary: "Se cambió el cable de red del servidor.", photos: 2, billableExtra: false, period: "2026-11", quota: { included: 2, used: 1 } },
  "mesa.visita.sin_checkin.v1": { visitId: T, ticketId: A, ticketNumber: "TK-2026-0042", accountId: A, company: "Cliente Demo SA", kind: "preventiva", technicianId: T, technicianName: "Técnico Vijor", expectedAt: "2026-11-13T13:00:00.000Z", detectedAt: "2026-11-13T13:15:00.000Z", graceMin: 15, address: ADDRESS, simulated: true },
  "mesa.visita_extra.requerida.v1": { accountId: A, contractId: A, period: "2026-11", visitsUsed: 2, visitsIncluded: 2, ticketId: T, visitId: A, scheduledAt: "2026-11-20T13:00:00.000Z" },
  "mesa.equipo.inventariado.v1": { accountId: A, syncedAt: "2026-11-13T14:40:00.000Z", source: "manual", equipment: [{ equipmentId: T, type: "servidor", hostname: "SRV-FILES01", serial: "SN-12345", os: "Windows Server 2022", status: "activo", source: "manual", siteId: A, lastSeenAt: "2026-11-13T14:40:00.000Z" }, { equipmentId: A, assetId: "IcAhWvOHlADwjuYmndAkjbJuhSdWvWjtvYcYjCZk", type: "laptop", hostname: "PC-RECEPCION", status: "desconocido", source: "rmm" }] },
  "monitoreo.alerta.critica.v1": { alertId: "8812", ticketId: T, accountId: A, agentId: T, rmmAgentId: "IcAhWvOHlADwjuYmndAkjbJuhSdWvWjtvYcYjCZk", hostname: "SRV-FILES01", kind: "availability", severity: "critical", message: "SRV-FILES01 in Cliente Demo SA, Oficina Central is overdue.", at: "2026-11-06T18:21:07.123Z", simulated: false },
  "monitoreo.alerta.resuelta.v1": { alertId: "8812", ticketId: T, accountId: A, agentId: T, hostname: "SRV-FILES01", resolvedAt: "2026-11-06T19:02:00.000Z", resolvedBy: "rmm", simulated: false },
  "monitoreo.conteo_equipos.mensual.v1": { accountId: A, period: "2026-10", count: 1, computedAt: "2026-11-01T11:00:00.000Z", windowEnd: "2026-11-01T05:00:00.000Z", agents: [{ agentId: T, rmmAgentId: "sim-a", hostname: "PC-RECEPCION", lastSeenAt: "2026-10-31T20:00:00.000Z", countedForBilling: true }] },
  "monitoreo.respaldo.fallido.v1": { ticketId: T, checkId: A, accountId: A, agentId: T, rmmAgentId: "sim-a", hostname: "SRV-FILES01", lastOkAt: null, lastCheckAt: "2026-11-12T11:00:00.000Z", detail: "El último respaldo tiene más de 36 horas.", consecutiveFailures: 1, maxAgeHours: 36 },
  "monitoreo.respaldo.estado.v1": { accountId: A, period: "2026-11", generatedAt: "2026-11-12T11:00:00.000Z", devices: [{ agentId: T, hostname: "SRV-FILES01", ok: false, lastOkAt: null, detail: "Sin respaldo reciente" }, { agentId: A, hostname: "PC-RECEPCION", ok: true, lastOkAt: "2026-11-12T06:00:00.000Z" }] },
  "monitoreo.enlace.caido.v1": { ticketId: T, incidentId: A, monitorId: T, accountId: A, siteId: T, siteName: "Sede principal", target: "http://127.0.0.1:9/", method: "http", downAt: "2026-11-12T15:00:00.000Z", detectedAt: "2026-11-12T15:02:00.000Z", consecutiveFailures: 3, reopened: false, carrier: { name: "Operador Demo", email: "noc@operador.test", circuitId: "CIR-1" } },
  "monitoreo.enlace.recuperado.v1": { ticketId: T, incidentId: A, monitorId: T, accountId: A, siteId: T, siteName: "Sede principal", target: "http://127.0.0.1:9/", downAt: "2026-11-12T15:00:00.000Z", upAt: "2026-11-12T15:42:00.000Z", downtimeMin: 42 },
  "monitoreo.parche.aplicado.v1": { accountId: A, agentId: T, rmmAgentId: "IcAhWvOHlADwjuYmndAkjbJuhSdWvWjtvYcYjCZk", hostname: "SRV-FILES01", at: "2026-11-10T08:00:00.000Z", status: "ok", patches: [{ name: "2026-11 Cumulative Update for Windows Server 2022", kb: "KB5050000", severity: "Critical" }] },
  "monitoreo.inventario.actualizado.v1": { accountId: A, syncedAt: "2026-11-12T12:00:00.000Z", source: "simulado", equipment: [{ agentId: T, rmmAgentId: "sim-a", hostname: "PC-RECEPCION", os: "Windows 11 Pro", type: "computadora", serial: "SN-998877", status: "online", lastSeenAt: "2026-11-12T11:59:00.000Z" }] },
  "monitoreo.acceso.registrado.v1": { accountId: A, agentId: T, hostname: "SRV-FILES01", technicianId: "tecnico@vijor.test", technicianName: "Técnico Vijor", action: "remote_session", at: "2026-11-12T16:00:00.000Z", rmmSessionId: "sess-1" },
  "monitoreo.sondeo.estado.v1": { ok: false, since: "2026-11-12T15:00:00.000Z", controlTarget: "https://dns.google", failedRuns: 5, blindMinutes: 5 },
  "clientes.contrato.activado.v1": { accountId: A, contractId: T, salesContractId: A, kind: "internet", planCode: "internet_100", users: 0, visitsIncluded: 0, slaPolicy: SLA, startAt: "2026-11-01T05:00:00.000Z", endAt: "2027-11-01T05:00:00.000Z", autoRenew: true, number: "CTR-2026-0007", planName: "Internet 100 Mbps", sites: ["Sede principal"] },
  "clientes.cuenta.actualizada.v1": { accountId: A, company: "Cliente Demo SA", ruc: "155612345-2-2026", dv: "45", leadId: T, billingEmail: "facturas@clientedemo.test", whatsapp: "61234567", status: "activo", contacts: [{ contactId: T, name: "Ana Pérez", role: "Gerente", phone: "61234567", email: "ana@clientedemo.test", portalAccess: true }], sites: [{ siteId: T, name: "Sede principal", address: ADDRESS, onsiteCoverage: true }], contracts: [{ contractId: T, salesContractId: A, number: "CTR-2026-0006", kind: "soporte", planCode: "negocio", planName: "Negocio", users: 10, visitsIncluded: 2, slaPolicy: SLA, sites: [], startAt: "2026-11-01T05:00:00.000Z", endAt: "2027-11-01T05:00:00.000Z", status: "activo" }, { contractId: A, salesContractId: T, number: "CTR-2026-0007", kind: "internet", planCode: "internet_100", planName: "Internet 100 Mbps", users: 0, visitsIncluded: 0, slaPolicy: SLA, sites: ["Sede principal"], startAt: "2026-11-01T05:00:00.000Z", endAt: "2027-11-01T05:00:00.000Z", status: "cancelado", effectiveEndAt: "2026-12-01T05:00:00.000Z" }], reason: "republish" },
  "clientes.usuarios.actualizados.v1": { accountId: A, contractId: T, period: "2026-10", users: 12, contractedUsers: 10, billedUsers: 12, source: "rmm_count" },
};

/** The envelope around a payload: `type` = subject without `.v1`, `producer` = its first segment. */
function envelopeFor(subject: string, payload: unknown) {
  const type = subject.replace(/\.v\d+$/, "");
  return { ...base, type, version: 1, producer: type.split(".")[0], payload };
}

/** A shallow copy of a sample payload, for the negative cases. */
function sample(subject: string): Record<string, unknown> {
  return { ...(SAMPLES[subject] as Record<string, unknown>) };
}

describe("Phase 3 catalogue", () => {
  it("knows 52 events: 28 of Phases 0–2 + 11 mesa + 11 monitoreo + 2 clientes", () => {
    expect(ALL_EVENTS.length).toBe(52);
    expect(ALL_EVENTS.filter((e) => e.producer === "mesa")).toHaveLength(14);
    expect(ALL_EVENTS.filter((e) => e.producer === "monitoreo")).toHaveLength(11);
    expect(ALL_EVENTS.filter((e) => e.producer === "clientes")).toHaveLength(7);
    expect(streamNameFor("monitoreo")).toBe("VIJOR_MONITOREO");
  });

  it("has exactly one sample per new or changed subject (24 + 2)", () => {
    expect(PHASE3_SUBJECTS).toHaveLength(26);
    expect(Object.keys(SAMPLES).sort()).toEqual([...PHASE3_SUBJECTS].sort());
  });

  it.each(PHASE3_SUBJECTS)("%s accepts its sample payload", (subject) => {
    const def = EVENTS_BY_SUBJECT.get(subject);
    expect(def).toBeDefined();
    const r = def?.safeParse(envelopeFor(subject, SAMPLES[subject]));
    expect(r && !r.success ? r.error.issues : []).toEqual([]);
    expect(r?.success).toBe(true);
  });
});

describe("Phase 3 negatives", () => {
  it("TicketCreado refuses a number that is not TK-YYYY-NNNN", () => {
    const payload = { ...sample(TicketCreado.subject), number: "T-1" };
    expect(TicketCreado.safeParse(envelopeFor(TicketCreado.subject, payload)).success).toBe(false);
  });

  it("SlaIncumplido requires contractId", () => {
    const { contractId: _contractId, ...payload } = sample(SlaIncumplido.subject);
    expect(SlaIncumplido.safeParse(envelopeFor(SlaIncumplido.subject, payload)).success).toBe(false);
  });

  it("ConteoEquiposMensual refuses period 2026-13", () => {
    const payload = { ...sample(ConteoEquiposMensual.subject), period: "2026-13" };
    expect(ConteoEquiposMensual.safeParse(envelopeFor(ConteoEquiposMensual.subject, payload)).success).toBe(false);
  });

  it("VisitaCheckin refuses a latitude of 91", () => {
    const payload = { ...sample(VisitaCheckin.subject), geo: { lat: 91, lng: -79.5199 } };
    expect(VisitaCheckin.safeParse(envelopeFor(VisitaCheckin.subject, payload)).success).toBe(false);
  });

  it("AlertaCritica refuses severity warning", () => {
    const payload = { ...sample(AlertaCritica.subject), severity: "warning" };
    expect(AlertaCritica.safeParse(envelopeFor(AlertaCritica.subject, payload)).success).toBe(false);
  });

  it("CuentaActualizada never carries credentials: temporaryPassword is stripped from contacts", () => {
    const contact = { contactId: T, name: "Ana Pérez", portalAccess: true, keycloakUserId: "kc-1", temporaryPassword: "Temporal-123" };
    const payload = { ...sample(CuentaActualizada.subject), contacts: [contact] };
    const parsed = CuentaActualizada.parse(envelopeFor(CuentaActualizada.subject, payload));
    expect(parsed.payload.contacts).toHaveLength(1);
    expect(parsed.payload.contacts[0]).not.toHaveProperty("temporaryPassword");
    expect(parsed.payload.contacts[0]).toEqual({ contactId: T, name: "Ana Pérez", portalAccess: true });
  });
});

describe("Phase 2 payloads still parse (additive optional fields only)", () => {
  it("VisitaConfirmada without any Phase-3 field", () => {
    const phase2 = { visitId: T, visitRequestId: A, leadId: A, at: "2026-11-10T13:00:00.000Z", durationMin: 120, technicianId: T, technicianName: "Técnico Vijor", address: ADDRESS };
    const r = VisitaConfirmada.safeParse(envelopeFor(VisitaConfirmada.subject, phase2));
    expect(r.success).toBe(true);
    expect(r.data?.payload).toEqual(phase2);
  });

  it("ContratoActivado without number, planName or sites", () => {
    const phase2 = { accountId: A, contractId: T, salesContractId: A, kind: "soporte", planCode: "negocio", users: 10, visitsIncluded: 2, slaPolicy: SLA, startAt: "2026-11-01T05:00:00.000Z", endAt: "2027-11-01T05:00:00.000Z", autoRenew: true, promoCode: "INSTALACION_GRATIS" };
    const r = ContratoActivado.safeParse(envelopeFor(ContratoActivado.subject, phase2));
    expect(r.success).toBe(true);
    expect(r.data?.payload).toEqual(phase2);
  });

  it("the Phase-3 optional fields survive parsing", () => {
    const parsed = ContratoActivado.parse(envelopeFor(ContratoActivado.subject, SAMPLES[ContratoActivado.subject]));
    expect(parsed.payload).toMatchObject({ number: "CTR-2026-0007", planName: "Internet 100 Mbps", sites: ["Sede principal"] });
    const visit = VisitaConfirmada.parse(envelopeFor(VisitaConfirmada.subject, SAMPLES[VisitaConfirmada.subject]));
    expect(visit.payload).toMatchObject({ kind: "soporte", ticketNumber: "TK-2026-0042", billableExtra: false });
  });
});
