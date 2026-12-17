import { describe, expect, it } from "vitest";

import { looksLikeSupport, routeInbound } from "./routing.js";

describe("one number for sales and support (Pablo 16-12)", () => {
  it("a prospect always goes to sales", () => {
    expect(routeInbound({ customer: false, salesContext: false, openTicket: false, text: "no tengo internet" })).toBe("ventas");
  });
  it("a customer without a sales context goes to support", () => {
    expect(routeInbound({ customer: true, salesContext: false, openTicket: false, text: "ya llegó" })).toBe("soporte");
  });
  it("a customer answering a quote goes to sales (the Fidanque case)", () => {
    expect(routeInbound({ customer: true, salesContext: true, openTicket: false, text: "ya llego" })).toBe("ventas");
    expect(routeInbound({ customer: true, salesContext: true, openTicket: true, text: "¿la instalación cuánto tarda?" })).toBe("ventas");
  });
  it("a customer with a quote who reports a fault goes to support", () => {
    expect(routeInbound({ customer: true, salesContext: true, openTicket: false, text: "No tengo internet desde ayer" })).toBe("soporte");
    expect(looksLikeSupport("la impresora no imprime")).toBe(true);
    expect(looksLikeSupport("Perfecto, gracias")).toBe(false);
  });
});
