import { describe, expect, it } from "vitest";

import { canonicalRedirect } from "./canonical";

describe("canonicalRedirect (phase 13)", () => {
  it("sends www to the apex keeping path and query", () => {
    expect(canonicalRedirect("www.vijornetworks.com", "/cotizar", "?plan=x")).toBe("https://vijornetworks.com/cotizar?plan=x");
    expect(canonicalRedirect("WWW.vijornetworks.com:443", "/", "")).toBe("https://vijornetworks.com/");
  });

  it("leaves the apex, previews and local hosts alone", () => {
    expect(canonicalRedirect("vijornetworks.com", "/", "")).toBeNull();
    expect(canonicalRedirect("localhost:8787", "/", "")).toBeNull();
    expect(canonicalRedirect(null, "/", "")).toBeNull();
    expect(canonicalRedirect("www.", "/", "")).toBeNull();
  });
});
