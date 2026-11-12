// Grafana dashboard checks (CONTRACT §10.3, §13.1.9): every metric a panel queries must exist (§4.4 kit built-ins,
// §10.1 catalogue, exporters), every datasource uid must be provisioned. Add a metric → add it here.
import { finding, isRecord, type Finding } from "./findings.js";

export const KNOWN_METRICS: ReadonlySet<string> = new Set<string>([
  // §4.4 kit built-ins (every service)
  "vijor_service_info",
  "vijor_db_up",
  "vijor_nats_up",
  "vijor_outbox_pending",
  "vijor_outbox_oldest_pending_age_seconds",
  "vijor_outbox_stuck",
  "vijor_webhook_inbox_unprocessed",
  "vijor_events_handled_total",
  "vijor_process_resident_memory_bytes",
  "vijor_nodejs_heap_used_bytes",
  "vijor_nodejs_heap_limit_bytes",
  "vijor_nodejs_eventloop_lag_p99_seconds",
  "vijor_process_start_time_seconds",
  "vijor_process_cpu_seconds_total",
  "vijor_metrics_collect_errors_total",
  // §10.1 mesa
  "vijor_mesa_last_sweep_timestamp_seconds",
  "vijor_mesa_sweep_interval_seconds",
  "vijor_mesa_sla_breaches",
  "vijor_mesa_tickets_open",
  "vijor_mesa_security_incidents_open",
  // facturacion
  "vijor_billing_last_sweep_timestamp_seconds",
  "vijor_billing_sweep_interval_seconds",
  "vijor_billing_enabled",
  "vijor_billing_invoices_awaiting_pac",
  "vijor_billing_charges_failed_24h",
  // reportes
  "vijor_reports_last_sweep_timestamp_seconds",
  "vijor_reports_sweep_interval_seconds",
  "vijor_reports_enabled",
  "vijor_reports_failed",
  "vijor_reports_pending",
  "vijor_reports_event_lag",
  // notificaciones
  "vijor_messages_failed_24h",
  "vijor_messages_queued_oldest_age_seconds",
  "vijor_ops_alerts_received_total",
  // integraciones (Phase 8, Vijor NetOps integration; CONTRACT §11)
  "vijor_integraciones_webhooks_total",
  "vijor_integraciones_signature_failures_total",
  "vijor_integraciones_deliveries_pending",
  "vijor_integraciones_customers_unsynced",
  "vijor_integraciones_controls_age_seconds",
  "vijor_integraciones_last_sweep_timestamp_seconds",
  // ops
  "vijor_backup_last_success_timestamp_seconds",
  "vijor_backup_last_failure_timestamp_seconds",
  "vijor_backup_last_set_bytes",
  "vijor_backup_last_duration_seconds",
  "vijor_backup_drill_last_success_timestamp_seconds",
  "vijor_backup_sets_complete",
  "vijor_backup_target_info",
  // nats-exporter
  "jetstream_stream_total_messages",
  "jetstream_stream_last_seq",
  "jetstream_consumer_num_pending",
  // node-exporter
  "node_filesystem_avail_bytes",
  "node_filesystem_size_bytes",
  "node_memory_MemAvailable_bytes",
  "node_memory_MemTotal_bytes",
  "node_load5",
  // uptime-kuma
  "monitor_status",
  "monitor_cert_days_remaining",
  // Prometheus
  "up",
  "ALERTS",
]);

/** PromQL functions, aggregations and keywords (never metric names). */
const KEYWORDS = new Set<string>(
  (
    "abs absent absent_over_time avg avg_over_time bool bottomk by ceil changes clamp clamp_max clamp_min count count_over_time " +
    "count_values day_of_month day_of_week day_of_year days_in_month delta deriv exp floor group group_left group_right " +
    "histogram_quantile holt_winters hour idelta ignoring increase inf irate label_join label_replace last_over_time ln log10 " +
    "log2 max max_over_time min min_over_time minute month nan offset on or and unless predict_linear present_over_time " +
    "quantile quantile_over_time rate resets round scalar sgn sort sort_desc sqrt stddev stddev_over_time stdvar " +
    "stdvar_over_time sum sum_over_time time timestamp topk vector without year limitk limit_ratio"
  ).split(" "),
);

