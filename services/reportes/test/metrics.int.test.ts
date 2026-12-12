import "reflect-metadata";

import type { INestApplication } from "@nestjs/common";
import { bootstrapService, connectNats, ensureConsumer, ensureStream, loadEnv } from "@vijor/service-kit";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { DATA_PRODUCERS, durableOf, streamOf } from "../src/application/lag.service.js";
import { SweepService } from "../src/application/sweep.service.js";
import { sumLag } from "../src/infrastructure/metrics.js";

import { setTestEnv } from "./support.js";

/**
 * Phase 7 (CONTRACT §10.1, critique M14, WP-P7-SVC-METRICS): reportes' gauges on `GET /metrics`, booted with
 * `REPORTS_ENABLED=false` (the staging/prod default): one interval pass still advances the sweep timestamp (A9 never
 * fires on a first deploy with reports off) and generates nothing.
 */
let app: INestApplication;
let sweep: SweepService;

const GAUGES = [
  "vijor_reports_last_sweep_timestamp_seconds",
  "vijor_reports_sweep_interval_seconds",
  "vijor_reports_enabled",
  "vijor_reports_failed",
  "vijor_reports_pending",
  "vijor_reports_event_lag",
] as const;

async function scrape(): Promise<string> {
  const res = await request(app.getHttpServer()).get("/metrics").expect(200);
  expect(res.headers["content-type"]).toMatch(/^text\/plain/);
  return res.text;
}

function value(text: string, series: string): number | undefined {
  const line = text.split("\n").find((l) => l.startsWith(`${series} `));
  return line === undefined ? undefined : Number(line.slice(series.length + 1));
}

beforeAll(async () => {
  setTestEnv();
  process.env["REPORTS_ENABLED"] = "false";
  process.env["METRICS_ENABLED"] = "true";
  const env = loadEnv();
  // a fresh NATS (CI) has none of the producer streams the data durables read; the stack creates them when those services boot
  const silent = { info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined } as never;
  const nc = await connectNats(process.env["NATS_URL"] ?? "nats://localhost:4222", "reportes-metrics-test", silent);
  const jsm = await nc.jetstreamManager();
  for (const p of DATA_PRODUCERS) {
    await ensureStream(jsm, streamOf(p), [`${p}.>`], silent);
    await ensureConsumer(jsm, streamOf(p), durableOf(p), [`${p}.>`], silent);
  }
  await nc.close();
  const { AppModule } = await import("../src/app.module.js");
  app = await bootstrapService({ module: AppModule, env, openapi: { title: "test", description: "" }, listen: false });
  sweep = app.get(SweepService);
  sweep.lagWaitMs = 0;
  sweep.restrictTo = []; // belt and braces: an interval-style run of this file never reaches a real account
});

afterAll(async () => {
  await app.close();
});

describe("reportes metrics (§10.1)", () => {
  it("MET-R1 GET /metrics lists every reports gauge with a numeric value; reports are off", async () => {
    const text = await scrape();
    for (const g of GAUGES) {
      expect(text).toContain(`# TYPE ${g} gauge`);
      const v = value(text, g);
      expect(v, g).toBeDefined();
      expect(Number.isFinite(v)).toBe(true);
    }
    expect(value(text, "vijor_reports_enabled")).toBe(0);
    expect(value(text, "vijor_reports_sweep_interval_seconds")).toBeGreaterThan(0);
    expect(value(text, "vijor_reports_event_lag")).toBeGreaterThanOrEqual(0);
  });

  it("MET-R2 with REPORTS_ENABLED=false one tick advances vijor_reports_last_sweep_timestamp_seconds and generates nothing", async () => {
    expect(sweep.lastSweepAt).toBeNull();
    const res = await sweep.tick();
    expect(res?.created ?? 0).toBe(0);
    expect(res?.generated ?? []).toEqual([]);
    expect(sweep.lastSweepAt).toBeInstanceOf(Date);
    const ts = value(await scrape(), "vijor_reports_last_sweep_timestamp_seconds") ?? 0;
    expect(Math.abs(Date.now() / 1000 - ts)).toBeLessThanOrEqual(5);
  });

  it("MET-R3 sumLag adds the readable durables and refuses when none is readable", () => {
    expect(sumLag({ clientes: 2, mesa: null, integraciones: 0, facturacion: 3 })).toBe(5);
    expect(() => sumLag({ clientes: null, mesa: null })).toThrow();
  });
});
