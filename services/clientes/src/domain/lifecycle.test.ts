import { describe, expect, it } from "vitest";

import {
  CANCELLATION_MESSAGES,
  activeAt,
  addMonths,
  billingStatusChange,
  cancellationPlan,
  dayAfterPa,
  daysLeft,
  effectiveEnd,
  expiryDue,
  inForceAt,
  isIsoDate,
  isoDatePa,
  itemsAutoRenew,
  noticeDue,
  renew,
  renewalDue,
  serviceEnded,
  withinGuarantee,
} from "./lifecycle.js";

const d = (s: string) => new Date(s);

describe("contract lifecycle", () => {
  const start = d("2026-11-06T15:00:00Z");
  const end = addMonths(start, 12);

  it("12-month term", () => {
    expect(end.toISOString()).toBe("2027-11-06T15:00:00.000Z");
    expect(addMonths(d("2027-01-31T00:00:00Z"), 1).toISOString()).toBe("2027-02-28T00:00:00.000Z");
  });

  it("60-day notice is due once inside the window", () => {
    const c = { endAt: end, noticeSentAt: null, status: "activo" };
    expect(noticeDue(c, d("2027-08-01T00:00:00Z"))).toBe(false); // 97 days left
    expect(noticeDue(c, d("2027-09-10T00:00:00Z"))).toBe(true); // 58 days left
    expect(daysLeft(end, d("2027-09-07T15:00:00Z"))).toBe(60);
    expect(noticeDue({ ...c, noticeSentAt: d("2027-09-10T00:00:00Z") }, d("2027-09-11T00:00:00Z"))).toBe(false);
    expect(noticeDue({ ...c, status: "cancelado" }, d("2027-09-10T00:00:00Z"))).toBe(false);
  });

  it("auto-renews at the end of term unless cancelled", () => {
    const c = { endAt: end, autoRenew: true, status: "activo", termMonths: 12 };
    expect(renewalDue(c, d("2027-11-06T14:59:00Z"))).toBe(false);
    expect(renewalDue(c, d("2027-11-06T15:00:00Z"))).toBe(true);
    expect(renewalDue({ ...c, autoRenew: false }, d("2027-11-07T00:00:00Z"))).toBe(false);
    expect(renewalDue({ ...c, status: "cancelado" }, d("2027-11-07T00:00:00Z"))).toBe(false);
    expect(renew(c).toISOString()).toBe("2028-11-06T15:00:00.000Z");
  });

  it("first-month guarantee: cancelling within 30 days ends immediately and flags the credit", () => {
    expect(withinGuarantee(start, d("2026-12-06T15:00:00Z"))).toBe(true);
    expect(withinGuarantee(start, d("2026-12-06T15:00:01Z"))).toBe(false);
    expect(effectiveEnd({ startAt: start, endAt: end }, d("2026-11-20T00:00:00Z")).toISOString()).toBe("2026-11-20T00:00:00.000Z");
    expect(effectiveEnd({ startAt: start, endAt: end }, d("2027-03-01T00:00:00Z")).toISOString()).toBe(end.toISOString());
  });

  it("active at an instant: open status, already started, not past the effective end (CONTRACT §0)", () => {
    const c = { status: "activo", startAt: start, effectiveEndAt: null };
    expect(activeAt(c, d("2026-11-06T15:00:00Z"))).toBe(true);
    expect(activeAt(c, d("2026-11-06T14:59:59Z"))).toBe(false);
    expect(activeAt({ ...c, status: "renovado" }, d("2027-12-01T00:00:00Z"))).toBe(true);
    expect(activeAt({ ...c, status: "por_vencer" }, d("2027-10-01T00:00:00Z"))).toBe(true);
    expect(activeAt({ ...c, status: "cancelado", effectiveEndAt: end }, d("2027-01-01T00:00:00Z"))).toBe(false);
    expect(activeAt({ ...c, effectiveEndAt: d("2026-12-01T00:00:00Z") }, d("2026-11-30T23:59:59Z"))).toBe(true);
    expect(activeAt({ ...c, effectiveEndAt: d("2026-12-01T00:00:00Z") }, d("2026-12-01T00:00:00Z"))).toBe(false);
  });

  // a cancellation as cancel() stores it
  const cancelledAt = (at: Date) => ({ status: "cancelado", effectiveEndAt: effectiveEnd({ startAt: start, endAt: end }, at), withinGuarantee: withinGuarantee(start, at) });

  it("in force: an open status, or a cancellation outside the guarantee until the end of the term (trap #46)", () => {
    const open = { effectiveEndAt: null, withinGuarantee: null };
    expect(inForceAt({ ...open, status: "activo" }, d("2030-01-01T00:00:00Z"))).toBe(true);
    expect(inForceAt({ ...open, status: "por_vencer" }, start)).toBe(true);
    expect(inForceAt({ ...open, status: "renovado" }, start)).toBe(true);
    const late = cancelledAt(d("2027-03-01T00:00:00Z"));
    expect(late).toEqual({ status: "cancelado", effectiveEndAt: end, withinGuarantee: false });
    expect(inForceAt(late, d("2027-03-01T00:00:00Z"))).toBe(true);
    expect(inForceAt(late, d("2027-11-06T14:59:59Z"))).toBe(true);
    expect(inForceAt(late, end)).toBe(false);
    expect(inForceAt({ status: "cancelado", effectiveEndAt: null, withinGuarantee: false }, start)).toBe(false);
  });

  it("a cancellation inside the guarantee ends the service at once, even against an earlier instant (concurrent cancellations)", () => {
    const early = cancelledAt(d("2026-11-20T00:00:00.002Z"));
    expect(early).toEqual({ status: "cancelado", effectiveEndAt: d("2026-11-20T00:00:00.002Z"), withinGuarantee: true });
    expect(inForceAt(early, d("2026-11-20T00:00:00.002Z"))).toBe(false);
    expect(inForceAt(early, d("2026-11-20T00:00:00.001Z"))).toBe(false);
  });

  it("the account's service ends only when no contract is in force any more (trap #45)", () => {
    const late = cancelledAt(d("2027-03-01T00:00:00Z"));
    const early = cancelledAt(d("2026-11-20T00:00:00Z"));
    expect(serviceEnded([early], d("2026-11-20T00:00:00Z"))).toBe(true);
    expect(serviceEnded([late, early], d("2027-03-01T00:00:00Z"))).toBe(false);
    expect(serviceEnded([late, early], end)).toBe(true);
    expect(serviceEnded([early, { status: "renovado", effectiveEndAt: null, withinGuarantee: null }], d("2028-01-01T00:00:00Z"))).toBe(false);
    expect(serviceEnded([], start)).toBe(false); // an account without contracts is never closed by this rule
  });
});

