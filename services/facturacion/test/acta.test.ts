import { describe, expect, it } from "vitest";

import { needsInstallation } from "../src/application/subscriptions.service.js";

describe("plan B: billing from the signed installation acta", () => {
  it("internet, a charged or a waived installation wait for the acta; support alone does not", () => {
    expect(needsInstallation(null, "internet")).toBe(true);
    expect(needsInstallation({ installationValue: "150.00", installationWaived: false }, "servicios")).toBe(true);
    expect(needsInstallation({ installationValue: null, installationWaived: true }, "servicios")).toBe(true);
    expect(needsInstallation({ installationValue: null, installationWaived: false }, "soporte")).toBe(false);
    expect(needsInstallation(null, "soporte")).toBe(false);
  });
});
