import { describe, expect, it } from "vitest";

import {
  aliasValid,
  canDisable,
  changeTicketSubject,
  countUsers,
  displayNameOf,
  graphErrorCode,
  licenceAvailable,
  passwordAcceptable,
  skuName,
  upnNorm,
  upnOf,
} from "./m365.js";

const user = (upn: string, enabled = true, privileged = false) => ({ upn, enabled, privileged });

describe("Microsoft 365 rules (CONTRACT §8.2)", () => {
  it("T-G1 alias: lower case letters, digits, . _ - inside, 1..64 chars, no '..'", () => {
    expect(aliasValid("ana.perez")).toBe(true);
    expect(aliasValid("Ana")).toBe(false);
    expect(aliasValid(".ana")).toBe(false);
    expect(aliasValid("ana.")).toBe(false);
    expect(aliasValid("ana..perez")).toBe(false);
    expect(aliasValid("a")).toBe(true);
    expect(aliasValid("a".repeat(64))).toBe(true);
    expect(aliasValid("a".repeat(65))).toBe(false);
    expect(aliasValid("")).toBe(false);
    expect(aliasValid("ana perez")).toBe(false);
    expect(aliasValid("ana@x")).toBe(false);
    expect(aliasValid("ana_p-2")).toBe(true);
  });

  it("T-G2 upnOf lower-cases alias@domain; upnNorm trims and lower-cases", () => {
    expect(upnOf("ana.perez", "Empresa.com")).toBe("ana.perez@empresa.com");
    expect(upnNorm("  Ana@Empresa.COM ")).toBe("ana@empresa.com");
  });

  it("T-G3 self rule: the requester's own UPN (any case) → self; staff (requesterEmail null) → ok", () => {
    expect(canDisable({ user: user("ana@empresa.com"), requesterEmail: "ANA@Empresa.com", protectedUpns: [] })).toBe("self");
    expect(canDisable({ user: user("ana@empresa.com"), requesterEmail: null, protectedUpns: [] })).toBe("ok");
    expect(canDisable({ user: user("ana@empresa.com"), requesterEmail: "jefe@empresa.com", protectedUpns: [] })).toBe("ok");
  });

  it("T-G9 protected rule: directory role / staff list (any case) → protected; disabled + privileged → already", () => {
    expect(canDisable({ user: user("admin@empresa.com", true, true), requesterEmail: "ana@empresa.com", protectedUpns: [] })).toBe("protected");
    expect(canDisable({ user: user("jefe@empresa.com"), requesterEmail: "ana@empresa.com", protectedUpns: ["JEFE@empresa.com"] })).toBe("protected");
    expect(canDisable({ user: user("admin@empresa.com", false, true), requesterEmail: "ana@empresa.com", protectedUpns: [] })).toBe("already");
    // staff cannot disable a protected user either; protected wins over self
    expect(canDisable({ user: user("admin@empresa.com", true, true), requesterEmail: null, protectedUpns: [] })).toBe("protected");
    expect(canDisable({ user: user("admin@empresa.com", true, true), requesterEmail: "admin@empresa.com", protectedUpns: [] })).toBe("protected");
  });

  it("T-G4 licences: 25/25 none left, 24/25 one left, unknown total never blocks", () => {
    expect(licenceAvailable({ total: 25, consumed: 25 })).toBe(false);
    expect(licenceAvailable({ total: 25, consumed: 24 })).toBe(true);
    expect(licenceAvailable({ total: null, consumed: 3 })).toBe(true);
    expect(licenceAvailable({ total: 1, consumed: null })).toBe(true);
    expect(licenceAvailable({ total: 0, consumed: null })).toBe(false);
  });

  it("T-G5 counts: licensed = enabled with a SKU, enabled = accountEnabled", () => {
    const users = [
      { accountEnabled: true, skuIds: ["s1"] },
      { accountEnabled: true, skuIds: [] },
      { accountEnabled: false, skuIds: ["s1"] },
    ];
    expect(countUsers(users)).toEqual({ licensedUsers: 1, enabledUsers: 2 });
    expect(countUsers([])).toEqual({ licensedUsers: 0, enabledUsers: 0 });
  });

  it("T-G6 'already exists' → m365_usuario_existe", () => {
    expect(graphErrorCode(400, "Request_BadRequest", "Another object with the same value for property userPrincipalName already exists.")).toBe("m365_usuario_existe");
    expect(graphErrorCode(409, "Conflict", "")).toBe("m365_usuario_existe");
  });

  it("T-G7 the rest of the §6 error table", () => {
    expect(graphErrorCode(403, "Authorization_RequestDenied", "")).toBe("m365_sin_permiso");
    expect(graphErrorCode(401, "Authorization_RequestDenied", "")).toBe("m365_sin_permiso");
    expect(graphErrorCode(429, "", "")).toBe("m365_no_disponible");
    expect(graphErrorCode(0, "timeout", "")).toBe("m365_no_disponible");
    expect(graphErrorCode(503, "serviceUnavailable", "")).toBe("m365_no_disponible");
    expect(graphErrorCode(504, "", "")).toBe("m365_no_disponible");
    expect(graphErrorCode(400, "CountViolation", "")).toBe("m365_sin_licencias");
    expect(graphErrorCode(400, "Request_BadRequest", "License assignment failed")).toBe("m365_sin_licencias");
    expect(graphErrorCode(400, "Request_BadRequest", "Subscription does not have any available licenses.")).toBe("m365_sin_licencias");
    expect(graphErrorCode(404, "Request_ResourceNotFound", "")).toBe("m365_no_encontrado");
    expect(graphErrorCode(500, "x", "")).toBe("m365_error");
    expect(graphErrorCode(400, "Request_BadRequest", "Invalid value")).toBe("m365_error");
  });

  it("T-G8 password: 12-64 chars, no spaces, three character classes", () => {
    expect(passwordAcceptable("Abcdefgh1234")).toBe(true);
    expect(passwordAcceptable("abcdefghijkl")).toBe(false);
    expect(passwordAcceptable("Abc 1234567!")).toBe(false);
    expect(passwordAcceptable("Ab1!")).toBe(false);
    expect(passwordAcceptable(`Ab1${"x".repeat(62)}`)).toBe(false);
    expect(passwordAcceptable("abcdefgh123!")).toBe(true);
  });

  it("displayNameOf trims and collapses spaces, max 120 chars", () => {
    expect(displayNameOf("  Ana  María ", " Pérez ")).toBe("Ana María Pérez");
    expect(displayNameOf("A".repeat(100), "B".repeat(100))).toHaveLength(120);
  });

  it("changeTicketSubject and skuName", () => {
    expect(changeTicketSubject("alta", "Ana@Empresa.com")).toBe("Microsoft 365: alta de ana@empresa.com");
    expect(changeTicketSubject("baja", "ana@empresa.com")).toBe("Microsoft 365: baja de ana@empresa.com");
    expect(skuName("O365_BUSINESS_ESSENTIALS")).toBe("Microsoft 365 Empresa Básico");
    expect(skuName("O365_BUSINESS_PREMIUM")).toBe("Microsoft 365 Empresa Estándar");
    expect(skuName("SPB")).toBe("Microsoft 365 Empresa Premium");
    expect(skuName("ENTERPRISEPACK")).toBe("ENTERPRISEPACK");
  });
});
