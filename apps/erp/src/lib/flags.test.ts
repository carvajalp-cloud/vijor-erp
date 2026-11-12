import { describe, expect, it } from "vitest";

import {
  BILLING_UNAVAILABLE,
  type ControlsView,
  LOCK_GRAPH,
  LOCK_NETOPS_BILLING,
  LOCK_NETOPS_CONTROL,
  LOCK_NETOPS_SIMULATED,
  LOCK_NETOPS_SITES,
  LOCK_NETOPS_STALE,
  LOCK_PAC,
  LOCK_REPORTE,
  LOCK_REPORTE_OFF,
  type LockStatuses,
  NETOPS_CONTROL_LABEL,
  NETOPS_FLAG_CONTROLS,
  NETOPS_UNAVAILABLE,
  NO_CONTROL,
  NO_CONTROL_FLAGS,
  REPORTES_UNAVAILABLE,
  type ReportLockStatuses,
  flagOnRefusal,
  isNetopsFlag,
  lockReason,
  lockSources,
  netopsLock,
  reportLock,
} from "./flags";

/** Phase 8 (CONTRACT §6.12, §16 apps/erp, critique M2): netopsLock (T-NL), reportLock with NetOps and the re-check. */

const ALL_KEYS = Object.keys(NETOPS_CONTROL_LABEL);

function controls(x: Partial<ControlsView> = {}, active: readonly string[] = ALL_KEYS, real = true): ControlsView {
  return {
    mode: "real",
    envName: "prod",
    source: "webhook",
    reportedAt: "2026-11-10T12:00:00.000Z",
    stale: false,
    controls: active.map((key) => ({ key, label: NETOPS_CONTROL_LABEL[key] ?? key, active: true, real, since: "2026-11-01T00:00:00.000Z" })),
    unmonitoredInternetSites: 0,
    sources: [{ kind: "rmm", mode: "real" }],
    ...x,
  };
}
const billingOn = { countedUsersBilling: true };

describe("NETOPS_FLAG_CONTROLS (§6.12, §10)", () => {
  it("lists the six NetOps promises with their control keys", () => {
    expect(NETOPS_FLAG_CONTROLS).toEqual({
      monitoreo_antivirus: ["endpoint.antivirus"],
      respaldo_nube: ["backup.cloud"],
      respaldo_probado_mensual: ["backup.cloud", "backup.restore_test"],
      internet_lo_resolvemos: ["link.monitoring", "link.carrier_claims", "customer.notices"],
      confidencialidad_bitacora: ["audit.remote_access"],
      usuario_adicional_automatico: ["usage.monthly_count"],
    });
    expect(ALL_KEYS).toHaveLength(9);
    expect(isNetopsFlag("respaldo_nube")).toBe(true);
    expect(isNetopsFlag("reporte_mensual")).toBe(false);
    expect(isNetopsFlag("toString")).toBe(false);
    expect(NO_CONTROL_FLAGS).toEqual(["mfa_cuentas"]);
  });
});

