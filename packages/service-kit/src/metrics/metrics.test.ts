import { afterEach, describe, expect, it, vi } from "vitest";

import { baseEnvSchema, loadEnv } from "../env.js";

import { registerBuiltinMetrics } from "./builtin.js";
import { MetricsRegistry, renderPrometheus } from "./metrics.js";

describe("renderPrometheus (T-MET1…T-MET5)", () => {
  it("T-MET1 a gauge without labels", () => {
    expect(renderPrometheus([{ def: { name: "vijor_outbox_pending", help: "Pending rows.", type: "gauge" }, samples: [{ value: 3 }] }])).toBe(
      "# HELP vijor_outbox_pending Pending rows.\n# TYPE vijor_outbox_pending gauge\nvijor_outbox_pending 3\n",
    );
  });

  it("T-MET2 a counter with two label sets, sorted (label keys too); series sorted by name", () => {
    const text = renderPrometheus([
      {
        def: { name: "vijor_z_total", help: "Z.", type: "counter" },
        samples: [
          { labels: { outcome: "retry", durable: "b" }, value: 2 },
          { labels: { outcome: "ok", durable: "a" }, value: 5 },
        ],
      },
      { def: { name: "vijor_a", help: "A.", type: "gauge" }, samples: [{ value: 1 }] },
    ]);
    expect(text).toBe(
      [
        "# HELP vijor_a A.",
        "# TYPE vijor_a gauge",
        "vijor_a 1",
        "# HELP vijor_z_total Z.",
        "# TYPE vijor_z_total counter",
        'vijor_z_total{durable="a",outcome="ok"} 5',
        'vijor_z_total{durable="b",outcome="retry"} 2',
        "",
      ].join("\n"),
    );
  });

  it('T-MET3 escapes label values (backslash, quote, newline) and HELP text', () => {
    const text = renderPrometheus([{ def: { name: "vijor_x", help: "line\\one\ntwo", type: "gauge" }, samples: [{ labels: { v: 'a"b\\c\nd' }, value: 1 }] }]);
    expect(text).toContain("# HELP vijor_x line\\\\one\\ntwo\n");
    expect(text).toContain('vijor_x{v="a\\"b\\\\c\\nd"} 1\n');
  });

  it("T-MET4 NaN, +Inf and -Inf", () => {
    const text = renderPrometheus([
      { def: { name: "vijor_x", help: "x", type: "gauge" }, samples: [{ labels: { k: "a" }, value: Number.NaN }, { labels: { k: "b" }, value: Infinity }, { labels: { k: "c" }, value: -Infinity }] },
    ]);
    expect(text).toContain('vijor_x{k="a"} NaN\n');
    expect(text).toContain('vijor_x{k="b"} +Inf\n');
    expect(text).toContain('vijor_x{k="c"} -Inf\n');
  });

  it("T-MET5 a series without samples still prints HELP and TYPE; nothing at all is the empty string", () => {
    expect(renderPrometheus([{ def: { name: "vijor_events_handled_total", help: "h", type: "counter" }, samples: [] }])).toBe(
      "# HELP vijor_events_handled_total h\n# TYPE vijor_events_handled_total counter\n",
    );
    expect(renderPrometheus([])).toBe("");
  });
});

describe("MetricsRegistry (T-MET6, T-MET7)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("T-MET6 register refuses a bad name", () => {
    const reg = new MetricsRegistry();
    expect(() => reg.register({ name: "bad-name", help: "x", type: "gauge", collect: () => 1 })).toThrow(/invalid metric name/);
    expect(() => reg.register({ name: "vijor_Upper", help: "x", type: "gauge", collect: () => 1 })).toThrow(/invalid metric name/);
    expect(() => reg.counter("other_total", "x")).toThrow(/invalid metric name/);
  });

  it("T-MET7 a duplicate register throws; asking twice for a counter returns the same counter", async () => {
    const reg = new MetricsRegistry();
    reg.register({ name: "vijor_one", help: "x", type: "gauge", collect: () => 1 });
    expect(() => reg.register({ name: "vijor_one", help: "y", type: "gauge", collect: () => 2 })).toThrow(/already registered/);
    const a = reg.counter("vijor_hits_total", "Hits.");
    const b = reg.counter("vijor_hits_total", "Hits.");
    a({ k: "x" });
    b({ k: "x" }, 2);
    a({ k: "y" });
    a({ k: "y" }, -5); // ignored
    a(undefined, Number.NaN); // ignored
    expect(() => reg.counter("vijor_one", "x")).toThrow(/already registered/);
    const text = await reg.render();
    expect(text).toContain('vijor_hits_total{k="x"} 3\n');
    expect(text).toContain('vijor_hits_total{k="y"} 1\n');
    expect(text).toContain("vijor_one 1\n");
    expect(reg.has("vijor_one")).toBe(true);
  });

  it("a failing collect is omitted and counted in vijor_metrics_collect_errors_total{metric} in the same scrape", async () => {
    const reg = new MetricsRegistry();
    reg.register({ name: "vijor_ok", help: "ok", type: "gauge", collect: () => Promise.resolve([{ labels: { a: "1" }, value: 7 }]) });
    reg.register({ name: "vijor_broken", help: "broken", type: "gauge", collect: () => { throw new Error("db down"); } });
    const text = await reg.render();
    expect(text).toContain('vijor_ok{a="1"} 7\n');
    expect(text).not.toMatch(/^# HELP vijor_broken /m);
    expect(text).toContain('vijor_metrics_collect_errors_total{metric="vijor_broken"} 1\n');
    expect(await reg.render()).toContain('vijor_metrics_collect_errors_total{metric="vijor_broken"} 2\n');
  });

  it("a collect slower than 2 s is omitted (timeout) and counted", async () => {
    vi.useFakeTimers();
    const reg = new MetricsRegistry();
    reg.register({ name: "vijor_slow", help: "slow", type: "gauge", collect: () => new Promise<number>(() => undefined) });
    reg.register({ name: "vijor_fast", help: "fast", type: "gauge", collect: () => 1 });
    const pending = reg.render();
    await vi.advanceTimersByTimeAsync(2_000);
    const text = await pending;
    expect(text).toContain("vijor_fast 1\n");
    expect(text).not.toMatch(/^vijor_slow /m);
    expect(text).toContain('vijor_metrics_collect_errors_total{metric="vijor_slow"} 1\n');
  });
});

