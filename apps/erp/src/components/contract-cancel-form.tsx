"use client";

import { Button, Field, Input, Select } from "@vijor/ui";
import { useActionState, useState, useTransition } from "react";

import { submitKeepingFields } from "@/components/action-form";
import { cancelContractAction, terminationPreviewAction } from "@/lib/actions";
import { TERMINATION_REASON, date, money } from "@/lib/format";
import type { TerminationPreview } from "@/lib/types";

const EXIT_OPTIONS: { value: string; label: string; adminOnly?: boolean }[] = [
  { value: "no_renovacion", label: "No renovar al vencimiento" },
  { value: "anticipada", label: "Terminación anticipada" },
  { value: "salida_sla", label: "Salida por incumplimiento del SLA" },
  { value: "incumplimiento_proveedor", label: "Incumplimiento de Vijor", adminOnly: true },
];

function previewText(p: TerminationPreview): string {
  if (Number(p.charge) > 0) return `Cargo por terminación anticipada: ${money(p.charge)} (${p.monthsLeft} meses × instalación ÷ 12)`;
  return `Sin cargo: ${TERMINATION_REASON[p.reason] ?? p.reason}`;
}

/**
 * The cancellation form of a clientes contract (Phase 4 §10.1, §7.2.2): exit kind, last day of service, reason, a
 * "Calcular" step with facturacion's termination preview, then the cancellation in clientes. No rule is computed here:
 * the charge comes from facturacion and the decision from clientes.
 */
export function ContractCancelForm({ contractId, accountId, isAdmin }: { contractId: string; accountId: string; isAdmin: boolean }) {
  const [exit, setExit] = useState("no_renovacion");
  const [effectiveDate, setEffectiveDate] = useState("");
  const [preview, setPreview] = useState<{ ok: true; preview: TerminationPreview } | { ok: false; message: string } | null>(null);
  const [calculating, startCalc] = useTransition();
  const [state, formAction, pending] = useActionState(cancelContractAction, null);
  const needsDate = exit !== "no_renovacion";
  const options = EXIT_OPTIONS.filter((o) => isAdmin || !o.adminOnly);

  const calculate = () => {
    startCalc(async () => {
      setPreview(await terminationPreviewAction(contractId, exit, effectiveDate));
    });
  };

  return (
    <form
      action={formAction}
      onSubmit={(e) => {
        if (!window.confirm("¿Registrar la cancelación de este contrato?")) {
          e.preventDefault();
          return;
        }
        submitKeepingFields(e, formAction);
      }}
      className="mt-3 space-y-3 rounded-lg border border-line p-3"
      data-testid={`cancel-form-${contractId}`}
    >
      <input type="hidden" name="id" value={contractId} />
      <input type="hidden" name="accountId" value={accountId} />
      <Field label="Tipo de salida" htmlFor={`exit-${contractId}`}>
        <Select
          id={`exit-${contractId}`}
          name="exit"
          value={exit}
          onChange={(e) => {
            setExit(e.target.value);
            setPreview(null);
          }}
        >
          {options.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </Select>
      </Field>
      {needsDate ? (
        <Field label="Fecha de término" htmlFor={`date-${contractId}`}>
          <Input
            id={`date-${contractId}`}
            name="effectiveDate"
            type="date"
            required
            value={effectiveDate}
            onChange={(e) => {
              setEffectiveDate(e.target.value);
              setPreview(null);
            }}
          />
        </Field>
      ) : null}
      <Field label="Motivo" htmlFor={`reason-${contractId}`}>
        <Input id={`reason-${contractId}`} name="reason" maxLength={500} required={exit === "incumplimiento_proveedor"} />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="secondary" size="sm" disabled={calculating || (needsDate && !effectiveDate)} onClick={calculate}>
          {calculating ? "…" : "Calcular"}
        </Button>
        <Button type="submit" variant="ghost" size="sm" disabled={pending}>
          {pending ? "…" : "Registrar cancelación"}
        </Button>
      </div>
      {preview ? (
        preview.ok ? (
          <div className="rounded-md bg-slate-50 p-2 text-sm" data-testid="termination-preview">
            <p className="font-medium">{previewText(preview.preview)}</p>
            {preview.preview.exit === "garantia" && exit !== "garantia" ? <p className="text-muted">El tipo de salida y la fecha no aplican dentro de la garantía.</p> : null}
            {Number(preview.preview.unservedCredit) > 0 ? <p className="text-muted">Días no servidos a acreditar: {money(preview.preview.unservedCredit)}</p> : null}
            {exit === "salida_sla" ? (
              <p className={preview.preview.slaExit.eligible ? "text-green-700" : "text-amber-800"}>
                {preview.preview.slaExit.eligible && preview.preview.slaExit.until
                  ? `Salida por SLA: disponible hasta ${date(preview.preview.slaExit.until)} (${preview.preview.slaExit.count90} incumplimientos en 90 días)`
                  : "Salida por SLA: no disponible"}
              </p>
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-red-600">{preview.message}</p>
        )
      ) : null}
      {state ? <p className={`text-sm ${state.ok ? "text-green-700" : "text-red-600"}`} data-testid="cancel-result">{state.message}</p> : null}
    </form>
  );
}
