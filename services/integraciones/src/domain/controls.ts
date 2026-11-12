/**
 * CONTRACT §3.5 / §6.6: the controls NetOps reports (webhook `monitoring.status`, real-mode poll or the dev
 * simulator) and the view the ERP locks read (`GET /api/v1/controls`, apps/erp `netopsLock`).
 */
export const CONTROL_KEYS = [
  { key: "endpoint.antivirus", label: "Monitoreo de antivirus en los equipos" },
  { key: "backup.cloud", label: "Respaldos en la nube vigilados" },
  { key: "backup.restore_test", label: "Prueba mensual de restauración" },
  { key: "link.monitoring", label: "Monitoreo de los enlaces" },
  { key: "link.carrier_claims", label: "Reclamo al operador" },
  { key: "customer.notices", label: "Avisos técnicos al cliente" },
  { key: "audit.remote_access", label: "Bitácora de accesos remotos" },
  { key: "usage.monthly_count", label: "Conteo mensual de usuarios" },
  { key: "report.technical_monthly", label: "Informe técnico mensual" },
] as const;

export type ControlKey = (typeof CONTROL_KEYS)[number]["key"];
export type ControlsSource = "webhook" | "poll" | "simulador";

export interface ReportedControl {
  key: string;
  active: boolean;
  real: boolean;
  since: string | null;
}

export interface ControlsRow {
  source: ControlsSource;
  controls: ReportedControl[];
  sources: { kind: string; mode: "real" | "simulated" }[];
  unmonitoredSiteIds: string[];
  reportedAt: Date;
}

export interface ControlsView {
  mode: "simulated" | "real";
  envName: string;
  source: ControlsSource | null;
  reportedAt: string | null;
  stale: boolean;
  controls: { key: string; label: string; active: boolean; real: boolean; since: string | null }[];
  unmonitoredInternetSites: number;
  sources: { kind: string; mode: "real" | "simulated" }[];
}

const LABELS = new Map<string, string>(CONTROL_KEYS.map((c) => [c.key, c.label]));
const ORDER = new Map<string, number>(CONTROL_KEYS.map((c, i) => [c.key, i]));

export function controlLabel(key: string): string {
  return LABELS.get(key) ?? key;
}

/** The body controls as stored: duplicate keys → the last wins; the simulator never reports a control as real. */
export function normalizeControls(
  controls: readonly { key: string; active: boolean; real?: boolean | undefined; since?: string | undefined | null }[],
  source: ControlsSource,
): ReportedControl[] {
  const byKey = new Map<string, ReportedControl>();
  for (const c of controls) {
    byKey.delete(c.key);
    byKey.set(c.key, { key: c.key, active: c.active, real: source === "simulador" ? false : c.real === true, since: c.since ?? null });
  }
  return [...byKey.values()].sort((a, b) => {
    const oa = ORDER.get(a.key) ?? Number.MAX_SAFE_INTEGER;
    const ob = ORDER.get(b.key) ?? Number.MAX_SAFE_INTEGER;
    return oa !== ob ? oa - ob : a.key.localeCompare(b.key);
  });
}

export function controlsView(
  row: ControlsRow | null,
  opts: { mode: "simulated" | "real"; envName: string; now: Date; staleHours: number },
): ControlsView {
  const base = { mode: opts.mode, envName: opts.envName };
  if (!row) return { ...base, source: null, reportedAt: null, stale: true, controls: [], unmonitoredInternetSites: 0, sources: [] };
  const stale = opts.now.getTime() - row.reportedAt.getTime() > opts.staleHours * 3_600_000;
  return {
    ...base,
    source: row.source,
    reportedAt: row.reportedAt.toISOString(),
    stale,
    controls: normalizeControls(row.controls, row.source).map((c) => ({ ...c, label: controlLabel(c.key) })),
    unmonitoredInternetSites: row.unmonitoredSiteIds.length,
    sources: row.sources,
  };
}
