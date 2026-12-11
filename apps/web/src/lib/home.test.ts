import { describe, expect, it } from "vitest";

import { applyFlagOverrides } from "./flag-overrides";
import {
  BONO_ENDS_AT,
  bonoOpen,
  fill,
  firstYear,
  homePrices,
  installment,
  negocioSeguro,
  times,
  toCents,
  usd,
  waLink,
  withItbms,
} from "./home";

/** The 2027 catalogue as GET /services returns it (Phase 9 seed). */
const SERVICES = [
  { code: "vigilado", price: "25.00", pricing: "lista", itbmsRate: "0.0700", active: true },
  { code: "respaldo", price: "20.00", pricing: "lista", itbmsRate: "0.0700", active: true },
  { code: "seguridad", price: "35.00", pricing: "lista", itbmsRate: "0.0700", active: true },
  { code: "asistente_365", price: "7.00", pricing: "lista", itbmsRate: "0.0700", active: true },
  { code: "wifi_resenas", price: "39.00", pricing: "lista", itbmsRate: "0.0700", active: true },
  { code: "internet_vijor", price: null, pricing: "costo_mas_margen", itbmsRate: "0.0700", active: true },
  { code: "instalacion", price: "125.00", pricing: "lista", itbmsRate: "0.0700", active: true },
];

describe("home pricing", () => {
  const p = homePrices(SERVICES);

  it("reads each 2027 service price from the catalogue", () => {
    expect(p).toMatchObject({
      vigilado: "25.00",
      respaldo: "20.00",
      seguridad: "35.00",
      asistente: "7.00",
      wifi: "39.00",
      instalacion: "125.00",
    });
  });

  it("computes Negocio seguro = vigilado + seguridad + 8 × asistente_365 = 116", () => {
    expect(negocioSeguro(p)).toBe("116.00");
    expect(usd(negocioSeguro(p)!)).toBe("US$116");
  });

  it("follows the catalogue when a price changes", () => {
    const changed = homePrices(
      SERVICES.map((s) => (s.code === "asistente_365" ? { ...s, price: "8.00" } : s)),
    );
    expect(negocioSeguro(changed)).toBe("124.00");
  });

  it("hides a package when a component has no price", () => {
    expect(negocioSeguro(homePrices(SERVICES.filter((s) => s.code !== "seguridad")))).toBeNull();
    expect(homePrices([{ ...SERVICES[0]!, active: false }]).vigilado).toBeNull();
  });

  it("adds ITBMS: 25 → 26.75", () => {
    expect(withItbms("25.00", "0.0700")).toBe("26.75");
    expect(withItbms("25.00", "0.07")).toBe("26.75");
    expect(usd(withItbms("25.00", "0.07"))).toBe("US$26.75");
  });

  it("splits the installation in 3 installments: 125 / 3 → 41.67", () => {
    expect(installment("125.00")).toBe("41.67");
    expect(installment("120.00", 3)).toBe("40.00");
  });

  it("first year with Vigilado: 125 + 11 × 25 = 400 with the bonus, 425 without", () => {
    expect(firstYear(p, true)).toBe("400.00");
    expect(firstYear(p, false)).toBe("425.00");
    expect(times("25.00", 2)).toBe("50.00");
  });

  it("formats and parses money without floats", () => {
    expect(toCents("41.6")).toBe(4160);
    expect(usd("41.67")).toBe("US$41.67");
    expect(() => toCents("abc")).toThrow();
  });
});

describe("WhatsApp messages", () => {
  it("encodes the prewritten text with encodeURIComponent", () => {
    const text = "Hola, tengo un negocio y quiero el diagnóstico gratis de mi internet";
    expect(waLink("50761124242", text)).toBe(
      "https://wa.me/50761124242?text=Hola%2C%20tengo%20un%20negocio%20y%20quiero%20el%20diagn%C3%B3stico%20gratis%20de%20mi%20internet",
    );
  });

  it("fills the service and rubro templates", () => {
    expect(
      fill("Hola, me interesa {servicio} para mi negocio", { servicio: "Wifi con portal y reseñas" }),
    ).toBe("Hola, me interesa Wifi con portal y reseñas para mi negocio");
    const link = waLink(
      "50761124242",
      fill("Hola, tengo un negocio de {rubro} y quiero saber cuánto pagaría", {
        rubro: "clínicas y consultorios",
      }),
    );
    expect(link).toContain("?text=Hola%2C%20tengo%20un%20negocio%20de%20cl%C3%ADnicas%20y%20consultorios");
    expect(fill("{a} {b}", { a: 1 })).toBe("1 {b}");
  });
});

describe("launch bonus", () => {
  it("shows only with the flag ON and before 31/01/2027 23:59 Panamá", () => {
    expect(bonoOpen(true, new Date("2027-01-31T23:59:00-05:00"))).toBe(true);
    expect(bonoOpen(true, new Date("2027-02-01T00:00:00-05:00"))).toBe(false);
    expect(bonoOpen(false, new Date("2026-12-08T12:00:00-05:00"))).toBe(false);
    expect(BONO_ENDS_AT.toISOString()).toBe("2027-02-01T05:00:00.000Z");
  });
});

describe("test-only flag overrides", () => {
  it("switches flags on and off from the cookie value", () => {
    const set = applyFlagOverrides(new Set(["a", "b"]), "b=0,c=1, d=on ,e=off,bad");
    expect([...set].sort()).toEqual(["a", "c", "d"]);
    expect([...applyFlagOverrides(new Set(["a"]), undefined)]).toEqual(["a"]);
    expect([...applyFlagOverrides(new Set(["a"]), "a:0|b:1")]).toEqual(["b"]);
  });
});
