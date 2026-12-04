"use client";

import { Field, Input } from "@vijor/ui";

import { ActionForm } from "@/components/action-form";
import { proposalActAction } from "@/lib/actions";

/** The buttons a proposal offers in its state. Approving is shown only to admins (ventas checks it again). */
export function ProposalActions({ id, status, isAdmin }: { id: string; status: string; isAdmin: boolean }) {
  const act = (action: string, label: string, opts: { note?: "required" | "optional"; confirm?: string; variant?: "primary" | "secondary" | "ghost" } = {}) => (
    <ActionForm key={action} action={proposalActAction} submitLabel={label} variant={opts.variant ?? "secondary"} confirm={opts.confirm} className="space-y-2">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="action" value={action} />
      {opts.note ? (
        <Field label={opts.note === "required" ? "Motivo" : "Nota (opcional)"} htmlFor={`note-${action}`}>
          <Input id={`note-${action}`} name="note" required={opts.note === "required"} />
        </Field>
      ) : null}
    </ActionForm>
  );
  const buttons = [];
  if (status === "borrador") buttons.push(act("enviar_a_aprobacion", "Enviar a aprobación de Pablo", { variant: "primary" }));
  if (status === "por_aprobar" && isAdmin) buttons.push(act("aprobar", "Aprobar", { variant: "primary", note: "optional" }));
  if ((status === "por_aprobar" || status === "aprobada") && isAdmin) buttons.push(act("devolver", "Devolver con cambios", { note: "required" }));
  if (status === "aprobada") buttons.push(act("marcar_enviada", "Generar PDF final y marcar enviada", { variant: "primary", confirm: "Se generará el PDF final con la fecha de hoy. ¿Continuar?" }));
  if (status === "enviada") {
    buttons.push(act("aceptar", "El cliente aceptó", { variant: "primary", note: "optional" }));
    buttons.push(act("rechazar", "El cliente rechazó", { note: "required" }));
  }
  if (["borrador", "por_aprobar", "aprobada", "enviada"].includes(status)) buttons.push(act("anular", "Anular", { variant: "ghost", confirm: "¿Anular esta propuesta?" }));
  if (status === "por_aprobar" && !isAdmin) return <div className="space-y-3"><p className="text-sm text-muted">Esperando la aprobación de Pablo.</p>{buttons}</div>;
  return <div className="space-y-3">{buttons}</div>;
}
