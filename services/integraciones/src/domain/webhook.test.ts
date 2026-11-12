import { describe, expect, it } from "vitest";

import { NETOPS_EVENT_TYPES, normalizeAccessAction, normalizeKind, parseDelivery } from "./webhook.js";

const NOW = new Date("2026-11-10T15:00:00Z");
const ACCOUNT = "0192f000-0000-7000-8000-000000000001";
const SITE = "0192f000-0000-7000-8000-000000000002";
const AT = "2026-11-10T14:00:00Z";

const VALID: Record<string, Record<string, unknown>> = {
  "ticket.requested": {
    id: "nt-1",
    customerExternalId: ACCOUNT,
    siteExternalId: SITE,
    kind: "device_alert",
    severity: "critical",
    title: "Servidor sin respuesta",
    detail: "SRV01 no responde desde las 9:00",
    startedAt: AT,
    links: [{ label: "Ver en NetOps", url: "https://netops.example.test/i/1" }],
  },
  "ticket.updated": { id: "nt-1", at: AT, note: "Técnico revisando", status: "acknowledged" },
  "incident.resolved": { id: "nt-1", resolvedAt: AT, durationMin: 42, cause: "Corte eléctrico", rfoUrl: "https://netops.example.test/rfo/1" },
  "usage.monthly": { customerExternalId: ACCOUNT, period: "2026-10", devicesCounted: 12, usersCounted: 30, servers: 2 },
  "access.recorded": { customerExternalId: ACCOUNT, at: AT, technician: "tec-7", device: "PC-CAJA", action: "remote_session" },
  "carrier.claim.updated": { customerExternalId: ACCOUNT, siteExternalId: SITE, claimNumber: "R-123", creditRequested: true, ticketId: "nt-1" },
  "monitoring.status": {
    sources: [{ kind: "rmm", mode: "real" }],
    unmonitoredSites: [SITE],
    controls: [{ key: "backup.cloud", active: true, real: true, since: AT }],
    reportedAt: AT,
  },
  "report.published": { customerExternalId: ACCOUNT, period: "2026-10", url: "https://netops.example.test/r/1", publishedAt: AT },
};
const body = (type: string, data: unknown, extra: Record<string, unknown> = {}) => ({ type, version: 1, occurredAt: AT, data, ...extra });
const issues = (r: ReturnType<typeof parseDelivery>) => (r.kind === "invalido" ? r.issues.join(" | ") : `kind=${r.kind}`);

describe("parseDelivery (CONTRACT §6.2)", () => {
  it.each(NETOPS_EVENT_TYPES)("%s valid → ok", (type) => {
    const r = parseDelivery(type, body(type, VALID[type]), NOW);
    expect(r.kind).toBe("ok");
    if (r.kind === "ok") expect(r.event.type).toBe(type);
  });

  it("knows exactly the 8 v1 types", () => {
    expect(NETOPS_EVENT_TYPES).toHaveLength(8);
  });

  it("unknown type or version 2 → ignorado", () => {
    expect(parseDelivery("ticket.created", body("ticket.created", {}), NOW)).toEqual({ kind: "ignorado" });
    expect(parseDelivery("ticket.requested", { ...body("ticket.requested", VALID["ticket.requested"]), version: 2 }, NOW)).toEqual({ kind: "ignorado" });
  });

  it("header/body type mismatch → invalido", () => {
    expect(issues(parseDelivery("ticket.updated", body("ticket.requested", VALID["ticket.requested"]), NOW))).toContain("no coincide");
  });

  it("a body that is not an object or has no type → invalido", () => {
    expect(parseDelivery("x", "texto", NOW).kind).toBe("invalido");
    expect(parseDelivery("x", [1], NOW).kind).toBe("invalido");
    expect(parseDelivery("x", null, NOW).kind).toBe("invalido");
    expect(parseDelivery(undefined, { version: 1 }, NOW).kind).toBe("invalido");
  });

  it("without the header the body type is used", () => {
    expect(parseDelivery(undefined, body("ticket.updated", VALID["ticket.updated"]), NOW).kind).toBe("ok");
  });

  it("missing occurredAt → invalido", () => {
    const { occurredAt: _o, ...rest } = body("ticket.updated", VALID["ticket.updated"]);
    expect(issues(parseDelivery("ticket.updated", rest, NOW))).toContain("occurredAt");
  });

  it.each([
    ["missing customerExternalId", "usage.monthly", { ...VALID["usage.monthly"], customerExternalId: undefined }, "customerExternalId"],
    ["severity urgent", "ticket.requested", { ...VALID["ticket.requested"], severity: "urgent" }, "severity"],
    [
      "11 links",
      "ticket.requested",
      { ...VALID["ticket.requested"], links: Array.from({ length: 11 }, (_, i) => ({ label: `l${i}`, url: "https://x.test" })) },
      "links",
    ],
    ["period 2026-13", "usage.monthly", { ...VALID["usage.monthly"], period: "2026-13" }, "period"],
    ["blank kind", "ticket.requested", { ...VALID["ticket.requested"], kind: "   " }, "kind"],
    ["ticket.updated without note", "ticket.updated", { id: "nt-1", at: AT }, "note"],
    ["negative usersCounted", "usage.monthly", { ...VALID["usage.monthly"], usersCounted: -1 }, "usersCounted"],
  ])("%s → invalido", (_name, type, data, path) => {
    expect(issues(parseDelivery(type, body(type, data), NOW))).toContain(path);
  });

  it("a usage period older than 24 months or 2 months ahead → periodo_fuera_de_rango", () => {
    expect(issues(parseDelivery("usage.monthly", body("usage.monthly", { ...VALID["usage.monthly"], period: "2024-09" }), NOW))).toContain(
      "periodo_fuera_de_rango",
    );
    expect(issues(parseDelivery("report.published", body("report.published", { ...VALID["report.published"], period: "2027-01" }), NOW))).toContain(
      "periodo_fuera_de_rango",
    );
    expect(parseDelivery("usage.monthly", body("usage.monthly", { ...VALID["usage.monthly"], period: "2026-12" }), NOW).kind).toBe("ok");
  });
});

describe("normalizeKind (§3.2)", () => {
  it.each([
    ["link_down", "link_down"],
    ["link.down", "link_down"],
    ["enlace_caido", "link_down"],
    ["LINK_DOWN", "link_down"],
    ["device_alert", "device_alert"],
    ["alert", "device_alert"],
    ["backup_failed", "backup_failed"],
    ["config_backup_failed", "config_backup_failed"],
    ["security_alert", "security_alert"],
    ["Security", "security_alert"],
    ["disk_full", "other"],
    ["   ", null],
  ])("%s → %s", (raw, kind) => {
    expect(normalizeKind(raw)).toBe(kind);
  });
});

describe("normalizeAccessAction (§3.2)", () => {
  it.each([
    ["remote_session", "sesion_remota"],
    ["sesion_remota", "sesion_remota"],
    ["Session", "sesion_remota"],
    ["command", "comando"],
    ["comando", "comando"],
    ["script", "script"],
    ["ssh", "otro"],
  ])("%s → %s", (raw, action) => {
    expect(normalizeAccessAction(raw)).toBe(action);
  });
});
