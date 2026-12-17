"use client";

import { Button, Input } from "@vijor/ui";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { t } from "@/documentos/lib/t";
import type { QuotePublic } from "@/documentos/lib/ventas";

type Editable = NonNullable<QuotePublic["editable"]>;

/** Pablo 17-12: the customer changes quantities before accepting; ventas re-prices and the page reloads. */
export function QuoteQuantities({ id, token, editable }: { id: string; token: string; editable: Editable }) {
  const router = useRouter();
  const q = t.quote;
  const [users, setUsers] = useState(editable.users === null ? "" : String(editable.users));
  const [addons, setAddons] = useState(editable.addons.map((a) => String(a.qty)));
  const [items, setItems] = useState(editable.items.map((i) => String(i.qty)));
  const [status, setStatus] = useState<"idle" | "sending" | "error">("idle");
  const num = (v: string) => Math.max(0, Math.floor(Number(v) || 0));

  async function update() {
    setStatus("sending");
    const body = {
      ...(editable.users !== null ? { users: Math.max(1, num(users)) } : {}),
      addons: editable.addons.map((a, i) => ({ code: a.code, qty: num(addons[i] ?? "0") })),
      items: editable.items.map((it, i) => ({ index: it.index, qty: num(items[i] ?? "0") })),
    };
    const res = await fetch(`/api/cotizaciones/${id}?token=${token}&accion=cantidades`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (!res.ok) {
      setStatus("error");
      return;
    }
    setStatus("idle");
    router.refresh();
  }

  const row = (label: string, value: string, set: (v: string) => void, key: string, min = 0) => (
    <label key={key} className="flex items-center justify-between gap-3 text-sm">
      <span>{label}</span>
      <Input type="number" inputMode="numeric" min={min} value={value} onChange={(e) => set(e.target.value)} className="w-24 text-right" />
    </label>
  );

  return (
    <div className="mt-6 space-y-3 rounded-xl border border-line p-4" data-testid="quote-quantities">
      <h2 className="font-semibold text-ink">{q.qtyTitle}</h2>
      <p className="text-xs text-muted">{q.qtyHint}</p>
      {editable.users !== null ? row(q.qtyUsers, users, setUsers, "users", 1) : null}
      {editable.addons.map((a, i) => row(a.name, addons[i] ?? "0", (v) => setAddons((l) => l.map((x, j) => (j === i ? v : x))), `a-${a.code}`))}
      {editable.items.map((it, i) => row(it.description, items[i] ?? "0", (v) => setItems((l) => l.map((x, j) => (j === i ? v : x))), `i-${it.index}`))}
      {status === "error" ? <p className="text-sm text-red-600" role="alert">{q.qtyError}</p> : null}
      <Button type="button" variant="secondary" size="lg" className="w-full" disabled={status === "sending"} onClick={() => void update()}>
        {status === "sending" ? "…" : q.qtyUpdate}
      </Button>
    </div>
  );
}
