import { describe, expect, it } from "vitest";

import {
  alertKind,
  isUuid,
  mapSeverity,
  parsePyDate,
  parseRmmWebhook,
  pyBool,
  pyNull,
} from "./rmm-webhook.js";

const ACCOUNT = "0190F3C2-7B1E-7C3A-9A55-3F1D2E4B5A61";

/** tactical-rmm-spec §3.5 after TRMM substituted the placeholders (a failing ping check). */
const failureBody = () => ({
  source: "tacticalrmm",
  event: "alert.failure",
  alert: {
    id: 8812,
    type: "check",
    severity: "error",
    message: "SRV-FILES01 has a ping check: Ping Check: Gateway ISP that failed.",
    time: "2026-11-06 18:21:07.123456+00:00",
    resolved: "False",
    resolved_on: "None",
  },
  agent: {
    agent_id: "IcAhWvOHlADwjuYmndAkjbJuhSdWvWjtvYcYjCZk",
    hostname: "SRV-FILES01",
    plat: "windows",
    monitoring_type: "server",
    status: "online",
    last_seen: "2026-11-06T18:20:55.000000Z",
    public_ip: "190.0.2.10",
    local_ips: "192.168.1.10",
  },
  client: { id: 3, name: "Cliente Demo SA", account_id: ACCOUNT },
  site: { id: 7, name: "Oficina Central" },
  check: {
    id: "231",
    type: "ping",
    desc: "Ping Check: Gateway ISP",
    more_info: "100% packet loss",
    retcode: "None",
  },
});

describe("parseRmmWebhook", () => {
  it("parses the §3.5 body", () => {
    const r = parseRmmWebhook(failureBody());
    expect(r).toEqual({
      ok: true,
      value: {
        event: "alert.failure",
        alert: {
          id: "8812",
          type: "check",
          severity: "critical",
          message: "SRV-FILES01 has a ping check: Ping Check: Gateway ISP that failed.",
          time: new Date("2026-11-06T18:21:07.123Z"),
          resolvedOn: null,
        },
        agent: {
          agentId: "IcAhWvOHlADwjuYmndAkjbJuhSdWvWjtvYcYjCZk",
          hostname: "SRV-FILES01",
          plat: "windows",
          monitoringType: "server",
          lastSeen: new Date("2026-11-06T18:20:55.000Z"),
        },
        client: { id: "3", name: "Cliente Demo SA", accountId: ACCOUNT.toLowerCase() },
        site: { id: "7", name: "Oficina Central" },
        check: { type: "ping", desc: "Ping Check: Gateway ISP" },
      },
    });
    if (!r.ok) throw new Error("unreachable");
    expect(alertKind(r.value)).toBe("ping");
  });

  it('parses an availability alert whose check fields are "None"', () => {
    const body = {
      ...failureBody(),
      alert: {
        id: "9001",
        type: "availability",
        severity: "error",
        message: "PC-01 in Cliente Demo SA, Oficina Central is overdue.",
        time: "2026-11-06T18:21:07Z",
        resolved: "False",
        resolved_on: "None",
      },
      agent: {
        agent_id: "abc123abc123abc123abc123",
        hostname: "PC-01",
        plat: "windows",
        monitoring_type: "workstation",
        last_seen: "None",
      },
      check: { id: "None", type: "None", desc: "None", more_info: "None", retcode: "None" },
    };
    const r = parseRmmWebhook(body);
    if (!r.ok) throw new Error(r.error);
    expect(r.value.check).toEqual({ type: null, desc: null });
    expect(r.value.agent.monitoringType).toBe("workstation");
    expect(r.value.agent.lastSeen).toBeNull();
    expect(r.value.alert.time).toEqual(new Date("2026-11-06T18:21:07.000Z"));
    expect(alertKind(r.value)).toBe("availability");
  });

  it("parses a resolved event with a Python resolved_on", () => {
    const body = {
      ...failureBody(),
      event: "alert.resolved",
      alert: { ...failureBody().alert, resolved: "True", resolved_on: "2026-11-06 19:02:00.5+00:00" },
    };
    const r = parseRmmWebhook(body);
    if (!r.ok) throw new Error(r.error);
    expect(r.value.event).toBe("alert.resolved");
    expect(r.value.alert.resolvedOn).toEqual(new Date("2026-11-06T19:02:00.500Z"));
    expect(pyBool(body.alert.resolved)).toBe(true);
  });

  it("drops an account id that is not an ERP uuid", () => {
    for (const accountId of ["ACC-00123", "None", "", 123]) {
      const r = parseRmmWebhook({ ...failureBody(), client: { id: 3, name: "X", account_id: accountId } });
      if (!r.ok) throw new Error(r.error);
      expect(r.value.client.accountId).toBeNull();
    }
  });

  it("tolerates missing agent, client, site and check objects", () => {
    const r = parseRmmWebhook({
      event: "alert.failure",
      alert: { id: "77", severity: "warning" },
      agent: "None",
    });
    expect(r).toEqual({
      ok: true,
      value: {
        event: "alert.failure",
        alert: {
          id: "77",
          type: "custom",
          severity: "warning",
          message: "Alerta sin descripción",
          time: null,
          resolvedOn: null,
        },
        agent: { agentId: null, hostname: null, plat: null, monitoringType: null, lastSeen: null },
        client: { id: null, name: null, accountId: null },
        site: { id: null, name: null },
        check: { type: null, desc: null },
      },
    });
  });

  it("clips long texts to the event bounds", () => {
    const r = parseRmmWebhook({
      event: "alert.failure",
      alert: { id: "1", type: "x".repeat(80), message: "m".repeat(2500) },
      agent: { agent_id: "a".repeat(130), hostname: "h".repeat(130), monitoring_type: "laptop" },
    });
    if (!r.ok) throw new Error(r.error);
    expect(r.value.alert.message).toHaveLength(2000);
    expect(r.value.agent.agentId).toHaveLength(120);
    expect(r.value.agent.hostname).toHaveLength(120);
    expect(r.value.agent.monitoringType).toBeNull();
    expect(alertKind(r.value)).toHaveLength(60);
  });

  it("rejects bodies without an event, an alert or an alert id", () => {
    const { event: _event, ...noEvent } = failureBody();
    expect(parseRmmWebhook(noEvent)).toEqual({ ok: false, error: "missing_event" });
    expect(parseRmmWebhook({ ...failureBody(), event: "alert.snoozed" })).toEqual({
      ok: false,
      error: "unknown_event",
    });
    expect(parseRmmWebhook({ ...failureBody(), alert: "None" })).toEqual({
      ok: false,
      error: "missing_alert",
    });
    expect(parseRmmWebhook({ ...failureBody(), alert: { ...failureBody().alert, id: "None" } })).toEqual({
      ok: false,
      error: "missing_alert_id",
    });
    const { id: _id, ...noId } = failureBody().alert;
    expect(parseRmmWebhook({ ...failureBody(), alert: noId })).toEqual({
      ok: false,
      error: "missing_alert_id",
    });
    expect(parseRmmWebhook({ ...failureBody(), alert: { id: "9".repeat(121) } })).toEqual({
      ok: false,
      error: "invalid_alert_id",
    });
  });

  it("rejects anything that is not a JSON object", () => {
    for (const body of ['{"event": "alert.failure"}', null, undefined, 42, [failureBody()]]) {
      expect(parseRmmWebhook(body)).toEqual({ ok: false, error: "not_object" });
    }
  });
});

