import { createHmac } from "node:crypto";

import { describe, expect, it } from "vitest";

import { AGENT_LIMITS, blockedTerms, costMicros, diagnosticLink, safeReply, turnGate } from "./agent.js";

const now = new Date("2026-12-14T12:00:00Z");

describe("turnGate", () => {
  const base = { turnsDay: 0, turns10m: 0, monthCostUsd: 0, capUsd: 10, now };
  it("answers within the limits", () => expect(turnGate(base)).toBe("ok"));
  it("stays quiet while handed off", () => expect(turnGate({ ...base, handedOffUntil: new Date(now.getTime() + 60_000) })).toBe("humano"));
  it("answers again after the handoff ends", () => expect(turnGate({ ...base, handedOffUntil: new Date(now.getTime() - 60_000) })).toBe("ok"));
  it("stops at the monthly cap", () => expect(turnGate({ ...base, monthCostUsd: 10 })).toBe("tope"));
  it("stops at the per-number limits", () => {
    expect(turnGate({ ...base, turnsDay: AGENT_LIMITS.perDay })).toBe("limite");
    expect(turnGate({ ...base, turns10m: AGENT_LIMITS.per10Min })).toBe("limite");
  });
});

describe("safeReply", () => {
  it("refuses speed, SLA and 24/7 promises", () => {
    for (const t of ["Te damos 100 Mbps", "Nuestra velocidad es alta", "Tenemos SLA", "Soporte 24/7", "atención 24 horas", "te damos un crédito"]) expect(safeReply(t, []).ok).toBe(false);
  });
  it("refuses blocked terms (carrier names) in any case", () => expect(safeReply("Usamos la red de AcmeNet", blockedTerms("acmenet, x"))).toEqual({ ok: false, reason: "termino_bloqueado" }));
  it("cuts long replies", () => {
    const r = safeReply("Hola. ".repeat(200), []);
    expect(r.ok && r.text.length <= AGENT_LIMITS.maxReplyChars).toBe(true);
  });
  it("lets a normal reply go", () => expect(safeReply("Con gusto te ayudo con tu factura.", [])).toEqual({ ok: true, text: "Con gusto te ayudo con tu factura." }));
});

describe("costMicros", () => {
  it("prices Haiku 5.5 (input $0.10, output $0.50 per million)", () => expect(costMicros({ input_tokens: 1_000_000, output_tokens: 1_000_000 })).toBe(600_000));
});

describe("diagnosticLink", () => {
  it("mints the same token as ventas", () => {
    const leadId = "019b0000-0000-7000-8000-000000000001";
    const nowSec = 1_800_000_000;
    const exp = nowSec + 14 * 86_400;
    const sig = createHmac("sha256", "s".repeat(32)).update(`diag.${leadId}.${exp}`).digest("hex").slice(0, 32);
    expect(diagnosticLink("https://x/autodiagnostico", "s".repeat(32), leadId, nowSec)).toBe(`https://x/autodiagnostico?e=${leadId}.${exp}.${sig}`);
  });
  it("falls back to the plain page", () => expect(diagnosticLink("https://x/a", undefined, "id", 1)).toBe("https://x/a"));
});
