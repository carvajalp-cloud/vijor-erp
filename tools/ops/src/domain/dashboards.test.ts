import { describe, expect, it } from "vitest";

import { checkDashboard, KNOWN_METRICS, metricsInExpr } from "./dashboards.js";

const UIDS = new Set(["prometheus", "loki", "tempo"]);
const prom = { type: "prometheus", uid: "prometheus" };
const loki = { type: "loki", uid: "loki" };

describe("metricsInExpr (CONTRACT §13.1.9)", () => {
  it("T-DSH1 functions, aggregations, labels and durations are not metrics", () => {
    expect(metricsInExpr('sum by (service, outcome) (rate(vijor_events_handled_total{outcome="dead_letter"}[5m]))')).toEqual(["vijor_events_handled_total"]);
    expect(metricsInExpr("time() - vijor_billing_last_sweep_timestamp_seconds > 3 * vijor_billing_sweep_interval_seconds")).toEqual([
      "vijor_billing_last_sweep_timestamp_seconds",
      "vijor_billing_sweep_interval_seconds",
    ]);
  });
  it("T-DSH2 absent, comparisons, numbers, offsets and Grafana variables", () => {
    expect(metricsInExpr('absent(up{job="vijor-services"})')).toEqual(["up"]);
    expect(metricsInExpr('node_filesystem_avail_bytes{fstype!~"tmpfs|overlay"} / node_filesystem_size_bytes < 0.15')).toEqual(["node_filesystem_avail_bytes", "node_filesystem_size_bytes"]);
    expect(metricsInExpr('vijor_db_up{service="$service"} == 0 or vijor_nats_up offset 5m > 1e3')).toEqual(["vijor_db_up", "vijor_nats_up"]);
    expect(metricsInExpr("max(vijor_outbox_oldest_pending_age_seconds{service=~\"${service}\"}) / $__rate_interval")).toEqual(["vijor_outbox_oldest_pending_age_seconds"]);
    expect(metricsInExpr("changes(vijor_process_start_time_seconds[30m]) > 2 and on(service) up")).toEqual(["up", "vijor_process_start_time_seconds"]);
  });
  it("T-DSH3 label_values queries", () => {
    expect(metricsInExpr("label_values(vijor_service_info, service)")).toEqual(["vijor_service_info"]);
    expect(metricsInExpr('label_values(vijor_service_info{env="prod"}, service)')).toEqual(["vijor_service_info"]);
    expect(metricsInExpr("label_values(service)")).toEqual([]);
  });
});

describe("checkDashboard", () => {
  it("T-DSH4 a clean dashboard and an unknown metric", () => {
    const dash = {
      uid: "vijor-overview",
      panels: [
        { id: 1, title: "Servicios arriba", datasource: prom, targets: [{ expr: 'sum(up{job="vijor-services"})' }] },
        { id: 2, title: "Alertas", targets: [{ datasource: prom, expr: "ALERTS" }] },
      ],
    };
    expect(checkDashboard(dash, KNOWN_METRICS, UIDS)).toEqual([]);
    dash.panels.push({ id: 3, title: "X", datasource: prom, targets: [{ expr: "vijor_made_up_total" }] });
    expect(checkDashboard(dash, KNOWN_METRICS, UIDS)).toEqual([expect.objectContaining({ code: "unknown_metric", path: "vijor-overview/panel 3" })]);
  });
  it("T-DSH5 unknown datasource and untitled panels", () => {
    const dash = {
      title: "t",
      panels: [
        { id: 1, title: "", datasource: { uid: "influx" }, targets: [{ expr: "up" }] },
        { id: 2, title: "ok", datasource: "-- Grafana --" },
      ],
      templating: { list: [{ name: "service", type: "query", datasource: "nope", query: { query: "label_values(vijor_service_info, service)" } }] },
    };
    expect(checkDashboard(dash, KNOWN_METRICS, UIDS).map((f) => f.code)).toEqual(["untitled", "unknown_datasource", "unknown_datasource"]);
  });
  it("T-DSH6 duplicate ids, nested rows, LogQL ignored", () => {
    const dash = {
      uid: "d",
      panels: [
        { id: 1, type: "row", title: "Fila", panels: [{ id: 2, title: "Logs", datasource: loki, targets: [{ expr: 'sum by (service) (count_over_time({service=~".+"} |= "\\"level\\":50" [5m]))' }] }] },
        { id: 2, title: "Dup", datasource: prom, targets: [{ expr: "up" }, { datasource: loki, expr: "{x}" }] },
      ],
      rows: [{ panels: [{ id: 9, title: "old", targets: [{ expr: "nope_metric" }] }] }],
      templating: { list: [{ name: "q", type: "query", query: "label_values(vijor_db_up, service)" }, { name: "c", type: "custom", query: "a,b" }, "x"] },
    };
    expect(checkDashboard(dash, KNOWN_METRICS, UIDS).map((f) => `${f.code}:${f.path}`)).toEqual(["duplicate_id:d/panel 2", "unknown_metric:d/panel 9"]);
    expect(checkDashboard(null, KNOWN_METRICS, UIDS).map((f) => f.code)).toEqual(["not_a_dashboard"]);
    expect(checkDashboard({ panels: [{ title: "no id", targets: "x" }] }, KNOWN_METRICS, UIDS)).toEqual([]);
  });
  it("KNOWN_METRICS covers the renamed and exporter names", () => {
    for (const m of ["vijor_mesa_sla_breaches", "jetstream_stream_last_seq", "up", "ALERTS", "monitor_status", "node_load5"]) expect(KNOWN_METRICS.has(m)).toBe(true);
    expect(KNOWN_METRICS.has("vijor_mesa_sla_breaches_total")).toBe(false);
  });
  it("KNOWN_METRICS has the six integraciones metrics (Phase 8, CONTRACT §11)", () => {
    const six = [
      "vijor_integraciones_webhooks_total",
      "vijor_integraciones_signature_failures_total",
      "vijor_integraciones_deliveries_pending",
      "vijor_integraciones_customers_unsynced",
      "vijor_integraciones_controls_age_seconds",
      "vijor_integraciones_last_sweep_timestamp_seconds",
    ];
    for (const m of six) expect(KNOWN_METRICS.has(m)).toBe(true);
    expect([...KNOWN_METRICS].filter((m) => m.startsWith("vijor_integraciones_"))).toHaveLength(6);
  });
});