describe("netopsLock (T-NL, 9 rows)", () => {
  it("1 · a flag outside the map is never locked by NetOps", () => {
    expect(netopsLock("reporte_mensual", null, null)).toBeNull();
    expect(netopsLock("cobro_automatico", controls({ mode: "simulated" }), null)).toBeNull();
  });

  it("2 · /controls failing → NETOPS_UNAVAILABLE", () => {
    for (const f of Object.keys(NETOPS_FLAG_CONTROLS)) expect(netopsLock(f, null, billingOn)).toBe(NETOPS_UNAVAILABLE);
  });

  it("3 · outside dev/test a simulated integration → LOCK_NETOPS_SIMULATED", () => {
    for (const envName of ["staging", "prod"]) {
      expect(netopsLock("respaldo_nube", controls({ envName, mode: "simulated" }), billingOn)).toBe(LOCK_NETOPS_SIMULATED);
    }
    // the simulated check comes before staleness
    expect(netopsLock("respaldo_nube", controls({ mode: "simulated", stale: true }), billingOn)).toBe(LOCK_NETOPS_SIMULATED);
  });

  it("4 · a stale report (no report at all included) → LOCK_NETOPS_STALE, in every environment", () => {
    expect(netopsLock("monitoreo_antivirus", controls({ stale: true }), billingOn)).toBe(LOCK_NETOPS_STALE);
    expect(netopsLock("monitoreo_antivirus", controls({ envName: "dev", mode: "simulated", source: null, reportedAt: null, stale: true, controls: [] }), billingOn)).toBe(LOCK_NETOPS_STALE);
  });

  it("5 · a required control missing, inactive or (outside dev/test) not real → LOCK_NETOPS_CONTROL with its labels", () => {
    expect(netopsLock("respaldo_probado_mensual", controls({}, ["backup.cloud"]), billingOn)).toBe(`${LOCK_NETOPS_CONTROL}: Prueba mensual de restauración`);
    const inactive = controls();
    inactive.controls = inactive.controls.map((c) => (c.key === "audit.remote_access" ? { ...c, active: false } : c));
    expect(netopsLock("confidencialidad_bitacora", inactive, billingOn)).toBe(`${LOCK_NETOPS_CONTROL}: Bitácora de accesos remotos`);
    expect(netopsLock("internet_lo_resolvemos", controls({}, ALL_KEYS, false), billingOn)).toBe(
      `${LOCK_NETOPS_CONTROL}: Monitoreo de los enlaces, Reclamo al operador, Avisos técnicos al cliente`,
    );
    // a label sent by NetOps wins; an unknown key keeps the key
    const custom = controls({}, []);
    custom.controls = [{ key: "endpoint.antivirus", label: "Antivirus (NetOps)", active: false, real: true }];
    expect(netopsLock("monitoreo_antivirus", custom, billingOn)).toBe(`${LOCK_NETOPS_CONTROL}: Antivirus (NetOps)`);
    // in dev/test an inactive control still locks (the simulator must report it active)
    expect(netopsLock("respaldo_nube", controls({ envName: "dev", mode: "simulated", source: "simulador" }, ["usage.monthly_count"], false), billingOn)).toBe(
      `${LOCK_NETOPS_CONTROL}: Respaldos en la nube vigilados`,
    );
  });

  it("6 · internet_lo_resolvemos with Conecta sites NetOps does not monitor → LOCK_NETOPS_SITES", () => {
    expect(netopsLock("internet_lo_resolvemos", controls({ unmonitoredInternetSites: 2 }), billingOn)).toBe(LOCK_NETOPS_SITES);
    // other flags ignore the sites
    expect(netopsLock("respaldo_nube", controls({ unmonitoredInternetSites: 2 }), billingOn)).toBeNull();
  });

  it("7 · usuario_adicional_automatico without counted-users billing → LOCK_NETOPS_BILLING", () => {
    expect(netopsLock("usuario_adicional_automatico", controls(), null)).toBe(LOCK_NETOPS_BILLING);
    expect(netopsLock("usuario_adicional_automatico", controls(), { countedUsersBilling: false })).toBe(LOCK_NETOPS_BILLING);
    expect(netopsLock("usuario_adicional_automatico", controls(), billingOn)).toBeNull();
    // other flags do not read billing
    expect(netopsLock("respaldo_nube", controls(), null)).toBeNull();
  });

  it("8 · dev/test with the simulator's controls active (not real) unlocks", () => {
    for (const envName of ["dev", "test"]) {
      const sim = controls({ envName, mode: "simulated", source: "simulador" }, ALL_KEYS, false);
      for (const f of Object.keys(NETOPS_FLAG_CONTROLS)) expect(netopsLock(f, sim, billingOn)).toBeNull();
    }
  });

  it("9 · production, real mode, fresh report, every control real and active → null", () => {
    for (const f of Object.keys(NETOPS_FLAG_CONTROLS)) expect(netopsLock(f, controls(), billingOn)).toBeNull();
  });
});

