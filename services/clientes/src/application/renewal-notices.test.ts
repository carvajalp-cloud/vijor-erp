import { describe, expect, it } from "vitest";

import { renewalStep } from "./renewal-notices.service.js";

describe("Plan B renewal notices", () => {
  it("steps: notice window, 30 days, 7 days, expired; nothing before the window", () => {
    expect(renewalStep(90, 60)).toBeNull();
    expect(renewalStep(60, 60)).toBe("aviso");
    expect(renewalStep(30, 60)).toBe("30");
    expect(renewalStep(7, 60)).toBe("7");
    expect(renewalStep(0, 60)).toBe("7");
    expect(renewalStep(-1, 60)).toBe("vencido");
    expect(renewalStep(20, 15)).toBe("30");
  });
});