/** Metric names an expression references (functions, keywords, labels, durations and Grafana variables excluded). */
export function metricsInExpr(expr: string): string[] {
  const text = expr
    .replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`[^`]*`/g, '""')
    .replace(/\{[^{}]*\}/g, "{}")
    .replace(/\[[^\]]*\]/g, "[]")
    .replace(/\b(by|without|on|ignoring|group_left|group_right)\s*\([^)]*\)/g, "$1 ()")
    .replace(/\blabel_values\(\s*([A-Za-z_:][A-Za-z0-9_:]*)\s*(?:\{\})?\s*,[^)]*\)/g, "label_values($1{})")
    .replace(/\blabel_values\(\s*[A-Za-z_][A-Za-z0-9_]*\s*\)/g, "")
    .replace(/\$\{[^}]*\}|\$[A-Za-z_][A-Za-z0-9_]*/g, " ");
  const found = new Set<string>();
  const re = /[A-Za-z_:][A-Za-z0-9_:]*/g;
  for (const m of text.matchAll(re)) {
    const start = m.index;
    const before = start > 0 ? text.charAt(start - 1) : "";
    if (/[A-Za-z0-9_.:]/.test(before)) continue; // inside a number (1e3) or a longer token
    const rest = text.slice(start + m[0].length);
    if (/^\s*\(/.test(rest)) continue; // function call
    if (KEYWORDS.has(m[0])) continue;
    found.add(m[0]);
  }
  return [...found].sort();
}

function dsUid(ds: unknown): string | undefined {
  if (typeof ds === "string") return ds;
  if (isRecord(ds) && typeof ds["uid"] === "string") return ds["uid"];
  return undefined;
}
function dsType(ds: unknown): string | undefined {
  return isRecord(ds) && typeof ds["type"] === "string" ? ds["type"] : undefined;
}

const BUILTIN_DS = new Set(["-- Grafana --", "-- Mixed --", "-- Dashboard --", "grafana"]);

function allPanels(json: Record<string, unknown>): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const walk = (list: unknown): void => {
    if (!Array.isArray(list)) return;
    for (const p of list) {
      if (!isRecord(p)) continue;
      out.push(p);
      walk(p["panels"]);
    }
  };
  walk(json["panels"]);
  if (Array.isArray(json["rows"])) for (const row of json["rows"]) if (isRecord(row)) walk(row["panels"]);
  return out;
}

export function checkDashboard(json: unknown, known: ReadonlySet<string>, datasourceUids: ReadonlySet<string>): Finding[] {
  const out: Finding[] = [];
  if (!isRecord(json)) return [finding("not_a_dashboard", "$", "The dashboard is not a JSON object.")];
  const dashboard = typeof json["uid"] === "string" ? json["uid"] : typeof json["title"] === "string" ? json["title"] : "dashboard";
  const checkDs = (ds: unknown, where: string): void => {
    const uid = dsUid(ds);
    if (uid === undefined || BUILTIN_DS.has(uid)) return;
    if (!datasourceUids.has(uid)) out.push(finding("unknown_datasource", where, `Datasource uid "${uid}" is not provisioned.`));
  };
  const isLoki = (ds: unknown): boolean => dsType(ds) === "loki" || dsUid(ds) === "loki";
  const checkExpr = (expr: unknown, where: string): void => {
    if (typeof expr !== "string") return;
    for (const m of metricsInExpr(expr)) if (!known.has(m)) out.push(finding("unknown_metric", where, `Metric ${m} is not in KNOWN_METRICS.`));
  };

  const seen = new Set<number>();
  for (const p of allPanels(json)) {
    const id = typeof p["id"] === "number" ? p["id"] : undefined;
    const where = `${dashboard}/panel ${id ?? "?"}`;
    if (typeof p["title"] !== "string" || p["title"].trim() === "") out.push(finding("untitled", where, "Every panel needs a title."));
    if (id !== undefined) {
      if (seen.has(id)) out.push(finding("duplicate_id", where, `Panel id ${id} is used twice.`));
      seen.add(id);
    }
    checkDs(p["datasource"], where);
    const targets = Array.isArray(p["targets"]) ? p["targets"].filter(isRecord) : [];
    for (const t of targets) {
      const ds = t["datasource"] ?? p["datasource"];
      if (t["datasource"] !== undefined) checkDs(t["datasource"], where);
      if (isLoki(ds)) continue; // LogQL is not checked against Prometheus metrics
      checkExpr(t["expr"], where);
    }
  }
  const templating = json["templating"];
  const vars = isRecord(templating) && Array.isArray(templating["list"]) ? templating["list"].filter(isRecord) : [];
  for (const v of vars) {
    const where = `${dashboard}/variable ${typeof v["name"] === "string" ? v["name"] : "?"}`;
    checkDs(v["datasource"], where);
    if (v["type"] !== "query" || isLoki(v["datasource"])) continue;
    const q = v["query"];
    checkExpr(isRecord(q) ? q["query"] : q, where);
  }
  return out;
}
