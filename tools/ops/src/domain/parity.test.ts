import { describe, expect, it } from "vitest";

import { checkPage } from "./parity.js";

const URL = "https://vijornetworks.com/soporte-ti";
const page = (body: string, head = '<title>Soporte TI | Vijor Networks</title><link rel="canonical" href="https://vijornetworks.com/soporte-ti">'): string =>
  `<!doctype html><html lang="es-PA"><head>${head}</head><body>${body}</body></html>`;
const run = (html: string, status = 200): string[] => checkPage({ url: URL, status, html, canonicalHost: "vijornetworks.com" }).map((f) => f.code);

describe("checkPage (CONTRACT §13.1.11)", () => {
  it("T-PAR1 a clean production page", () => {
    expect(run(page("<h1>Soporte TI para tu negocio</h1><p>LATEST news</p>"))).toEqual([]);
  });
  it("T-PAR2 status other than 200", () => {
    expect(run(page("x"), 502)).toEqual(["status_not_200"]);
  });
  it("T-PAR3 missing or empty title", () => {
    expect(run(page("x", '<link rel="canonical" href="/soporte-ti">'))).toEqual(["no_title"]);
    expect(run(page("x", '<title>  </title><link rel="canonical" href="https://vijornetworks.com/">'))).toEqual(["no_title"]);
  });
  it("T-PAR4 forbidden text", () => {
    const f = checkPage({ url: URL, status: 200, html: page("TEST WP7 Cliente · VilmIA · http://localhost:3100 · DOCUMENTO DE PRUEBA"), canonicalHost: "vijornetworks.com" });
    expect(f.map((x) => x.message)).toEqual(['The page contains "TEST".', 'The page contains "VilmIA".', 'The page contains "localhost".', 'The page contains "DOCUMENTO DE PRUEBA".']);
    expect(run(page("Entorno de pruebas"))).toEqual(["forbidden_text"]);
  });
  it("T-PAR5 canonical on another host", () => {
    expect(run(page("x", "<title>t</title><link href='https://staging.vijornetworks.com/x' rel='canonical'>"))).toEqual(["canonical_host"]);
    expect(run(page("x", "<title>t</title><link rel=canonical href=http://[bad>"))).toEqual(["canonical_host"]);
    expect(run(page("x", '<title>t</title><link rel="stylesheet" href="https://cdn.example/a.css">'))).toEqual([]);
  });
  it("T-PAR6 noindex is a warning", () => {
    const f = checkPage({ url: URL, status: 200, html: page("x", '<title>t</title><meta content="noindex, nofollow" name="robots"><meta name="viewport" content="width=device-width">'), canonicalHost: "vijornetworks.com" });
    expect(f).toEqual([expect.objectContaining({ code: "noindex", severity: "warning" })]);
  });
});
