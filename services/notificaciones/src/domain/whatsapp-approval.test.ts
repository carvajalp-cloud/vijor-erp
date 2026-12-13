import { describe, expect, it } from "vitest";

import { needsFirstContactApproval } from "./whatsapp.js";

const now = new Date("2026-12-13T12:00:00Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);

describe("needsFirstContactApproval (Pablo's rule)", () => {
  it("answers freely when the customer wrote in the last 24 hours", () => {
    expect(needsFirstContactApproval({ real: true, channel: "whatsapp", lastInboundAt: hoursAgo(2), approvedAt: undefined, now })).toBe(false);
  });
  it("holds a first contact (never wrote, or wrote more than 24 hours ago)", () => {
    expect(needsFirstContactApproval({ real: true, channel: "whatsapp", lastInboundAt: undefined, approvedAt: undefined, now })).toBe(true);
    expect(needsFirstContactApproval({ real: true, channel: "whatsapp", lastInboundAt: hoursAgo(25), approvedAt: undefined, now })).toBe(true);
  });
  it("lets an authorized message go", () => {
    expect(needsFirstContactApproval({ real: true, channel: "whatsapp", lastInboundAt: undefined, approvedAt: now.toISOString(), now })).toBe(false);
  });
  it("never holds e-mail or simulated WhatsApp", () => {
    expect(needsFirstContactApproval({ real: true, channel: "email", lastInboundAt: undefined, approvedAt: undefined, now })).toBe(false);
    expect(needsFirstContactApproval({ real: false, channel: "whatsapp", lastInboundAt: undefined, approvedAt: undefined, now })).toBe(false);
  });
});
