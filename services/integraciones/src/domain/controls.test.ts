import { describe, expect, it } from "vitest";

import { CONTROL_KEYS, type ControlsRow, controlLabel, controlsView, normalizeControls } from "./controls.js";

const NOW = new Date("2026-11-10T15:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);
const opts = { mode: "real" as const, envName: "prod", now: NOW, staleHours: 24 };
const row = (over: Partial<ControlsRow> = {}): ControlsRow => ({
  source: "webhook",
  controls: [{ key: "backup.cloud", active: true, real: true, since: "2026-11-01T00:00:00.000Z" }],
  sources: [{ kind: "rmm", mode: "real" }],
  unmonitoredSiteIds: [],
  reportedAt: hoursAgo(1),
  ...over,
});

describe("controlsView (CONTRACT §6.6)", () => {
  it("no row → stale, no controls", () => {
    expect(controlsView(null, opts)).toEqual({
      mode: "real",
      envName: "prod",
      source: null,
      reportedAt: null,
      stale: true,
      controls: [],
      unmonitoredInternetSites: 0,
      sources: [],
    });
  });

  it("23 h old → fresh; 25 h old → stale", () => {
    expect(controlsView(row({ reportedAt: hoursAgo(23) }), opts).stale).toBe(false);
    expect(controlsView(row({ reportedAt: hoursAgo(25) }), opts).stale).toBe(true);
  });

  it("labels known keys, keeps unknown keys with label = key, counts unmonitored sites", () => {
    const v = controlsView(
      row({
        controls: [
          { key: "zz.custom", active: true, real: true, since: null },
          { key: "link.monitoring", active: false, real: true, since: null },
          { key: "aa.custom", active: true, real: false, since: null },
        ],
        unmonitoredSiteIds: ["a", "b"],
      }),
      opts,
    );
    expect(v.controls.map((c) => [c.key, c.label])).toEqual([
      ["link.monitoring", "Monitoreo de los enlaces"],
      ["aa.custom", "aa.custom"],
      ["zz.custom", "zz.custom"],
    ]);
    expect(v.unmonitoredInternetSites).toBe(2);
    expect(v.source).toBe("webhook");
    expect(v.reportedAt).toBe(hoursAgo(1).toISOString());
  });

  it("the simulator source keeps real false even if the body says true", () => {
    const v = controlsView(row({ source: "simulador", controls: [{ key: "backup.cloud", active: true, real: true, since: null }] }), opts);
    expect(v.controls[0]).toMatchObject({ key: "backup.cloud", active: true, real: false });
  });
});

describe("normalizeControls (§6.6)", () => {
  it("duplicate keys → the last wins; missing real → false; missing since → null", () => {
    expect(
      normalizeControls(
        [
          { key: "backup.cloud", active: true, real: true },
          { key: "backup.cloud", active: false },
        ],
        "poll",
      ),
    ).toEqual([{ key: "backup.cloud", active: false, real: false, since: null }]);
  });

  it("the nine control keys of the addendum, with their labels", () => {
    expect(CONTROL_KEYS.map((c) => c.key)).toEqual([
      "endpoint.antivirus",
      "backup.cloud",
      "backup.restore_test",
      "link.monitoring",
      "link.carrier_claims",
      "customer.notices",
      "audit.remote_access",
      "usage.monthly_count",
      "report.technical_monthly",
    ]);
    expect(controlLabel("report.technical_monthly")).toBe("Informe técnico mensual");
  });
});