describe("Python value helpers", () => {
  it("pyNull", () => {
    expect(pyNull("None")).toBeNull();
    expect(pyNull("")).toBeNull();
    expect(pyNull("   ")).toBeNull();
    expect(pyNull(null)).toBeNull();
    expect(pyNull(undefined)).toBeNull();
    expect(pyNull(8812)).toBe("8812");
    expect(pyNull(Number.NaN)).toBeNull();
    expect(pyNull("  SRV-01 ")).toBe("SRV-01");
    expect(pyNull(true)).toBeNull();
    expect(pyNull({ id: 1 })).toBeNull();
  });

  it("pyBool", () => {
    expect(pyBool("True")).toBe(true);
    expect(pyBool("False")).toBe(false);
    expect(pyBool(" true ")).toBe(true);
    expect(pyBool(true)).toBe(true);
    expect(pyBool(false)).toBe(false);
    expect(pyBool("None")).toBeNull();
    expect(pyBool("yes")).toBeNull();
    expect(pyBool(1)).toBeNull();
  });

  it("parsePyDate reads Python str(datetime) and ISO-8601", () => {
    expect(parsePyDate("2026-11-06 18:21:07.123456+00:00")).toEqual(new Date("2026-11-06T18:21:07.123Z"));
    expect(parsePyDate("2026-11-06T18:21:07.123456Z")).toEqual(new Date("2026-11-06T18:21:07.123Z"));
    expect(parsePyDate("2026-11-06T13:21:07-05:00")).toEqual(new Date("2026-11-06T18:21:07.000Z"));
    expect(parsePyDate("2026-11-06 23:51:07+0530")).toEqual(new Date("2026-11-06T18:21:07.000Z"));
    expect(parsePyDate("2026-11-06 18:21:07+01")).toEqual(new Date("2026-11-06T17:21:07.000Z"));
    expect(parsePyDate("2026-11-06 18:21:07")).toEqual(new Date("2026-11-06T18:21:07.000Z"));
    expect(parsePyDate("2026-11-06T18:21Z")).toEqual(new Date("2026-11-06T18:21:00.000Z"));
    expect(parsePyDate("2026-11-06T18:21:07,5Z")).toEqual(new Date("2026-11-06T18:21:07.500Z"));
  });

  it("parsePyDate rejects impossible or foreign values", () => {
    for (const v of [
      "2026-02-31 10:00:00",
      "2026-13-01T00:00:00Z",
      "2026-00-10T00:00:00Z",
      "2026-11-00T00:00:00Z",
      "2026-11-06T24:00:00Z",
      "2026-11-06T10:60:00Z",
      "2026-11-06T10:00:60Z",
      "2026-11-06",
      "garbage",
      "None",
      "",
      1730917267,
      null,
    ]) {
      expect(parsePyDate(v)).toBeNull();
    }
  });

  it("parsePyDate passes valid Date objects through", () => {
    const d = new Date("2026-11-06T18:21:07.000Z");
    expect(parsePyDate(d)).toBe(d);
    expect(parsePyDate(new Date("nope"))).toBeNull();
  });

  it("mapSeverity", () => {
    expect(mapSeverity("error")).toBe("critical");
    expect(mapSeverity("Error")).toBe("critical");
    expect(mapSeverity("critical")).toBe("critical");
    expect(mapSeverity("warning")).toBe("warning");
    expect(mapSeverity("info")).toBe("info");
    expect(mapSeverity("whatever")).toBe("info");
    expect(mapSeverity(null)).toBe("info");
  });

  it("isUuid", () => {
    expect(isUuid(ACCOUNT)).toBe(true);
    expect(isUuid(ACCOUNT.toLowerCase())).toBe(true);
    expect(isUuid("ACC-00123")).toBe(false);
    expect(isUuid(`${ACCOUNT}0`)).toBe(false);
  });
});
