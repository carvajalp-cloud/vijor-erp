import "reflect-metadata";

import type { INestApplication } from "@nestjs/common";
import { bootstrapService, loadEnv } from "@vijor/service-kit";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { SweepService } from "../src/application/sweep.service.js";

import { setTestEnv } from "./support.js";

/**
 * Phase 7 (CONTRACT §10.1, critique M14, WP-P7-SVC-METRICS): facturacion's gauges on `GET /metrics`, booted with
 * `BILLING_ENABLED=false` (the staging/prod default): one interval tick still advances the sweep timestamp, so A8 never
 * fires on a first deploy with billing off. With billing off the tick only expires stale payment setups (what the
 * running service does anyway); it creates no data.
 */
let app: INestApplication;
let sweep: SweepService;

const GAUGES = [
  "vijor_billing_last_sweep_timestamp_seconds",
  "vijor_billing_sweep_interval_seconds",
  "vijor_billing_enabled",
  "vijor_billing_invoices_awaiting_pac",
  "vijor_billing_charges_failed_24h",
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
  process.env["BILLING_ENABLED"] = "false";
  process.env["METRICS_ENABLED"] = "true";
  const env = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  app = await bootstrapService({ module: AppModule, env, openapi: { title: "test", description: "" }, listen: false });
  sweep = app.get(SweepService);
});

afterAll(async () => {
  await app.close();
});

describe("facturacion metrics (§10.1)", () => {
  it("MET-F1 GET /metrics lists every billing gauge with a numeric value; billing is off", async () => {
    const text = await scrape();
    for (const g of GAUGES) {
      expect(text).toContain(`# TYPE ${g} gauge`);
      const v = value(text, g);
      expect(v, g).toBeDefined();
      expect(Number.isFinite(v)).toBe(true);
    }
    expect(value(text, "vijor_billing_enabled")).toBe(0);
    expect(value(text, "vijor_billing_sweep_interval_seconds")).toBeGreaterThan(0);
  });

  it("MET-F2 with BILLING_ENABLED=false one tick advances vijor_billing_last_sweep_timestamp_seconds to now", async () => {
    expect(sweep.lastSweepAt).toBeNull();
    const before = value(await scrape(), "vijor_billing_last_sweep_timestamp_seconds") ?? 0;
    await sweep.tick();
    expect(sweep.lastSweepAt).toBeInstanceOf(Date);
    const after = value(await scrape(), "vijor_billing_last_sweep_timestamp_seconds") ?? 0;
    expect(after).toBeGreaterThanOrEqual(before);
    expect(Math.abs(Date.now() / 1000 - after)).toBeLessThanOrEqual(5);
  });
});