describe("Panamá dates (UTC−5 all year)", () => {
  it("isoDatePa reads the Panamá calendar day", () => {
    expect(isoDatePa(d("2027-01-07T04:59:59Z"))).toBe("2027-01-06");
    expect(isoDatePa(d("2027-01-07T05:00:00Z"))).toBe("2027-01-07");
    expect(isoDatePa(d("2027-07-01T03:00:00Z"))).toBe("2027-06-30"); // no DST
  });

  it("dayAfterPa is 00:00 Panamá (05:00 UTC) of the next day, across month and year ends", () => {
    expect(dayAfterPa("2027-03-15").toISOString()).toBe("2027-03-16T05:00:00.000Z");
    expect(dayAfterPa("2027-02-28").toISOString()).toBe("2027-03-01T05:00:00.000Z");
    expect(dayAfterPa("2027-12-31").toISOString()).toBe("2028-01-01T05:00:00.000Z");
  });

  it("isIsoDate accepts only real calendar dates", () => {
    expect(isIsoDate("2027-02-28")).toBe(true);
    expect(isIsoDate("2028-02-29")).toBe(true);
    expect(isIsoDate("2027-02-29")).toBe(false);
    expect(isIsoDate("2027-13-01")).toBe(false);
    expect(isIsoDate("2027-1-01")).toBe(false);
    expect(isIsoDate("hoy")).toBe(false);
  });
});

