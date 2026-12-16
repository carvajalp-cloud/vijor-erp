import { NextResponse } from "next/server";

import { api } from "@/lib/api";

/** O12: the live WhatsApp view polls this (the same rights as the messages page; never cached). */
export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  try {
    const rows = await api<unknown[]>("notificaciones", "/messages?channel=whatsapp&limit=300");
    return NextResponse.json(rows, { headers: { "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "unavailable" }, { status: 502 });
  }
}
