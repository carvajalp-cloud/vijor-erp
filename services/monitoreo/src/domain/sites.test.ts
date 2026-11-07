import { describe, expect, it } from "vitest";

import {
  type ContractFacts,
  internetServiceEnded,
  internetSites,
  isContractActive,
  unmonitoredSites,
} from "./sites.js";
import { fromPanama } from "./time.js";

const now = fromPanama(2026, 11, 12, 10, 30);
const before = new Date(now.getTime() - 60_000);
const after = new Date(now.getTime() + 60_000);

const internet = (over: Partial<ContractFacts> = {}): ContractFacts => ({
  kind: "internet",
  status: "activo",
  sites: ["Sede principal"],
  effectiveEndAt: null,
  ...over,
});

describe("isContractActive (CONTRACT §0)", () => {
  it.each([
    ["activo", null, true],
    ["por_vencer", null, true],
    ["renovado", null, true],
    ["cancelado", null, false],
    ["cancelado", after, false],
    ["activo", after, true],
    ["activo", before, false],
  ] as const)("%s with end %s → %s", (status, effectiveEndAt, expected) => {
    expect(isContractActive(internet({ status, effectiveEndAt }), now)).toBe(expected);
  });

  it("an effective end exactly now is over", () => {
    expect(isContractActive(internet({ effectiveEndAt: now }), now)).toBe(false);
  });
});

describe("internetSites (N21)", () => {
  it("lists the sites of active internet contracts once, ignoring support contracts and ended ones", () => {
    const sites = internetSites(
      [
        internet({ sites: ["Sede principal", "Bodega"] }),
        internet({ sites: ["sede principal ", "Sucursal"] }),
        internet({ sites: ["Cerrada"], status: "cancelado", effectiveEndAt: before }),
        { kind: "soporte", status: "activo", sites: ["Soporte"], effectiveEndAt: null },
        internet({ sites: ["", "  "] }),
      ],
      now,
    );
    expect(sites).toEqual(["Sede principal", "Bodega", "Sucursal"]);
  });

  it("is empty without contracts", () => {
    expect(internetSites([], now)).toEqual([]);
  });
});

describe("unmonitoredSites (N21)", () => {
  const accountSites = [
    { siteId: "s1", name: "Sede principal" },
    { siteId: "s2", name: "Bodega" },
  ];

  it("a site with an active monitor (by id or by name) is monitored", () => {
    expect(
      unmonitoredSites(["Sede principal", "Bodega", "Sucursal"], accountSites, [
        { siteId: "s1", siteName: "otro nombre", active: true },
        { siteId: "zz", siteName: "SUCURSAL", active: true },
      ]),
    ).toEqual(["Bodega"]);
  });

  it("inactive monitors do not count", () => {
    expect(
      unmonitoredSites(["Sede principal"], accountSites, [
        { siteId: "s1", siteName: "Sede principal", active: false },
      ]),
    ).toEqual(["Sede principal"]);
  });

  it("no internet sites → nothing to monitor", () => {
    expect(unmonitoredSites([], accountSites, [])).toEqual([]);
  });
});

describe("internetServiceEnded (N36)", () => {
  it("no internet contract → not ended (probes keep running)", () => {
    expect(internetServiceEnded([], now)).toBe(false);
    expect(
      internetServiceEnded(
        [{ kind: "soporte", status: "cancelado", sites: [], effectiveEndAt: before }],
        now,
      ),
    ).toBe(false);
  });

  it("ended when every internet contract's effective end passed", () => {
    expect(internetServiceEnded([internet({ status: "cancelado", effectiveEndAt: before })], now)).toBe(true);
    expect(internetServiceEnded([internet({ status: "cancelado", effectiveEndAt: now })], now)).toBe(true);
  });

  it("a cancellation effective later keeps the service until then", () => {
    expect(internetServiceEnded([internet({ status: "cancelado", effectiveEndAt: after })], now)).toBe(false);
  });

  it("cancelled without a known end counts as ended; an open contract does not", () => {
    expect(internetServiceEnded([internet({ status: "cancelado" })], now)).toBe(true);
    expect(internetServiceEnded([internet()], now)).toBe(false);
  });

  it("one live internet contract is enough", () => {
    expect(
      internetServiceEnded(
        [internet({ status: "cancelado", effectiveEndAt: before }), internet({ status: "renovado" })],
        now,
      ),
    ).toBe(false);
  });
});
