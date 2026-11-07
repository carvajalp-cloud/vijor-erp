import { describe, expect, it } from "vitest";

import { clip, fmtDateTime, fmtWhen, whatsappDigits } from "./text.js";
import { fromPanama } from "./time.js";

describe("clip", () => {
  it("keeps short text and cuts long text with an ellipsis inside the bound", () => {
    expect(clip("hola", 10)).toBe("hola");
    expect(clip("abcdefghij", 10)).toBe("abcdefghij");
    const cut = clip("abcdefghijk", 10);
    expect(cut).toBe("abcdefghi…");
    expect(cut.length).toBe(10);
  });

  it("never splits an emoji (surrogate pair) and stays within the UTF-16 bound", () => {
    const text = "ab😀😀😀";
    const cut = clip(text, 5);
    expect(cut).toBe("ab😀…");
    expect(cut.length).toBeLessThanOrEqual(5);
    expect(clip("😀😀😀", 2)).toBe("…");
  });
});

describe("whatsappDigits", () => {
  it("returns the digits of a usable number", () => {
    expect(whatsappDigits("+507 6112-4242")).toBe("50761124242");
    expect(whatsappDigits("6112-0000")).toBe("61120000");
  });

  it("rejects what the events cannot carry", () => {
    expect(whatsappDigits(undefined)).toBeNull();
    expect(whatsappDigits(null)).toBeNull();
    expect(whatsappDigits("")).toBeNull();
    expect(whatsappDigits("12-34")).toBeNull();
    expect(whatsappDigits("1".repeat(21))).toBeNull();
    expect(whatsappDigits("1".repeat(20))).toBe("1".repeat(20));
  });
});

describe("Panamá dates in Spanish", () => {
  it("fmtWhen names the weekday, the month and a 12-hour time", () => {
    expect(fmtWhen(fromPanama(2026, 11, 13, 8, 0))).toBe("viernes 13 de noviembre, 8:00 a. m.");
    expect(fmtWhen(fromPanama(2026, 11, 16, 15, 30))).toBe("lunes 16 de noviembre, 3:30 p. m.");
    expect(fmtWhen(fromPanama(2026, 11, 11, 12, 0))).toBe("miércoles 11 de noviembre, 12:00 p. m.");
    expect(fmtWhen(fromPanama(2026, 11, 14, 0, 5))).toBe("sábado 14 de noviembre, 12:05 a. m.");
    expect(fmtWhen(new Date("2027-01-01T04:59:00.000Z"))).toBe("jueves 31 de diciembre, 11:59 p. m.");
  });

  it("fmtDateTime is dd/mm/yyyy hh:mm", () => {
    expect(fmtDateTime(fromPanama(2026, 11, 5, 7, 0))).toBe("05/11/2026 07:00");
    expect(fmtDateTime(new Date("2026-12-01T03:00:00.000Z"))).toBe("30/11/2026 22:00");
  });
});
