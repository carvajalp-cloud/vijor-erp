import { describe, expect, it } from "vitest";

import { contactByPhone, digits, samePhone } from "./phone.js";

describe("phones (copy of notificaciones samePhone)", () => {
  it("compares the last 8 digits or the exact digits", () => {
    expect(samePhone("6123-4567", "50761234567")).toBe(true);
    expect(samePhone("+507 6123 4567", "507-6123-4567")).toBe(true);
    expect(samePhone("61234567", "61234568")).toBe(false);
    expect(samePhone("1234567", "1234567")).toBe(true);
    expect(samePhone("1234567", "91234567")).toBe(false);
  });

  it("matches a 7-digit landline with the Meta id waId() sends to, without new loose matches (N24, NOTIFICACIONES-2)", () => {
    expect(samePhone("260-1234", "5072601234")).toBe(true);
    expect(samePhone("5072601234", "260-1234")).toBe(true);
    expect(samePhone("260-1234", "+507 260-1234")).toBe(true);
    expect(samePhone("2601234", "260-1234")).toBe(true);
    expect(samePhone("0050761124242", "6112-4242")).toBe(true);
    expect(samePhone("260-1234", "260-1235")).toBe(false);
    // the "507" added to a landline never feeds the last-8 rule: "7" + the landline is another number
    expect(samePhone("260-1234", "7260-1234")).toBe(false);
    expect(samePhone("260-1234", "+506 7260-1234")).toBe(false);
    expect(samePhone("260-1234", "50772601234")).toBe(false);
  });

  it("never matches missing or digit-less phones", () => {
    expect(samePhone(null, "x")).toBe(false);
    expect(samePhone("61234567", undefined)).toBe(false);
    expect(samePhone("abc", "def")).toBe(false);
    expect(samePhone("sin número", "sin número")).toBe(false);
  });

  it("digits", () => {
    expect(digits("+507 6123-4567")).toBe("50761234567");
    expect(digits(null)).toBe("");
    expect(digits(undefined)).toBe("");
  });

  it("finds the contact of a WhatsApp sender", () => {
    const contacts = [{ name: "A", phone: "6000-0000" }, { name: "B" }, { name: "C", phone: "+507 6123-4567" }];
    expect(contactByPhone(contacts, "50761234567")?.name).toBe("C");
    expect(contactByPhone(contacts, "50769999999")).toBeUndefined();
    const landline = { phone: "260-1234" };
    expect(contactByPhone([landline], "5072601234")).toBe(landline);
  });
});
