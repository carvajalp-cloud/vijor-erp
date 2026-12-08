"use client";

import { Button, Field, Input, buttonClasses } from "@vijor/ui";
import { useState, useTransition } from "react";

import { actServicesAction, sendServicesAction } from "@/lib/service-actions";
import copy from "@/messages/es-PA.json";

const B = copy.servicios.botones;

/** The buttons a services proposal offers in its state; approving is shown to admins only (ventas checks it again). */
export function ServicesProposalActions({ id, status, isAdmin }: { id: string; status: string; isAdmin: boolean }) {
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, start] = useTransition();
  const run = (fn: () => Promise<{ ok: true } | { ok: false; message: string }>, done: string) =>
    start(async () => {
      const r = await fn();
      setMsg(r.ok ? { ok: true, text: done } : { ok: false, text: r.message });
    });
  const big = "min-h-12 w-full sm:w-auto";
  return (
    <div className="space-y-3 rounded-xl border border-line bg-white p-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        {status === "aprobada" || status === "enviada" ? (
          <>
            <Button className={big} disabled={busy} onClick={() => run(() => sendServicesAction(id, "whatsapp"), copy.servicios.hecho.whatsapp)}>{B.whatsapp}</Button>
            <Button className={big} disabled={busy} onClick={() => run(() => sendServicesAction(id, "email"), copy.servicios.hecho.email)}>{B.correo}</Button>
          </>
        ) : null}
        <a href={`/servicios/${id}/pdf`} target="_blank" rel="noreferrer" className={buttonClasses("secondary", "md", big)}>{B.pdf}</a>
        {status === "por_aprobar" && isAdmin ? <Button className={big} disabled={busy} onClick={() => run(() => actServicesAction(id, "aprobar", note), "Aprobada.")}>Aprobar</Button> : null}
        {(status === "por_aprobar" || status === "aprobada") && isAdmin ? <Button variant="secondary" className={big} disabled={busy} onClick={() => run(() => actServicesAction(id, "devolver", note), "Devuelta.")}>Devolver con cambios</Button> : null}
        {["borrador", "por_aprobar", "aprobada", "enviada"].includes(status) ? (
          <Button variant="ghost" className={big} disabled={busy} onClick={() => confirm("¿Anular esta propuesta?") && run(() => actServicesAction(id, "anular", note), "Anulada.")}>Anular</Button>
        ) : null}
      </div>
      {isAdmin && (status === "por_aprobar" || status === "aprobada") ? (
        <Field label="Nota o motivo" htmlFor="sp-note"><Input id="sp-note" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      ) : null}
      {status === "por_aprobar" && !isAdmin ? <p className="text-sm text-muted">{copy.servicios.estado.por_aprobar}.</p> : null}
      {msg ? <p className={`text-sm ${msg.ok ? "text-green-700" : "text-red-600"}`} role={msg.ok ? "status" : "alert"}>{msg.text}</p> : null}
    </div>
  );
}
