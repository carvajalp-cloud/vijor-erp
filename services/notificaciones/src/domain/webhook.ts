import { createHmac, timingSafeEqual } from "node:crypto";

import { waId } from "./templates.js";

/**
 * Meta signs webhook bodies with HMAC-SHA256 of the raw body using the app secret: `X-Hub-Signature-256: sha256=<hex>`.
 * Fails closed (never throws): anything but 64 hex digits is rejected before the timing-safe comparison, because
 * `Buffer.from(…, "hex")` stops at the first invalid pair and `timingSafeEqual` throws on a length mismatch (HTTP 500).
 */
export function verifyMetaSignature(rawBody: Buffer | string, header: string | undefined, appSecret: string): boolean {
  if (!header?.startsWith("sha256=")) return false;
  const given = header.slice(7);
  if (!/^[0-9a-f]{64}$/i.test(given)) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody).digest();
  const actual = Buffer.from(given, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export interface InboundMessage {
  messageId: string;
  from: string; // wa id (digits)
  profileName?: string | undefined;
  text?: string | undefined;
  mediaType?: string | undefined;
  timestamp: Date;
}
export interface StatusUpdate {
  providerId: string;
  status: "sent" | "delivered" | "read" | "failed";
  error?: string | undefined;
}

const str = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : fallback);

/** Extracts messages and status updates from a WhatsApp Cloud API webhook payload (entry[].changes[].value). */
export function parseWebhook(payload: unknown): { messages: InboundMessage[]; statuses: StatusUpdate[] } {
  const messages: InboundMessage[] = [];
  const statuses: StatusUpdate[] = [];
  const entries = (payload as { entry?: unknown[] })?.entry ?? [];
  for (const entry of entries) {
    const changes = (entry as { changes?: unknown[] }).changes ?? [];
    for (const change of changes) {
      const value = (change as { value?: Record<string, unknown> }).value ?? {};
      const contacts = (value["contacts"] as { wa_id?: string; profile?: { name?: string } }[] | undefined) ?? [];
      for (const m of (value["messages"] as Record<string, unknown>[] | undefined) ?? []) {
        const from = str(m["from"]);
        const id = str(m["id"]);
        if (!from || !id) continue;
        const type = str(m["type"], "text");
        const text = type === "text" ? (m["text"] as { body?: string } | undefined)?.body : type === "button" ? (m["button"] as { text?: string } | undefined)?.text : type === "interactive" ? JSON.stringify(m["interactive"]) : undefined;
        const ts = Number(m["timestamp"]);
        messages.push({
          messageId: id,
          from,
          profileName: contacts.find((c) => c.wa_id === from)?.profile?.name,
          text: text?.slice(0, 4000),
          mediaType: type === "text" ? undefined : type,
          timestamp: Number.isFinite(ts) && ts > 0 ? new Date(ts * 1000) : new Date(),
        });
      }
      for (const s of (value["statuses"] as Record<string, unknown>[] | undefined) ?? []) {
        const id = str(s["id"]);
        const status = str(s["status"]);
        if (!id || !["sent", "delivered", "read", "failed"].includes(status)) continue;
        const errors = s["errors"] as { title?: string; message?: string }[] | undefined;
        statuses.push({ providerId: id, status: status as StatusUpdate["status"], error: errors?.[0]?.message ?? errors?.[0]?.title });
      }
    }
  }
  return { messages, statuses };
}

/**
 * Phones match when they are the same WhatsApp id (N24: `waId` adds "507" to a 7–8 digit Panamá number, so the landline
 * "260-1234" is the Meta id "5072601234" the system itself sends to), or loosely when both were typed with at least
 * 8 digits and share the last 8 (a Panamá mobile with or without "507", "+" or "00"). The loose rule uses the digits as
 * typed: the "507" added to a 7-digit number never takes part in it ("260-1234" is not "7260-1234").
 */
export function samePhone(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const da = a.replace(/\D/g, "");
  const db = b.replace(/\D/g, "");
  if (!da || !db) return false;
  return waId(da) === waId(db) || (da.length >= 8 && db.length >= 8 && da.slice(-8) === db.slice(-8));
}