describe("built-in metrics (CONTRACT §4.4)", () => {
  it("register the outbox, webhook, process and identity metrics; numbers come from column v", async () => {
    const reg = new MetricsRegistry();
    const queries: string[] = [];
    const db = {
      execute: (q: { queryChunks?: unknown[] }) => {
        queries.push(JSON.stringify(q.queryChunks ?? ""));
        return Promise.resolve({ rows: [{ v: "4" }] });
      },
    };
    registerBuiltinMetrics(reg, { env: { SERVICE_NAME: "catalogo", ENV_NAME: "test" }, db: db as never, nats: { isClosed: () => true }, version: "abc123" });
    const text = await reg.render();
    expect(text).toContain('vijor_service_info{env="test",service="catalogo",version="abc123"} 1\n');
    expect(text).toContain("vijor_db_up 1\n");
    expect(text).toContain("vijor_nats_up 0\n");
    for (const name of ["vijor_outbox_pending", "vijor_outbox_oldest_pending_age_seconds", "vijor_outbox_stuck", "vijor_webhook_inbox_unprocessed"]) {
      expect(text).toContain(`${name} 4\n`);
    }
    for (const name of [
      "vijor_process_resident_memory_bytes",
      "vijor_nodejs_heap_used_bytes",
      "vijor_nodejs_heap_limit_bytes",
      "vijor_nodejs_eventloop_lag_p99_seconds",
      "vijor_process_start_time_seconds",
    ]) {
      expect(text).toMatch(new RegExp(`^# TYPE ${name} gauge$`, "m"));
      expect(text).toMatch(new RegExp(`^${name} [0-9.e+-]+$`, "m"));
    }
    expect(text).toMatch(/^# TYPE vijor_process_cpu_seconds_total counter$/m);
    expect(queries.join(" ")).toContain("7 days");
  });

  it("a database that fails leaves db_up 0 and drops the SQL gauges (counted as collect errors)", async () => {
    const reg = new MetricsRegistry();
    const db = { execute: () => Promise.reject(new Error("down")) };
    registerBuiltinMetrics(reg, { env: { SERVICE_NAME: "ventas", ENV_NAME: "dev" }, db: db as never, nats: { isClosed: () => false } });
    const text = await reg.render();
    expect(text).toContain("vijor_db_up 0\n");
    expect(text).toContain("vijor_nats_up 1\n");
    expect(text).not.toMatch(/^vijor_outbox_pending /m);
    expect(text).toContain('vijor_metrics_collect_errors_total{metric="vijor_outbox_pending"} 1\n');
  });
});

describe("kit env (Phase 7, CONTRACT §4.1)", () => {
  const base = { SERVICE_NAME: "catalogo", DATABASE_URL: "postgresql://u:p@h/db", AUTH_DISABLED: "true", ENV_NAME: "test" };

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("METRICS_ENABLED defaults to true, PORTAL_MFA_ENFORCED to false, NATS credentials to unset", () => {
    const env = baseEnvSchema.parse(base);
    expect(env.METRICS_ENABLED).toBe(true);
    expect(env.PORTAL_MFA_ENFORCED).toBe(false);
    expect(env.NATS_USER).toBeUndefined();
    expect(env.NATS_PASSWORD).toBeUndefined();
    expect(baseEnvSchema.parse({ ...base, METRICS_ENABLED: "false", PORTAL_MFA_ENFORCED: "true", NATS_USER: "" }).METRICS_ENABLED).toBe(false);
  });

  it("loadEnv refuses NATS_USER without NATS_PASSWORD (and the reverse); both or none pass", () => {
    for (const [k, v] of Object.entries(base)) vi.stubEnv(k, v);
    vi.stubEnv("NATS_USER", "svc");
    vi.stubEnv("NATS_PASSWORD", "");
    expect(() => loadEnv()).toThrow("NATS_USER and NATS_PASSWORD go together");
    vi.stubEnv("NATS_USER", "");
    vi.stubEnv("NATS_PASSWORD", "x".repeat(32));
    expect(() => loadEnv()).toThrow("NATS_USER and NATS_PASSWORD go together");
    vi.stubEnv("NATS_USER", "svc");
    expect(loadEnv().NATS_USER).toBe("svc");
    vi.stubEnv("NATS_USER", "");
    vi.stubEnv("NATS_PASSWORD", "");
    expect(loadEnv().NATS_USER).toBeUndefined();
  });
});
