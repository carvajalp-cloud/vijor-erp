import { describe, expect, it } from "vitest";

import { finding, hasErrors, isRecord, str } from "./findings.js";

describe("findings helpers", () => {
  it("builds findings with error as the default severity", () => {
    expect(finding("x", "p", "m")).toEqual({ code: "x", path: "p", message: "m", severity: "error" });
    expect(finding("x", "p", "m", "warning").severity).toBe("warning");
  });
  it("hasErrors ignores warnings", () => {
    expect(hasErrors([])).toBe(false);
    expect(hasErrors([finding("a", "p", "m", "warning")])).toBe(false);
    expect(hasErrors([finding("a", "p", "m", "warning"), finding("b", "p", "m")])).toBe(true);
  });
  it("isRecord and str", () => {
    expect(isRecord({})).toBe(true);
    expect(isRecord([])).toBe(false);
    expect(isRecord(null)).toBe(false);
    expect(isRecord("x")).toBe(false);
    expect(str({ a: "b" }, "a")).toBe("b");
    expect(str({ a: 1 }, "a")).toBeUndefined();
    expect(str(null, "a")).toBeUndefined();
  });
});
