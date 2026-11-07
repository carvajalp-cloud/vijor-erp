import { createHmac, timingSafeEqual } from "node:crypto";

/** Meta signs webhook bodies with HMAC-SHA256 of the raw body using the app secret: `X-Hub-Signature-256: sha256=<hex>`. */
export function verifyMetaSignature(rawBody: Buffer | string, header: string | undefined, appSecret: string): boolean {
  if (!header?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody).digest("hex");
  const given = header.slice(7);
  if (given.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(given, "hex"), Buffer.from(expected, "hex"));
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

/** Phones match loosely: same last 8 digits (Panamá numbers), or exact. */
export function samePhone(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const da = a.replace(/\D/g, "");
  const db = b.replace(/\D/g, "");
  if (!da || !db) return false;
  return da === db || (da.length >= 8 && db.length >= 8 && da.slice(-8) === db.slice(-8));
}