describe("cancellationPlan (CONTRACT §7.2.2, template 2026-11-A1)", () => {
  const start = d("2026-11-06T15:00:00Z");
  const end = addMonths(start, 12); // 2027-11-06T15:00Z
  const c = { startAt: start, endAt: end };
  const later = d("2027-03-01T15:00:00Z"); // Panamá 2027-03-01, outside the guarantee
  const admin = { byAdmin: true };

  it("inside the guarantee: effective now, exit garantia, body exit and date ignored (and said so)", () => {
    const at = d("2026-11-20T12:00:00Z");
    expect(cancellationPlan(c, admin, at)).toEqual({ ok: true, exit: "garantia", effectiveAt: at, withinGuarantee: true, inputIgnored: false });
    expect(cancellationPlan(c, { ...admin, exit: "anticipada", effectiveDate: "2027-01-31" }, at)).toEqual({ ok: true, exit: "garantia", effectiveAt: at, withinGuarantee: true, inputIgnored: true });
    expect(cancellationPlan(c, { byAdmin: false, exit: "incumplimiento_proveedor" }, at)).toMatchObject({ ok: true, exit: "garantia", inputIgnored: true });
    expect(cancellationPlan(c, { ...admin, effectiveDate: "2026-12-01" }, at)).toMatchObject({ ok: true, exit: "garantia", inputIgnored: true });
    // the 30 x 24 h edge
    expect(cancellationPlan(c, admin, d("2026-12-06T15:00:00Z"))).toMatchObject({ exit: "garantia" });
    expect(cancellationPlan(c, admin, d("2026-12-06T15:00:01Z"))).toMatchObject({ exit: "no_renovacion" });
  });

  it("no exit and no date → no_renovacion at the end of the term (Phase-2 behaviour)", () => {
    expect(cancellationPlan(c, { ...admin, reason: "cierra la oficina" }, later)).toEqual({ ok: true, exit: "no_renovacion", effectiveAt: end, withinGuarantee: false, inputIgnored: false });
    expect(cancellationPlan(c, { ...admin, exit: "no_renovacion" }, later)).toMatchObject({ ok: true, exit: "no_renovacion", effectiveAt: end });
  });

  it("no_renovacion with a date → 400 fecha_no_aplica", () => {
    expect(cancellationPlan(c, { ...admin, exit: "no_renovacion", effectiveDate: "2027-05-31" }, later)).toEqual({
      ok: false,
      status: 400,
      code: "fecha_no_aplica",
      message: "La no renovación termina al vencimiento; no lleva fecha.",
    });
  });

  it.each(["anticipada", "salida_sla", "incumplimiento_proveedor"] as const)("%s: effective 00:00 Panamá of the day after the date", (exit) => {
    const r = cancellationPlan(c, { ...admin, exit, effectiveDate: "2027-05-31", reason: "TEST motivo" }, later);
    expect(r).toEqual({ ok: true, exit, effectiveAt: d("2027-06-01T05:00:00Z"), withinGuarantee: false, inputIgnored: false });
  });

  it.each(["anticipada", "salida_sla", "incumplimiento_proveedor"] as const)("%s without a date → 400 fecha_requerida", (exit) => {
    expect(cancellationPlan(c, { ...admin, exit, reason: "TEST motivo" }, later)).toMatchObject({ ok: false, status: 400, code: "fecha_requerida" });
  });

  it("no exit with a date reads as anticipada (billing's reading of an absent exit)", () => {
    expect(cancellationPlan(c, { ...admin, effectiveDate: "2027-04-30" }, later)).toMatchObject({ ok: true, exit: "anticipada", effectiveAt: d("2027-05-01T05:00:00Z") });
  });

  it("the date may be today's Panamá date, never the day before (Panamá date edges)", () => {
    // 2027-03-02T03:00Z is still 2027-03-01 in Panamá
    const lateNight = d("2027-03-02T03:00:00Z");
    expect(cancellationPlan(c, { ...admin, exit: "anticipada", effectiveDate: "2027-03-01" }, lateNight)).toMatchObject({ ok: true, effectiveAt: d("2027-03-02T05:00:00Z") });
    expect(cancellationPlan(c, { ...admin, exit: "anticipada", effectiveDate: "2027-02-28" }, lateNight)).toEqual({
      ok: false,
      status: 400,
      code: "fecha_pasada",
      message: "La fecha de término no puede ser anterior al aviso.",
    });
    // 05:00Z is already the next Panamá day
    expect(cancellationPlan(c, { ...admin, exit: "anticipada", effectiveDate: "2027-03-01" }, d("2027-03-02T05:00:00Z"))).toMatchObject({ ok: false, code: "fecha_pasada" });
  });

  it("the effective instant may reach the end of the term, never pass it → 400 fecha_posterior_vencimiento", () => {
    // end = 2027-11-06T15:00Z; the day after 2027-11-05 starts at 2027-11-06T05:00Z, before the end
    expect(cancellationPlan(c, { ...admin, exit: "anticipada", effectiveDate: "2027-11-05" }, later)).toMatchObject({ ok: true, effectiveAt: d("2027-11-06T05:00:00Z") });
    expect(cancellationPlan(c, { ...admin, exit: "anticipada", effectiveDate: "2027-11-06" }, later)).toEqual({
      ok: false,
      status: 400,
      code: "fecha_posterior_vencimiento",
      message: "La fecha es posterior al vencimiento: usa «No renovar».",
    });
    // a term that ends exactly at 00:00 Panamá: the last day before it is allowed
    const midnightEnd = { startAt: start, endAt: d("2027-11-07T05:00:00Z") };
    expect(cancellationPlan(midnightEnd, { ...admin, exit: "salida_sla", effectiveDate: "2027-11-06" }, later)).toMatchObject({ ok: true, effectiveAt: d("2027-11-07T05:00:00Z") });
  });

  it("an impossible date → 400 fecha_invalida", () => {
    expect(cancellationPlan(c, { ...admin, exit: "anticipada", effectiveDate: "2027-02-30" }, later)).toMatchObject({ ok: false, status: 400, code: "fecha_invalida" });
  });

  it("incumplimiento_proveedor: admin only (403) and a reason (400 motivo_requerido)", () => {
    expect(cancellationPlan(c, { byAdmin: false, exit: "incumplimiento_proveedor", effectiveDate: "2027-05-31", reason: "TEST" }, later)).toMatchObject({ ok: false, status: 403, code: "solo_admin" });
    expect(cancellationPlan(c, { ...admin, exit: "incumplimiento_proveedor", effectiveDate: "2027-05-31" }, later)).toMatchObject({ ok: false, status: 400, code: "motivo_requerido" });
    expect(cancellationPlan(c, { ...admin, exit: "incumplimiento_proveedor", effectiveDate: "2027-05-31", reason: "   " }, later)).toMatchObject({ ok: false, code: "motivo_requerido" });
    // the other exits need neither
    expect(cancellationPlan(c, { byAdmin: false, exit: "salida_sla", effectiveDate: "2027-05-31" }, later)).toMatchObject({ ok: true, exit: "salida_sla" });
  });

  it("a renewed contract: an early exit up to the renewed end", () => {
    const renewed = { startAt: start, endAt: addMonths(end, 12) };
    expect(cancellationPlan(renewed, { ...admin, exit: "anticipada", effectiveDate: "2028-01-31" }, d("2027-12-01T15:00:00Z"))).toMatchObject({ ok: true, effectiveAt: d("2028-02-01T05:00:00Z") });
  });

  it("every refusal carries its Spanish message", () => {
    for (const [code, message] of Object.entries(CANCELLATION_MESSAGES)) expect(message.length, code).toBeGreaterThan(10);
  });
});

