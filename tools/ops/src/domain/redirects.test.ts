import { describe, expect, it } from "vitest";

import { matchRedirect, parseRedirectCsv, renderCaddySnippet, routeMatches, WEB_SERVED_ROUTES } from "./redirects.js";

// CONTRACT §8.4 initial content of infra/caddy/legacy-redirects.csv.
const INITIAL = `from,to,code,source,note
/legal/privacidad,/privacidad,301,storefront 2026,old storefront legal pages
/legal/terminos,/terminos,301,storefront 2026,
/legal/cookies,/cookies,301,storefront 2026,
/agentes,/,301,storefront 2026,VilmIA marketing page
/agentes/*,/,301,storefront 2026,
/plataforma,/,301,storefront 2026,
/servicios,/soporte-ti,301,guess,common path
/soporte,/soporte-ti,301,guess,
/planes,/soporte-ti,301,guess,
/precios,/soporte-ti,301,guess,
/index.html,/,301,holding page,
`;
const codes = (csv: string): string[] => parseRedirectCsv(`from,to,code,source,note\n${csv}`, WEB_SERVED_ROUTES).findings.map((f) => f.code);

describe("legacy redirects (CONTRACT §8.4, §13.1.10)", () => {
  it("T-RED1 the initial CSV parses without findings", () => {
    const { entries, findings } = parseRedirectCsv(INITIAL, WEB_SERVED_ROUTES);
    expect(findings).toEqual([]);
    expect(entries).toHaveLength(11);
    expect(entries[0]).toEqual({ from: "/legal/privacidad", to: "/privacidad", code: 301, source: "storefront 2026", note: "old storefront legal pages", wildcard: false });
    expect(entries.filter((e) => e.wildcard).map((e) => e.from)).toEqual(["/agentes/*"]);
  });
  it("T-RED2 bad from", () => {
    expect(codes("legal,/,301,x,")).toEqual(["bad_from"]);
    expect(codes("/a?b=1,/,301,x,")).toEqual(["bad_from"]);
  });
  it("T-RED3 bad to (not a served route)", () => {
    expect(codes("/x,/no-existe,301,x,")).toEqual(["bad_to"]);
    expect(codes("/x,https://other.example/,301,x,")).toEqual(["bad_to"]);
    expect(codes("/x,/catalogo/negocio,308,x,")).toEqual([]);
  });
  it("T-RED4 chains are refused", () => {
    // A redirected path is never served, so a chain also fails bad_to against apps/web; checked here on its own.
    const { findings } = parseRedirectCsv("/a,/,301,x,\n/b,/a,301,x,\n", []);
    expect(findings.map((f) => [f.code, f.path])).toEqual([["chain", "/b"]]);
  });
  it("T-RED5 duplicates (trailing slash included)", () => {
    expect(codes("/x,/,301,a,\n/x/,/nosotros,301,b,")).toEqual(["duplicate"]);
  });
  it("T-RED6 * only as the final segment", () => {
    expect(codes("/a/*/b,/,301,x,")).toEqual(["wildcard_not_last"]);
    expect(codes("/a*,/,301,x,")).toEqual(["wildcard_not_last"]);
  });
  it("T-RED7 served routes are never redirected", () => {
    expect(codes("/nosotros,/,301,x,")).toEqual(["shadows_route"]);
    expect(codes("/catalogo/negocio,/,301,x,")).toEqual(["shadows_route"]);
    expect(codes("/internet/*,/,301,x,")).toEqual(["shadows_route"]);
  });
  it("T-RED8 only 301 and 308", () => {
    expect(codes("/x,/,302,x,")).toEqual(["bad_code"]);
    expect(codes("/x,/,,x,")).toEqual(["bad_code"]);
  });
  it("T-RED9 matching and the Caddy snippet", () => {
    const { entries } = parseRedirectCsv(INITIAL, WEB_SERVED_ROUTES);
    expect(matchRedirect(entries, "/legal/terminos")?.to).toBe("/terminos");
    expect(matchRedirect(entries, "/legal/terminos/")?.to).toBe("/terminos");
    expect(matchRedirect(entries, "/agentes")?.wildcard).toBe(false);
    expect(matchRedirect(entries, "/agentes/ventas/x")?.from).toBe("/agentes/*");
    expect(matchRedirect(entries, "/nosotros")).toBeNull();
    const snippet = renderCaddySnippet(entries);
    const lines = snippet.trim().split("\n");
    expect(lines[0]?.startsWith("# GENERATED")).toBe(true);
    expect(lines[1]).toBe("(legacy_redirects) {");
    expect(lines).toContain("\tredir /legal/privacidad /privacidad 301");
    expect(lines).toContain("\tredir /legal/privacidad/ /privacidad 301");
    expect(lines[lines.length - 2]).toBe("\tredir /agentes/* / 301");
    expect(lines[lines.length - 1]).toBe("}");
    expect(lines.filter((l) => l.startsWith("\tredir"))).toHaveLength(21);
  });
  it("quoted CSV fields, comments and headerless files", () => {
    const { entries, findings } = parseRedirectCsv('# comment\n\n/x,/,301,"a, b","say ""hi"", ok"\n', WEB_SERVED_ROUTES);
    expect(findings).toEqual([]);
    expect(entries[0]).toMatchObject({ source: "a, b", note: 'say "hi", ok' });
    expect(routeMatches(["/catalogo/*"], "/catalogo")).toBe(false);
    expect(routeMatches(["/catalogo/*"], "/catalogo/a/")).toBe(true);
    expect(parseRedirectCsv("/x,/zzz,301,a,", []).findings).toEqual([]);
  });
});
