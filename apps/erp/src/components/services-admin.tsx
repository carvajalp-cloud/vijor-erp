"use client";

import { Button, Input } from "@vijor/ui";
import { useState, useTransition } from "react";

import { commissionAction, saveCarrierAction, saveServicePriceAction, sellerProfileAction, type ServiceRow } from "@/lib/service-actions";

type R = { ok: true } | { ok: false; message: string };
function useRun() {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, start] = useTransition();
  const run = (fn: () => Promise<R>, done = "Guardado.") => start(async () => {
    const r = await fn();
    setMsg(r.ok ? { ok: true, text: done } : { ok: false, text: r.message });
  });
  const note = msg ? <span className={`text-xs ${msg.ok ? "text-green-700" : "text-red-600"}`} role={msg.ok ? "status" : "alert"}>{msg.text}</span> : null;
  return { run, busy, note };
}

/** A4: a new price version of one 2027 service (catalogo keeps the old one for signed contracts). */
export function ServicePriceRow({ row }: { row: ServiceRow }) {
  const [price, setPrice] = useState(row.price);
  const [cost, setCost] = useState(row.internalCost);
  const [params, setParams] = useState(row.params);
  const { run, busy, note } = useRun();
  return (
    <tr>
      <td><strong>{row.name}</strong><div className="text-xs text-muted">{row.chargeType === "mrc" ? "MRC · al mes" : "NRC · una sola vez"} · por {row.unit}</div></td>
      <td>{row.pricing === "lista" ? <Input aria-label={`Precio de ${row.name}`} inputMode="decimal" className="w-24" value={price} onChange={(e) => setPrice(e.target.value)} /> : <span className="text-xs">costo × (1 + margen)</span>}</td>
      <td><Input aria-label={`Costo interno de ${row.name}`} inputMode="decimal" className="w-24" value={cost} onChange={(e) => setCost(e.target.value)} /></td>
      <td className="space-y-1">
        {Object.entries(params).map(([k, v]) => (
          <label key={k} className="flex items-center gap-2 text-xs">{k}<Input aria-label={k} inputMode="decimal" className="w-20" value={v} onChange={(e) => setParams((p) => ({ ...p, [k]: e.target.value }))} /></label>
        ))}
      </td>
      <td>
        <Button size="sm" className="min-h-12" disabled={busy} onClick={() => run(() => saveServicePriceAction(row.code, { name: row.name, summary: row.summary, unit: row.unit, chargeType: row.chargeType, pricing: row.pricing, price, internalCost: cost, minQty: row.minQty, params, sortOrder: row.sortOrder, active: row.active }))}>Guardar</Button>
        {note}
      </td>
    </tr>
  );
}

export interface CarrierRowView { code: string; name: string; resaleAgreementInForce: boolean; agreementRef: string | null; expiresOn: string | null; active: boolean }

/** A4: a carrier with its «convenio de reventa vigente» box; without it Internet Vijor is refused. */
export function CarrierRow({ row }: { row?: CarrierRowView | undefined }) {
  const [code, setCode] = useState(row?.code ?? "");
  const [name, setName] = useState(row?.name ?? "");
  const [inForce, setInForce] = useState(row?.resaleAgreementInForce ?? false);
  const [ref, setRef] = useState(row?.agreementRef ?? "");
  const [expires, setExpires] = useState(row?.expiresOn ?? "");
  const [active, setActive] = useState(row?.active ?? true);
  const { run, busy, note } = useRun();
  return (
    <tr>
      <td>{row ? <code>{row.code}</code> : <Input aria-label="Código" placeholder="ej. op_a" value={code} onChange={(e) => setCode(e.target.value)} className="w-28" />}</td>
      <td><Input aria-label="Nombre" value={name} onChange={(e) => setName(e.target.value)} /></td>
      <td><label className="flex min-h-12 items-center gap-2"><input type="checkbox" className="h-5 w-5" checked={inForce} onChange={(e) => setInForce(e.target.checked)} /> Convenio de reventa vigente</label></td>
      <td><Input aria-label="Referencia del convenio" value={ref} onChange={(e) => setRef(e.target.value)} className="w-32" /></td>
      <td><Input aria-label="Vence" type="date" value={expires} onChange={(e) => setExpires(e.target.value)} /></td>
      <td><label className="flex min-h-12 items-center gap-2"><input type="checkbox" className="h-5 w-5" checked={active} onChange={(e) => setActive(e.target.checked)} /> Activo</label></td>
      <td>
        <Button size="sm" className="min-h-12" disabled={busy || !code || !name} onClick={() => run(() => saveCarrierAction(code, { name, resaleAgreementInForce: inForce, agreementRef: ref || null, expiresOn: expires || null, active }))}>Guardar</Button>
        {note}
      </td>
    </tr>
  );
}

/** A4: pay a released commission (3 paid invoices) or void it. */
export function CommissionButtons({ id, status }: { id: string; status: string }) {
  const { run, busy, note } = useRun();
  return (
    <div className="flex flex-wrap items-center gap-2">
      {status === "liberada" ? <Button size="sm" className="min-h-12" disabled={busy} onClick={() => run(() => commissionAction(id, "pagar"), "Pagada.")}>Marcar pagada</Button> : null}
      {status === "por_pagar" || status === "liberada" ? <Button size="sm" variant="ghost" className="min-h-12" disabled={busy} onClick={() => confirm("¿Anular esta comisión?") && run(() => commissionAction(id, "anular"), "Anulada.")}>Anular</Button> : null}
      {note}
    </div>
  );
}

/** A4: who earns commission (the partner does not) and the phone printed on the proposals. */
export function SellerRow({ ownerId, name, eligible, phone }: { ownerId: string; name: string; eligible: boolean; phone: string | null }) {
  const [on, setOn] = useState(eligible);
  const [tel, setTel] = useState(phone ?? "");
  const { run, busy, note } = useRun();
  return (
    <tr>
      <td>{name}</td>
      <td><label className="flex min-h-12 items-center gap-2"><input type="checkbox" className="h-5 w-5" checked={on} onChange={(e) => setOn(e.target.checked)} /> Gana comisión</label></td>
      <td><Input aria-label={`Teléfono de ${name}`} inputMode="tel" value={tel} onChange={(e) => setTel(e.target.value)} /></td>
      <td><Button size="sm" className="min-h-12" disabled={busy} onClick={() => run(() => sellerProfileAction(ownerId, { commissionEligible: on, phone: tel.trim() || null }))}>Guardar</Button>{note}</td>
    </tr>
  );
}
