import { describe, expect, it } from "vitest";

import { absentConsumerMatcher, renderObsRules, renderTemplate, VIJOR_SERVICES, vijorServiceTargets } from "./template.js";

const RULES = [
  "      - alert: VijorConsumidorAtrasado",
  "        expr: jetstream_consumer_num_pending{ABSENT_CONSUMER_MATCHER} > 500",
  "        annotations:",
  "          summary: El consumidor {{ $labels.consumer_name }} tiene más de 500 eventos pendientes.",
  "          runbook_url: RUNBOOK_BASE_URL/incident.md#vijorconsumidoratrasado",
  "        labels: {}",
].join("\n");

describe("renderTemplate (CONTRACT §13.1.4)", () => {
  it("T-TPL1 all variables present", () => {
    expect(renderTemplate("to: ${ALERT_EMAIL_TO} from ${ALERT_EMAIL_FROM}", { ALERT_EMAIL_TO: "a@x", ALERT_EMAIL_FROM: "b@x" })).toEqual({ text: "to: a@x from b@x", missing: [] });
  });
  it("T-TPL2 a missing variable is listed and kept", () => {
    expect(renderTemplate("a ${A} b ${B}", { A: "1" })).toEqual({ text: "a 1 b ${B}", missing: ["B"] });
    expect(renderTemplate("${E}", { E: "" }).missing).toEqual(["E"]);
  });
  it("T-TPL3 $${X} is an escape", () => {
    expect(renderTemplate("$${X} ${X}", { X: "v" })).toEqual({ text: "${X} v", missing: [] });
  });
  it("T-TPL4 repeated missing names are listed once", () => {
    expect(renderTemplate("${M} ${M} ${N}", {}).missing).toEqual(["M", "N"]);
  });
  it("lower-case placeholders are not variables", () => {
    expect(renderTemplate("${lower}", { lower: "x" })).toEqual({ text: "${lower}", missing: [] });
  });
});

describe("renderObsRules / vijorServiceTargets (critique M11)", () => {
  it("T-TPL5 nothing absent: no matcher and no empty braces", () => {
    const out = renderObsRules(RULES, { runbookBase: "https://github.com/o/vijor-erp/blob/main/docs/runbooks/", absent: [] });
    expect(out).toContain("expr: jetstream_consumer_num_pending > 500");
    expect(out).not.toContain("ABSENT_CONSUMER_MATCHER");
    expect(out).not.toContain("pending{}");
    expect(out).toContain("runbook_url: https://github.com/o/vijor-erp/blob/main/docs/runbooks/incident.md#vijorconsumidoratrasado");
    expect(out).toContain("{{ $labels.consumer_name }}");
    expect(out).toContain("labels: {}");
  });
  it("T-TPL6 one component absent: matcher present and runbook replaced", () => {
    const out = renderObsRules(RULES, { runbookBase: "https://h/docs/runbooks", absent: ["mercadeo"] });
    expect(out).toContain('jetstream_consumer_num_pending{consumer_name!~"(mercadeo)-on-.+"} > 500');
    expect(out).toContain("runbook_url: https://h/docs/runbooks/incident.md#");
    expect(out).not.toContain("RUNBOOK_BASE_URL");
  });
  it("matcher inside an existing label set, names sorted", () => {
    const text = 'm{stream_name="X", ABSENT_CONSUMER_MATCHER} m{ABSENT_CONSUMER_MATCHER, a="b"} ABSENT_CONSUMER_MATCHER';
    expect(renderObsRules(text, { runbookBase: "x", absent: ["reportes", "mercadeo", "mercadeo"] })).toBe(
      'm{stream_name="X", consumer_name!~"(mercadeo|reportes)-on-.+"} m{consumer_name!~"(mercadeo|reportes)-on-.+", a="b"} consumer_name!~"(mercadeo|reportes)-on-.+"',
    );
    expect(renderObsRules(text, { runbookBase: "x", absent: [] })).toBe('m{stream_name="X"} m{a="b"} ');
    expect(absentConsumerMatcher([" ", ""])).toBe("");
  });
  it("T-TPL7 file_sd targets without an absent component", () => {
    const targets = vijorServiceTargets(VIJOR_SERVICES, ["mercadeo"]);
    expect(targets).toHaveLength(9);
    expect(targets[0]).toEqual({ targets: ["catalogo:3000"], labels: { service: "catalogo" } });
    expect(JSON.stringify(targets)).not.toContain("mercadeo");
    expect(vijorServiceTargets(VIJOR_SERVICES, [])).toHaveLength(10);
  });
  it("T-TPL8 Phase 8: integraciones is a scraped service, after reportes (consumer-first order)", () => {
    expect(VIJOR_SERVICES).toHaveLength(10);
    expect(VIJOR_SERVICES).toContain("integraciones");
    expect(VIJOR_SERVICES.indexOf("integraciones")).toBe(VIJOR_SERVICES.indexOf("reportes") + 1);
    expect(JSON.stringify(vijorServiceTargets(VIJOR_SERVICES, []))).toContain('"service":"integraciones"');
  });
});
