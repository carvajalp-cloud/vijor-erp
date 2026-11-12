import { describe, expect, it } from "vitest";

import { type AccessApp, type AccessRow, actorText, appSuffix, resourceText, sentence } from "./bitacora";

const row = (over: Partial<AccessRow> = {}): AccessRow => ({
  source: "consulta",
  actor: { kind: "staff", name: "Ana Pérez", app: "erp" },
  resource: "ticket",
  resourceLabel: "TK-2026-0012",
  action: "consulta",
  detail: {},
  ...over,
});

describe("bitácora sentences (CONTRACT §12.1)", () => {
  it("writes the contract's example verbatim", () => {
    expect(sentence(row())).toBe("Ana Pérez (Vijor Networks) consultó el ticket TK-2026-0012 desde el sistema interno.");
  });

  it.each([
    ["staff", "Ana Pérez", "Ana Pérez (Vijor Networks)"],
    ["staff", null, "Nuestro equipo (Vijor Networks)"],
    ["cliente", "Luis Gómez", "Luis Gómez"],
    ["cliente", null, "Una persona de tu equipo"],
    ["sistema", "Enlace de descarga", "Sistema de Vijor Networks"],
  ] as const)("actor %s %j → %s", (kind, name, expected) => {
    expect(actorText({ kind, name, app: "api" })).toBe(expected);
  });

  it.each([
    ["erp", " desde el sistema interno"],
    ["tecnico", " desde la app de técnicos"],
    ["portal", " desde el portal"],
    ["api", ""],
  ] as const)("app suffix %s", (app: AccessApp, expected) => {
    expect(appSuffix(app)).toBe(expected);
  });

  it.each([
    ["cuenta", null, "los datos de tu cuenta"],
    ["contratos", null, "tus contratos"],
    ["tickets", null, "tus tickets"],
    ["ticket", "TK-1", "el ticket TK-1"],
    ["ticket", null, "un ticket"],
    ["equipos", null, "tu inventario de equipos"],
    ["visitas", null, "tus visitas"],
    ["facturas", null, "tus facturas"],
    ["factura", "FAC-2026-000001", "la factura FAC-2026-000001"],
    ["factura", null, "una factura"],
    ["nota_credito", "NC-2026-000001", "la nota de crédito NC-2026-000001"],
    ["nota_credito", null, "una nota de crédito"],
    ["medio_pago", null, "tu medio de pago"],
    ["monitoreo", null, "el monitoreo de tus equipos"],
    ["respaldos", null, "el estado de tus respaldos"],
    ["microsoft_365", null, "tus usuarios de Microsoft 365"],
    ["reportes", null, "tus reportes mensuales"],
    ["reporte", "octubre de 2026", "el reporte de octubre de 2026"],
    ["reporte", null, "un reporte mensual"],
    ["bitacora", null, "esta bitácora"],
    ["mensajes", null, "tus mensajes de WhatsApp y correo"],
    ["visita", "TK-9", "la visita TK-9"],
    ["visita", null, "una visita"],
    ["sla", null, "los tiempos de atención de tus tickets"],
    ["desconocido", null, "tu información"],
  ])("resource %s (%j) → %s", (resource, label, expected) => {
    expect(resourceText(resource, label)).toBe(expected);
  });

  it.each([
    ["consulta", "consultó"],
    ["descarga", "descargó"],
    ["cambio", "modificó"],
  ] as const)("verb %s", (action, verb) => {
    expect(sentence(row({ action, actor: { kind: "cliente", name: "Luis", app: "portal" }, resource: "facturas", resourceLabel: null }))).toBe(
      `Luis ${verb} tus facturas desde el portal.`,
    );
  });

  it("the tokenized report link (sistema) has its own sentence", () => {
    const link = row({ actor: { kind: "sistema", name: "Enlace de descarga", app: "api" }, resource: "reporte", resourceLabel: "octubre de 2026", action: "descarga" });
    expect(sentence(link)).toBe("Se descargó el reporte de octubre de 2026 con el enlace enviado por WhatsApp o correo.");
    expect(sentence({ ...link, resourceLabel: null })).toBe("Se descargó el reporte con el enlace enviado por WhatsApp o correo.");
  });

  it.each([
    ["sesion_remota", "Técnico Demo (Vijor Networks) abrió una sesión remota en PC-01."],
    ["comando", "Técnico Demo (Vijor Networks) ejecutó un comando en PC-01."],
    ["script", "Técnico Demo (Vijor Networks) ejecutó un script en PC-01."],
    ["otro", "Técnico Demo (Vijor Networks) hizo una acción remota en PC-01."],
  ])("remote session %s", (action, expected) => {
    expect(sentence(row({ source: "sesion_remota", actor: { kind: "staff", name: "Técnico Demo", app: "api" }, resource: "equipos", resourceLabel: "PC-01", detail: { hostname: "PC-01", action } }))).toBe(expected);
  });

  it("remote session without a hostname names the label or 'uno de tus equipos'", () => {
    const r = row({ source: "sesion_remota", actor: { kind: "staff", name: "T", app: "api" }, resource: "equipos", resourceLabel: null, detail: {} });
    expect(sentence(r)).toBe("T (Vijor Networks) abrió una sesión remota en uno de tus equipos.");
  });

  it("a NetOps remote action ('otro') names the NetOps device from detail.hostname even with no resource id or label", () => {
    const r = row({ source: "sesion_remota", actor: { kind: "staff", name: "Técnico Demo", app: "api" }, resource: "equipos", resourceLabel: null, action: "cambio", detail: { hostname: "SRV-NETOPS-01", action: "otro" } });
    expect(sentence(r)).toBe("Técnico Demo (Vijor Networks) hizo una acción remota en SRV-NETOPS-01.");
  });

  it("an unknown remote action falls back to the remote-session sentence", () => {
    const r = row({ source: "sesion_remota", actor: { kind: "staff", name: "T", app: "api" }, resource: "equipos", resourceLabel: "PC-01", detail: { hostname: "PC-01", action: "desconocida" } });
    expect(sentence(r)).toBe("T (Vijor Networks) abrió una sesión remota en PC-01.");
  });

  it("remote session without a technician name uses the username reportes sends as actor.name", () => {
    const r = row({ source: "sesion_remota", actor: { kind: "staff", name: "tecnico1", app: "api" }, resource: "equipos", resourceLabel: "PC-01", action: "cambio", detail: { hostname: "PC-01", action: "comando" } });
    expect(sentence(r)).toBe("tecnico1 (Vijor Networks) ejecutó un comando en PC-01.");
  });

  it("Microsoft 365 failed change with errorCode and an unnamed customer", () => {
    const r = row({ source: "m365", actor: { kind: "cliente", name: null, app: "portal" }, resource: "microsoft_365", resourceLabel: "ana@x.com", action: "cambio", detail: { action: "baja", status: "fallido", upn: "ana@x.com", errorCode: "m365_error" } });
    expect(sentence(r)).toBe("Una persona de tu equipo dio de baja a ana@x.com en Microsoft 365 (no se completó).");
  });

  it("Microsoft 365 alta, baja and a failed change", () => {
    const base = row({ source: "m365", actor: { kind: "cliente", name: "Luis", app: "portal" }, resource: "microsoft_365", resourceLabel: "ana@x.com", action: "cambio" });
    expect(sentence({ ...base, detail: { action: "alta", status: "aplicado", upn: "ana@x.com" } })).toBe("Luis dio de alta a ana@x.com en Microsoft 365.");
    expect(sentence({ ...base, detail: { action: "baja", status: "aplicado", upn: "ana@x.com" } })).toBe("Luis dio de baja a ana@x.com en Microsoft 365.");
    expect(sentence({ ...base, detail: { action: "alta", status: "fallido", upn: "ana@x.com" } })).toBe("Luis dio de alta a ana@x.com en Microsoft 365 (no se completó).");
    expect(sentence({ ...base, actor: { kind: "staff", name: "Ana", app: "erp" }, detail: { action: "baja", status: "aplicado" } })).toBe(
      "Ana (Vijor Networks) dio de baja a ana@x.com en Microsoft 365.",
    );
  });

  it("portal sign-in", () => {
    expect(sentence(row({ source: "portal_login", actor: { kind: "cliente", name: "Luis", app: "portal" }, resource: "cuenta", resourceLabel: null }))).toBe("Luis entró al portal.");
  });
});