describe("billingStatusChange (P16, CONTRACT §7.2.4)", () => {
  it.each([
    { current: "activo", target: "suspendido", next: "suspendido" },
    { current: "suspendido", target: "activo", next: "activo" },
    { current: "suspendido", target: "suspendido", next: null },
    { current: "activo", target: "activo", next: null },
    { current: "cancelado", target: "suspendido", next: null },
    { current: "cancelado", target: "activo", next: null },
  ] as const)("$current + $target → $next", ({ current, target, next }) => {
    expect(billingStatusChange(current, target)).toBe(next);
  });
});

describe("A3: the productos row (ADR-0017)", () => {
  const start = d("2026-11-21T15:00:00Z");
  const end = addMonths(start, 12);

  it("renews only with a monthly line", () => {
    expect(itemsAutoRenew([{ billing: "unico" }, { billing: "unico" }])).toBe(false);
    expect(itemsAutoRenew([{ billing: "unico" }, { billing: "mensual" }])).toBe(true);
    expect(itemsAutoRenew([])).toBe(false);
  });

  it("no renewal notice when it does not renew; the notice of a renewing row is unchanged", () => {
    const c = { endAt: end, noticeSentAt: null, status: "activo" };
    const inWindow = d("2027-10-01T00:00:00Z");
    expect(noticeDue({ ...c, autoRenew: false }, inWindow)).toBe(false);
    expect(noticeDue({ ...c, autoRenew: true }, inWindow)).toBe(true);
    expect(noticeDue(c, inWindow)).toBe(true);
  });

  it("a row that does not renew expires at the end of its term, once, and only while open", () => {
    const c = { endAt: end, autoRenew: false, status: "activo" };
    expect(expiryDue(c, d("2027-11-21T14:59:59Z"))).toBe(false);
    expect(expiryDue(c, end)).toBe(true);
    expect(expiryDue({ ...c, status: "por_vencer" }, end)).toBe(true);
    expect(expiryDue({ ...c, status: "cancelado" }, end)).toBe(false);
    expect(expiryDue({ ...c, autoRenew: true }, end)).toBe(false);
    expect(renewalDue(c, end)).toBe(false);
  });

  it("the first-month guarantee never applies to the productos row", () => {
    const c = { startAt: start, endAt: end };
    const at = d("2026-11-25T15:00:00Z");
    expect(cancellationPlan(c, { byAdmin: true }, at)).toMatchObject({ ok: true, exit: "garantia", withinGuarantee: true });
    expect(cancellationPlan(c, { byAdmin: true, guarantee: false }, at)).toEqual({ ok: true, exit: "no_renovacion", effectiveAt: end, withinGuarantee: false, inputIgnored: false });
    const early = cancellationPlan(c, { byAdmin: true, guarantee: false, exit: "anticipada", effectiveDate: "2026-11-30" }, at);
    expect(early).toEqual({ ok: true, exit: "anticipada", effectiveAt: dayAfterPa("2026-11-30"), withinGuarantee: false, inputIgnored: false });
    expect(cancellationPlan(c, { byAdmin: true, guarantee: false, exit: "anticipada" }, at)).toMatchObject({ ok: false, code: "fecha_requerida" });
  });
});
