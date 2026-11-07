import { createHmac } from "node:crypto";

import { describe, expect, it } from "vitest";

import { fmtRange, render } from "./templates.js";
import { parseWebhook, samePhone, verifyMetaSignature } from "./webhook.js";

describe("templates", () => {
  it("renders variables and never prints undefined", () => {
    expect(render("Hola {{name}}, tu código es {{code}}.{{missing}}", { name: "Ana", code: 123456 })).toBe("Hola Ana, tu código es 123456.");
  });
  it("formats Panamá time ranges", () => {
    expect(fmtRange("2026-11-13T13:00:00.000Z", 120)).toMatch(/8:00.*10:00/);
  });
});

describe("Meta webhook", () => {
  const secret = "app-secret";
  const body = JSON.stringify({
    entry: [
      {
        changes: [
          {
            value: {
              contacts: [{ wa_id: "50761124242", profile: { name: "Ana" } }],
              messages: [{ id: "wamid.1", from: "50761124242", type: "text", timestamp: "1762466400", text: { body: "Hola, necesito internet" } }],
              statuses: [{ id: "wamid.out1", status: "delivered" }],
            },
          },
        ],
      },
    ],
  });

  it("verifies the HMAC signature", () => {
    const sig = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
    expect(verifyMetaSignature(body, sig, secret)).toBe(true);
    expect(verifyMetaSignature(body, sig, "other")).toBe(false);
    expect(verifyMetaSignature(body, undefined, secret)).toBe(false);
    expect(verifyMetaSignature(body, "sha256=00", secret)).toBe(false);
  });

  it("parses messages and statuses", () => {
    const { messages, statuses } = parseWebhook(JSON.parse(body));
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ messageId: "wamid.1", from: "50761124242", profileName: "Ana", text: "Hola, necesito internet" });
    expect(messages[0]!.timestamp.toISOString()).toBe("2025-11-06T22:00:00.000Z");
    expect(statuses).toEqual([{ providerId: "wamid.out1", status: "delivered", error: undefined }]);
    expect(parseWebhook({})).toEqual({ messages: [], statuses: [] });
  });

  it("matches Panamá phones by their last 8 digits", () => {
    expect(samePhone("+50761124242", "50761124242")).toBe(true);
    expect(samePhone("6112-4242", "50761124242")).toBe(true);
    expect(samePhone("+50761124242", "+50761124243")).toBe(false);
    expect(samePhone(null, "1")).toBe(false);
  });
});
