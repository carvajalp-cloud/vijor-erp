"use client";

import { useEffect, useMemo, useState } from "react";

import { MSG_STATUS, dateTime } from "@/lib/format";

export interface WaMessage { id: string; direction: "in" | "out"; toAddr: string; fromAddr: string | null; templateCode: string | null; body: string; status: string; error: string | null; at: string }

const POLL_MS = 5000;

function peer(m: WaMessage): string {
  return (m.direction === "out" ? m.toAddr : m.fromAddr ?? "").replace(/\D/g, "");
}

function showNumber(n: string): string {
  return n.startsWith("507") && n.length === 11 ? `+507 ${n.slice(3, 7)}-${n.slice(7)}` : `+${n}`;
}

/** O12: WhatsApp only, refreshed every 5 s, one conversation per number (mobile: list, then the chat). */
export function WhatsappLive({ initial, open }: { initial: WaMessage[]; open?: string | undefined }) {
  const [messages, setMessages] = useState(initial);
  const [selected, setSelected] = useState<string | null>(() => {
    const d = open?.replace(/\D/g, "") ?? "";
    return d ? (d.length <= 8 ? `507${d}` : d) : null;
  });
  const [live, setLive] = useState(true);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    let stop = false;
    const tick = async () => {
      if (document.hidden) return;
      try {
        const res = await fetch("/mensajes/whatsapp", { cache: "no-store" });
        if (!res.ok) throw new Error(String(res.status));
        const rows = (await res.json()) as WaMessage[];
        if (stop) return;
        setMessages((prev) => {
          const known = new Set(prev.map((m) => `${m.id}:${m.status}`));
          setFresh(new Set(rows.filter((m) => !known.has(`${m.id}:${m.status}`)).map((m) => m.id)));
          return rows;
        });
        setLive(true);
      } catch {
        if (!stop) setLive(false);
      }
    };
    const id = setInterval(() => void tick(), POLL_MS);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, []);

  const chats = useMemo(() => {
    const byPeer = new Map<string, WaMessage[]>();
    for (const m of messages) {
      const p = peer(m);
      if (!p) continue;
      byPeer.set(p, [...(byPeer.get(p) ?? []), m]);
    }
    return [...byPeer.entries()].map(([n, list]) => ({ n, list: list.sort((a, b) => a.at.localeCompare(b.at)) })).sort((a, b) => b.list.at(-1)!.at.localeCompare(a.list.at(-1)!.at));
  }, [messages]);

  const current = chats.find((c) => c.n === selected);

  return (
    <div data-testid="whatsapp-live">
      <p className="mb-3 flex items-center gap-2 text-xs text-muted">
        <span className={`inline-block h-2 w-2 rounded-full ${live ? "animate-pulse bg-emerald-500" : "bg-slate-400"}`} />
        {live ? "En vivo: se actualiza cada 5 segundos" : "Sin conexión; reintentando"}
      </p>
      <div className="grid gap-3 md:grid-cols-[18rem_1fr]">
        <ul className={`space-y-1 ${current ? "hidden md:block" : ""}`}>
          {chats.length === 0 ? <li className="text-sm text-muted">Sin WhatsApp todavía.</li> : null}
          {chats.map(({ n, list }) => {
            const last = list.at(-1)!;
            const isNew = list.some((m) => fresh.has(m.id));
            return (
              <li key={n}>
                <button
                  type="button"
                  onClick={() => setSelected(n)}
                  className={`w-full rounded-xl border px-3 py-3 text-left text-sm ${n === selected ? "border-brand bg-brand/5" : "border-line bg-white"}`}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="font-medium">{showNumber(n)}</span>
                    {isNew ? <span className="pill bg-emerald-100 text-emerald-800">nuevo</span> : null}
                  </span>
                  <span className="block truncate text-xs text-muted">
                    {last.direction === "in" ? "← " : "→ "}
                    {last.body}
                  </span>
                  <span className="block text-[11px] text-muted">{dateTime(last.at)}</span>
                </button>
              </li>
            );
          })}
        </ul>
        {current ? (
          <section className="rounded-xl border border-line bg-slate-50 p-3">
            <header className="mb-3 flex items-center gap-3">
              <button type="button" className="text-sm text-brand md:hidden" onClick={() => setSelected(null)}>
                ← Chats
              </button>
              <h2 className="font-semibold">{showNumber(current.n)}</h2>
            </header>
            <ol className="space-y-2">
              {current.list.map((m) => (
                <li key={m.id} className={`flex ${m.direction === "out" ? "justify-end" : "justify-start"}`}>
                  <div className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm ${m.direction === "out" ? "bg-emerald-100" : "bg-white"} ${fresh.has(m.id) ? "ring-2 ring-emerald-400" : ""}`}>
                    <p className="whitespace-pre-wrap">{m.body}</p>
                    <p className="mt-1 text-right text-[11px] text-muted">
                      {dateTime(m.at)}
                      {m.direction === "out" ? ` · ${MSG_STATUS[m.status] ?? m.status}` : ""}
                      {m.templateCode ? ` · ${m.templateCode}` : ""}
                    </p>
                    {m.error ? <p className="text-[11px] text-red-600">{m.error}</p> : null}
                  </div>
                </li>
              ))}
            </ol>
          </section>
        ) : (
          <p className="hidden text-sm text-muted md:block">Elige una conversación.</p>
        )}
      </div>
    </div>
  );
}
