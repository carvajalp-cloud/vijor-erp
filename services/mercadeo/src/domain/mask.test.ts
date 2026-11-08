import { describe, expect, it } from "vitest";

import { maskAddress, maskEmail, maskPhone } from "./mask.js";

describe("mask", () => {
  it("e-mail keeps the first letter and the domain", () => {
    expect(maskEmail("ana.perez@empresa.com")).toBe("a***@empresa.com");
    expect(maskEmail("Luis@Empresa.COM")).toBe("L***@empresa.com");
  });
  it("short or invalid e-mails reveal nothing of the local part", () => {
    expect(maskEmail("ab@x.com")).toBe("***@x.com");
    expect(maskEmail("a@x.com")).toBe("***@x.com");
    expect(maskEmail("sin-arroba")).toBe("***");
    expect(maskEmail("@x.com")).toBe("***");
    expect(maskEmail("ana@")).toBe("***");
  });
  it("Panamá phone", () => {
    expect(maskPhone("50761124242")).toBe("+507 6***-**42");
    expect(maskPhone("+507 6112-4242")).toBe("+507 6***-**42");
  });
  it("foreign and short phones never reveal more than 2 digits", () => {
    expect(maskPhone("14155550100")).toBe("+*********00");
    expect(maskPhone("612345")).toBe("****45");
    expect(maskPhone("6123")).toBe("****");
    expect(maskPhone("")).toBe("****");
  });
  it("maskAddress by channel", () => {
    expect(maskAddress("email", "ana.perez@empresa.com")).toBe("a***@empresa.com");
    expect(maskAddress("whatsapp", "50761124242")).toBe("+507 6***-**42");
  });
});
