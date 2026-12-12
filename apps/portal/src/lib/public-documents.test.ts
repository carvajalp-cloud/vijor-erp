import { describe, expect, it } from "vitest";

import { isPublicDocument, routeDecision } from "./route-decision";

/** Phase 13: the document pages moved from apps/web are reachable without a session; everything else is unchanged. */
const ID = "0193f0c2-7a10-7c3e-9b61-3f2a5d8e9c01";

describe("public document pages (phase 13)", () => {
  it.each([
    `/cotizacion/${ID}`,
    `/firma/${ID}`,
    `/factura/${ID}`,
    `/cobro-automatico/${ID}`,
    `/agenda/${ID}`,
    `/api/cotizaciones/${ID}`,
    `/api/contratos/${ID}`,
    `/api/facturas/${ID}`,
    `/api/cobro-automatico/${ID}`,
    `/api/visitas/${ID}`,
    "/api/visitas",
    "/api/disponibilidad",
  ])("%s passes without a session", (path) => {
    expect(isPublicDocument(path)).toBe(true);
    expect(routeDecision(path, "?token=abc", null)).toEqual({ kind: "pass" });
  });

  it.each([
    `/api/facturas/${ID}/pdf`,
    `/api/notas-credito/${ID}/pdf`,
    "/facturas",
    "/api/tickets",
    "/cotizacion",
    `/cotizacion/${ID}/otra`,
    "/agenda",
  ])("%s still needs the customer's session", (path) => {
    expect(isPublicDocument(path)).toBe(false);
    expect(routeDecision(path, "", null).kind).not.toBe("pass");
  });
});
