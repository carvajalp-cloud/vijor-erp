import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { LEGACY_REDIRECTS, PHASE13_REDIRECTS } from "../../next.config";

/** Phase 13: /agenda retired, tokenized document pages and their route handlers moved to the portal. */
describe("phase 13 redirects", () => {
  const by = (source: string) => PHASE13_REDIRECTS.find((r) => r.source === source);

  it("sends the retired booking page to the contact form with a 301 (no chain through /contacto)", () => {
    expect(by("/agenda")).toEqual({ source: "/agenda", destination: "/cotizar", statusCode: 301 });
  });

  it.each(["/agenda/:id", "/cotizacion/:id", "/factura/:id", "/cobro-automatico/:id", "/firma/:id"])("page %s → portal, 301", (source) => {
    expect(by(source)).toEqual({ source, destination: `https://portal.vijornetworks.com${source}`, statusCode: 301 });
  });

  it.each(["/api/cotizaciones/:id", "/api/contratos/:id", "/api/facturas/:id", "/api/cobro-automatico/:id", "/api/visitas/:id", "/api/visitas", "/api/disponibilidad"])(
    "route handler %s → portal, 308 (keeps method and body)",
    (source) => {
      expect(by(source)?.statusCode).toBe(308);
      expect(by(source)?.destination).toBe(`https://portal.vijornetworks.com${source}`);
    },
  );

  it("never redirects the lead form handler, which stays on the site", () => {
    expect(PHASE13_REDIRECTS.some((r) => r.source.startsWith("/api/leads"))).toBe(false);
  });
});

/** Phase 13: Caddy no longer fronts the site, so every legacy redirect it served must exist in next.config. */
describe("legacy redirects formerly served by Caddy", () => {
  const csv = readFileSync(new URL("../../../../infra/caddy/legacy-redirects.csv", import.meta.url), "utf8")
    .split("\n")
    .slice(1)
    .filter((l) => l.trim())
    .map((l) => l.split(",")[0]!.replace(/\/\*$/, "/:rest*"));
  const sources = new Set(LEGACY_REDIRECTS.map(([s]) => s));
  it.each(csv)("%s is redirected by the site itself", (from) => {
    expect(sources.has(from)).toBe(true);
  });
  it("no legacy redirect points to another redirected path (one hop only)", () => {
    for (const [, to] of LEGACY_REDIRECTS) expect(sources.has(to)).toBe(false);
  });
});