describe("reportLock with Vijor NetOps (Phase 5 rows + §6.12)", () => {
  const all = (
    x: Partial<{ envName: string; reportsEnabled: boolean; storageOk: boolean; gotenbergOk: boolean; whatsappMode: string; emailMode: string }> = {},
    netops: ControlsView | null = controls(),
  ): ReportLockStatuses => ({
    reportes: { envName: x.envName ?? "prod", reportsEnabled: x.reportsEnabled ?? true, storageOk: x.storageOk ?? true, gotenbergOk: x.gotenbergOk ?? true },
    notificaciones: { whatsappMode: x.whatsappMode ?? "real", emailMode: x.emailMode ?? "real" },
    netops,
  });

  it("any status failing → REPORTES_UNAVAILABLE", () => {
    expect(reportLock("reporte_mensual", { ...all(), reportes: null })).toBe(REPORTES_UNAVAILABLE);
    expect(reportLock("reporte_mensual", { ...all(), notificaciones: null })).toBe(REPORTES_UNAVAILABLE);
    expect(reportLock("reporte_mensual", all({}, null))).toBe(REPORTES_UNAVAILABLE);
  });

  it("dev/test unlocks even with simulated channels and a simulated NetOps", () => {
    for (const envName of ["dev", "test"]) {
      expect(reportLock("reporte_mensual", all({ envName, whatsappMode: "simulated", emailMode: "simulated", reportsEnabled: false }, controls({ mode: "simulated", stale: true }, [])))).toBeNull();
    }
  });

  it("reports off or storage/Gotenberg down → LOCK_REPORTE_OFF", () => {
    expect(reportLock("reporte_mensual", all({ reportsEnabled: false }))).toBe(LOCK_REPORTE_OFF);
    expect(reportLock("reporte_mensual", all({ storageOk: false }))).toBe(LOCK_REPORTE_OFF);
    expect(reportLock("reporte_mensual", all({ gotenbergOk: false }))).toBe(LOCK_REPORTE_OFF);
  });

  it("WhatsApp, e-mail, NetOps real mode and a real, active, fresh technical report are all needed → else LOCK_REPORTE", () => {
    expect(LOCK_REPORTE).toBe("Requiere WhatsApp, correo e informe técnico de Vijor NetOps reales");
    expect(reportLock("reporte_mensual", all({ whatsappMode: "simulated" }))).toBe(LOCK_REPORTE);
    expect(reportLock("reporte_mensual", all({ emailMode: "simulated" }))).toBe(LOCK_REPORTE);
    expect(reportLock("reporte_mensual", all({}, controls({ mode: "simulated" })))).toBe(LOCK_REPORTE);
    expect(reportLock("reporte_mensual", all({}, controls({ stale: true })))).toBe(LOCK_REPORTE);
    expect(reportLock("reporte_mensual", all({}, controls({}, ["backup.cloud"])))).toBe(LOCK_REPORTE);
    expect(reportLock("reporte_mensual", all({}, controls({}, ALL_KEYS, false)))).toBe(LOCK_REPORTE);
    const inactive = controls();
    inactive.controls = inactive.controls.map((c) => (c.key === "report.technical_monthly" ? { ...c, active: false } : c));
    expect(reportLock("reporte_mensual", all({}, inactive))).toBe(LOCK_REPORTE);
  });

  it("everything real and on → null; other flags are never locked by reports", () => {
    expect(reportLock("reporte_mensual", all())).toBeNull();
    expect(reportLock("m365_administrado", { reportes: null, notificaciones: null, netops: null })).toBeNull();
    expect(reportLock("respaldo_nube", { reportes: null, notificaciones: null, netops: null })).toBeNull();
  });
});

