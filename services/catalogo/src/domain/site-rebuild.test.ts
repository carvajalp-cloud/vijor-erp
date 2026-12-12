import { describe, expect, it } from "vitest";

import { decideRebuild, isSiteSubject, type RebuildInput, validDeployHook } from "./site-rebuild.js";

const T0 = new Date("2026-12-12T15:00:00Z");
const at = (ms: number) => new Date(T0.getTime() + ms);
const MIN = 60_000;

const base = (over: Partial<RebuildInput> = {}): RebuildInput => ({
  lastChangeAt: null,
  lastTriggerAt: T0,
  lastAttemptAt: null,
  boundaries: [],
  now: at(60 * MIN),
  quietMs: 2 * MIN,
  minIntervalMs: 5 * MIN,
  retryMs: 5 * MIN,
  ...over,
});

describe("decideRebuild (phase 13)", () => {
  it("idle without any change since the last trigger", () => {
    expect(decideRebuild(base())).toEqual({ action: "idle" });
    expect(decideRebuild(base({ lastChangeAt: at(-MIN) }))).toEqual({ action: "idle" });
    expect(decideRebuild(base({ lastChangeAt: T0 }))).toEqual({ action: "idle" });
  });

  it("waits for the catalogue to be quiet, then triggers", () => {
    const changed = at(30 * MIN);
    expect(decideRebuild(base({ lastChangeAt: changed, now: at(31 * MIN) }))).toEqual({ action: "wait", until: at(32 * MIN), reason: "catalogo_cambio" });
    expect(decideRebuild(base({ lastChangeAt: changed, now: at(32 * MIN) }))).toEqual({ action: "trigger", reason: "catalogo_cambio" });
  });

  it("never triggers twice within the minimum interval", () => {
    expect(decideRebuild(base({ lastChangeAt: at(10_000), now: at(3 * MIN) }))).toEqual({ action: "wait", until: at(5 * MIN), reason: "catalogo_cambio" });
    expect(decideRebuild(base({ lastChangeAt: at(10_000), now: at(5 * MIN) })).action).toBe("trigger");
  });

  it("retries a failed call after retryMs", () => {
    const input = base({ lastChangeAt: at(10 * MIN), lastAttemptAt: at(13 * MIN), now: at(14 * MIN) });
    expect(decideRebuild(input)).toEqual({ action: "wait", until: at(18 * MIN), reason: "catalogo_cambio" });
    expect(decideRebuild({ ...input, now: at(18 * MIN) }).action).toBe("trigger");
  });

  it("an attempt before the last success does not delay", () => {
    expect(decideRebuild(base({ lastChangeAt: at(10 * MIN), lastAttemptAt: at(-MIN), now: at(12 * MIN) })).action).toBe("trigger");
  });

  it("a promotion boundary crossed after the last trigger rebuilds without edits", () => {
    expect(decideRebuild(base({ boundaries: [at(20 * MIN)], now: at(21 * MIN) }))).toEqual({ action: "trigger", reason: "promocion_limite" });
    expect(decideRebuild(base({ boundaries: [at(90 * MIN)], now: at(21 * MIN) }))).toEqual({ action: "idle" });
    expect(decideRebuild(base({ boundaries: [at(-MIN)], now: at(21 * MIN) }))).toEqual({ action: "idle" });
    expect(decideRebuild(base({ boundaries: [at(2 * MIN)], now: at(3 * MIN) }))).toEqual({ action: "wait", until: at(5 * MIN), reason: "promocion_limite" });
  });

  it("a change wins the reason over a boundary", () => {
    expect(decideRebuild(base({ lastChangeAt: at(20 * MIN), boundaries: [at(20 * MIN)], now: at(40 * MIN) }))).toEqual({ action: "trigger", reason: "catalogo_cambio" });
  });
});

describe("isSiteSubject / validDeployHook", () => {
  it("every catalogo subject counts, others do not", () => {
    expect(isSiteSubject("catalogo.plan.actualizado.v1")).toBe(true);
    expect(isSiteSubject("catalogo.flag.cambiado.v1")).toBe(true);
    expect(isSiteSubject("ventas.lead.creado.v1")).toBe(false);
  });

  it("accepts only a Workers Builds deploy hook over https", () => {
    expect(validDeployHook("https://api.cloudflare.com/client/v4/workers/builds/deploy_hooks/0b1c2d3e-aaaa-bbbb-cccc-1234567890ab")).toBe(true);
    expect(validDeployHook(undefined)).toBe(false);
    expect(validDeployHook("")).toBe(false);
    expect(validDeployHook("http://api.cloudflare.com/client/v4/workers/builds/deploy_hooks/abc")).toBe(false);
    expect(validDeployHook("https://evil.example/client/v4/workers/builds/deploy_hooks/abc")).toBe(false);
    expect(validDeployHook("https://api.cloudflare.com/client/v4/accounts/x")).toBe(false);
    expect(validDeployHook("not a url")).toBe(false);
  });
});
