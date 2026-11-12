import { describe, expect, it } from "vitest";

import {
  NETOPS_SEVERITIES,
  NETOPS_SEVERITY_LABEL,
  NETOPS_TICKET_KINDS,
  netopsRequestBody,
  netopsResolutionCode,
  netopsRule,
  netopsTicketShape,
  netopsUpdateDecision,
} from "./netops.js";
import { TICKET_STATUSES } from "./ticket.js";

describe("netopsTicketShape (CONTRACT §6.8)", () => {
  it.each([
    ["link_down", "critical", "enlace", "critica"],
    ["link_down", "info", "enlace", "critica"],
    ["device_alert", "critical", "alerta_rmm", "alta"],
    ["device_alert", "high", "alerta_rmm", "alta"],
    ["backup_failed", "warning", "alerta_rmm", "media"],
    ["config_backup_failed", "info", "alerta_rmm", "baja"],
    ["security_alert", "critical", "alerta_rmm", "alta"],
    ["other", "warning", "alerta_rmm", "media"],
  ] as const)("%s/%s → %s %s", (kind, severity, ticketKind, priority) => {
    const s = netopsTicketShape({ kind, severity, title: "SRV-ARCHIVOS dejó de reportar", siteName: "Sede principal" });
    expect(s.kind).toBe(ticketKind);
    expect(s.priority).toBe(priority);
  });

  it("subjects: link with and without a site; other kinds 'Aviso técnico: <title>' clipped to 160", () => {
    expect(netopsTicketShape({ kind: "link_down", severity: "critical", title: "x", siteName: "Sede principal" }).subject).toBe("Internet caído en Sede principal");
    expect(netopsTicketShape({ kind: "link_down", severity: "critical", title: "x" }).subject).toBe("Internet caído");
    expect(netopsTicketShape({ kind: "device_alert", severity: "high", title: "Disco al 95 %" }).subject).toBe("Aviso técnico: Disco al 95 %");
    const long = netopsTicketShape({ kind: "other", severity: "warning", title: "a".repeat(200) }).subject;
    expect(long).toHaveLength(160);
    expect(long.endsWith("…")).toBe(true);
    expect(long.startsWith("Aviso técnico: aaa")).toBe(true);
  });

  it("a security alert is never an incidente_seguridad (A1: only the confirmation sets it)", () => {
    for (const severity of NETOPS_SEVERITIES) {
      expect(netopsTicketShape({ kind: "security_alert", severity, title: "Ransomware" }).kind).toBe("alerta_rmm");
    }
  });

  it("description = detail ?? title", () => {
    expect(netopsTicketShape({ kind: "backup_failed", severity: "warning", title: "Respaldo fallido", detail: "La tarea nocturna falló" }).description).toBe(
      "La tarea nocturna falló",
    );
    expect(netopsTicketShape({ kind: "backup_failed", severity: "warning", title: "Respaldo fallido" }).description).toBe("Respaldo fallido");
  });

  it("every NetOps kind maps to enlace or alerta_rmm", () => {
    for (const kind of NETOPS_TICKET_KINDS) {
      expect(["enlace", "alerta_rmm"]).toContain(netopsTicketShape({ kind, severity: "info", title: "t" }).kind);
    }
  });
});

describe("timeline text", () => {
  it("request body names the level in Spanish and marks simulated requests", () => {
    expect(netopsRequestBody({ severity: "critical", title: "SRV caído", simulated: false })).toBe("Vijor NetOps pidió atención (nivel crítico): SRV caído");
    expect(netopsRequestBody({ severity: "info", title: "x", simulated: true })).toBe("Vijor NetOps pidió atención (nivel informativo): x (simulado)");
    for (const s of NETOPS_SEVERITIES) expect(NETOPS_SEVERITY_LABEL[s]).toMatch(/^[a-zóí]+$/);
  });
});

describe("rule, resolution code, update decision", () => {
  it("classification rule", () => {
    expect(netopsRule("link_down", true)).toBe("netops:link_down");
    expect(netopsRule("device_alert", false)).toBe("netops:device_alert+sin_contrato");
  });

  it("resolution code: recuperado for enlace, alerta_resuelta otherwise", () => {
    expect(netopsResolutionCode("enlace")).toBe("recuperado");
    expect(netopsResolutionCode("alerta_rmm")).toBe("alerta_resuelta");
  });

  it.each([
    ["nuevo", "resuelto", "resolver"],
    ["asignado", "resuelto", "resolver"],
    ["en_proceso", "resuelto", "resolver"],
    ["esperando_cliente", "resuelto", "nota"],
    ["en_sitio", "resuelto", "nota"],
    ["resuelto", "resuelto", "nota"],
    ["cerrado", "resuelto", "nota"],
    ["nuevo", "nota", "nota"],
    ["en_proceso", "reclamo_operador", "nota"],
    ["cerrado", "nota", "nota"],
  ] as const)("%s + %s → %s", (status, action, expected) => {
    expect(netopsUpdateDecision(status, action)).toBe(expected);
  });

  it("closed or resolved tickets are never resolved again, whatever the action", () => {
    for (const status of TICKET_STATUSES.filter((s) => s === "resuelto" || s === "cerrado")) {
      for (const action of ["nota", "resuelto", "reclamo_operador"] as const) expect(netopsUpdateDecision(status, action)).toBe("nota");
    }
  });
});