describe("lock order and the server-action re-check (§6.12)", () => {
  const prodBilling = { envName: "prod", billingEnabled: true, paymentsMode: "real", pacMode: "real", gateways: ["tarjeta", "ach"], countedUsersBilling: true };
  const none: LockStatuses = { clientes: null, facturacion: null, controls: null, reportes: null, notificaciones: null };
  const ok: LockStatuses = {
    clientes: { envName: "prod", graphMode: "real", portalMfa: true },
    facturacion: prodBilling,
    controls: controls(),
    reportes: { envName: "prod", reportsEnabled: true, storageOk: true, gotenbergOk: true },
    notificaciones: { whatsappMode: "real", emailMode: "real" },
  };

  it("lockReason: no-control → mfa → netops → billing → graph ?? report", () => {
    expect(lockReason("mfa_cuentas", ok)).toBe(NO_CONTROL);
    expect(lockReason("respaldo_nube", none)).toBe(NETOPS_UNAVAILABLE);
    expect(lockReason("respaldo_nube", { ...ok, controls: controls({ mode: "simulated" }) })).toBe(LOCK_NETOPS_SIMULATED);
    // usuario_adicional_automatico: the NetOps control first, then counted-users billing
    expect(lockReason("usuario_adicional_automatico", { ...ok, controls: controls({ stale: true }) })).toBe(LOCK_NETOPS_STALE);
    expect(lockReason("usuario_adicional_automatico", { ...ok, facturacion: { ...prodBilling, countedUsersBilling: false } })).toBe(LOCK_NETOPS_BILLING);
    expect(lockReason("combo_10", { ...ok, facturacion: { ...prodBilling, pacMode: "simulated" } })).toBe(LOCK_PAC);
    expect(lockReason("m365_administrado", { ...ok, clientes: null })).toBe(LOCK_GRAPH);
    expect(lockReason("reporte_mensual", { ...ok, controls: controls({}, ["backup.cloud"]) })).toBe(LOCK_REPORTE);
    for (const f of [...Object.keys(NETOPS_FLAG_CONTROLS), "reporte_mensual", "combo_10", "m365_administrado", "precios_planes"]) {
      expect(lockReason(f, ok)).toBeNull();
    }
  });

  it("flagOnRefusal refuses ON with the same text the catalogue shows (+ what could not be confirmed)", () => {
    const sim: LockStatuses = { ...ok, controls: controls({ mode: "simulated" }) };
    for (const f of Object.keys(NETOPS_FLAG_CONTROLS)) {
      const reason = lockReason(f, sim);
      expect(reason).toBe(LOCK_NETOPS_SIMULATED);
      expect(flagOnRefusal(f, sim)).toBe(`${reason}.`);
    }
    expect(flagOnRefusal("confidencialidad_bitacora", none)).toBe(`${NETOPS_UNAVAILABLE}: no pudimos confirmar los controles de Vijor NetOps.`);
    expect(flagOnRefusal("cobro_automatico", none)).toBe(`${BILLING_UNAVAILABLE}: no pudimos confirmar el modo de la facturación.`);
    expect(flagOnRefusal("reporte_mensual", none)).toBe(`${REPORTES_UNAVAILABLE}: no pudimos confirmar el estado de los reportes.`);
    expect(flagOnRefusal("mfa_cuentas", ok)).toBe(`${NO_CONTROL}.`);
    expect(flagOnRefusal("respaldo_nube", ok)).toBeNull();
    expect(flagOnRefusal("precios_planes", none)).toBeNull();
  });

  it("lockSources: the action fetches only what the flag's locks read", () => {
    expect(lockSources("respaldo_nube")).toEqual({ clientes: false, facturacion: false, controls: true, reports: false });
    expect(lockSources("usuario_adicional_automatico")).toEqual({ clientes: false, facturacion: true, controls: true, reports: false });
    expect(lockSources("reporte_mensual")).toEqual({ clientes: false, facturacion: false, controls: true, reports: true });
    expect(lockSources("cobro_automatico")).toEqual({ clientes: false, facturacion: true, controls: false, reports: false });
    expect(lockSources("m365_administrado")).toEqual({ clientes: true, facturacion: false, controls: false, reports: false });
    expect(lockSources("mfa_cuentas")).toEqual({ clientes: true, facturacion: false, controls: false, reports: false });
    expect(lockSources("precios_planes")).toEqual({ clientes: false, facturacion: false, controls: false, reports: false });
    // with only the fetched statuses the decision equals the full one (the flag's locks never read the others)
    for (const f of [...Object.keys(NETOPS_FLAG_CONTROLS), "reporte_mensual", "cobro_automatico", "m365_administrado"]) {
      const src = lockSources(f);
      const partial: LockStatuses = {
        clientes: src.clientes ? ok.clientes : null,
        facturacion: src.facturacion ? ok.facturacion : null,
        controls: src.controls ? ok.controls : null,
        reportes: src.reports ? ok.reportes : null,
        notificaciones: src.reports ? ok.notificaciones : null,
      };
      expect(lockReason(f, partial)).toBe(lockReason(f, ok));
    }
  });
});
