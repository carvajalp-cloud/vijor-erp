"use client";

import { Button, Field, Input, Select } from "@vijor/ui";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { type ActionResult, type TerminationDraft, confirmTerminationAction, terminationCalcAction } from "@/lib/actions";
import { LINK_ZERO_REASON, TERMINATION_REASON, date, money } from "@/lib/format";
import type { LinkTerminationInput, TerminationLine, TerminationPreview } from "@/lib/types";

const EXIT_OPTIONS: { value: string; label: string; adminOnly?: boolean }[] = [
  { value: "no_renovacion", label: "No renovar al vencimiento" },
  { value: "anticipada", label: "Terminación anticipada" },
  { value: "salida_sla", label: "Salida por incumplimiento del SLA" },
  { value: "incumplimiento_proveedor", label: "Incumplimiento de Vijor", adminOnly: true },
];

type Calc = { ok: true; preview: TerminationPreview } | { ok: false; message: string };

function lineStatus(l: TerminationLine): string {
  if (l.status === "falta_penalidad") return "Falta la penalidad";
  if (l.status === "sin_cargo") return `Sin cargo${l.reason ? `: ${l.kind === "enlace" ? (LINK_ZERO_REASON[l.reason] ?? l.reason) : (TERMINATION_REASON[l.reason] ?? l.reason)}` : ""}`;
  return money(l.amount);
}

/** One resold site: carrier penalty (with its receipt), link installation cost and 3+ carrier failures, as big controls. */
function SiteInputs({ contractId, s, value, onChange }: { contractId: string; s: { idx: number; site: string; price: string }; value: LinkTerminationInput; onChange: (v: LinkTerminationInput) => void }) {
  const id = `${contractId}-site-${s.idx}`;
  return (
    <fieldset className="space-y-3 rounded-xl border border-line p-3" data-testid={`termination-site-${s.idx}`}>
      <legend className="px-1 text-sm font-semibold">
        {s.site} <span className="font-normal text-muted">· enlace de {money(s.price)}/mes</span>
      </legend>
      <Field label="¿El enlace tuvo 3 o más fallas del operador en 90 días?" htmlFor={`${id}-fail`}>
        <Select id={`${id}-fail`} name={`${id}-fail`} buttons="always" value={value.carrierFailures ? "si" : "no"} onChange={(e) => onChange({ ...value, carrierFailures: e.target.value === "si" })}>
          <option value="no">No</option>
          <option value="si">Sí: sin cargo por el enlace</option>
        </Select>
      </Field>
      {value.carrierFailures ? (
        <Field label="Motivo (tickets o fechas de las fallas)" htmlFor={`${id}-note`}>
          <Input id={`${id}-note`} maxLength={500} value={value.carrierFailuresNote ?? ""} onChange={(e) => onChange({ ...value, carrierFailuresNote: e.target.value })} />
        </Field>
      ) : (
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Penalidad que cobra el operador" htmlFor={`${id}-pen`} hint="Escribe 0 si no cobra.">
            <Input id={`${id}-pen`} inputMode="decimal" placeholder="300.00" value={value.carrierPenalty ?? ""} onChange={(e) => onChange({ ...value, carrierPenalty: e.target.value })} />
          </Field>
          <Field label="Comprobante (número o archivo)" htmlFor={`${id}-ref`}>
            <Input id={`${id}-ref`} maxLength={200} value={value.penaltyRef ?? ""} onChange={(e) => onChange({ ...value, penaltyRef: e.target.value })} />
          </Field>
          <Field label="Instalación del enlace que cobró el operador" htmlFor={`${id}-inst`} hint="Opcional: se cobra la parte no amortizada.">
            <Input id={`${id}-inst`} inputMode="decimal" placeholder="0.00" value={value.installationCost ?? ""} onChange={(e) => onChange({ ...value, installationCost: e.target.value })} />
          </Field>
        </div>
      )}
    </fieldset>
  );
}

/**
 * «Calcular terminación anticipada» (owner 2026-11-21) on a clientes contract: motive and date as big buttons and a date
 * field, the carrier penalties of each resold link (A2), the breakdown from facturacion — every line with its basis and
 * the contract clause — and «Confirmar», which saves the penalties in facturacion and records the cancellation in
 * clientes. No rule is computed here: the figures come from facturacion and the decision from clientes.
 */
export function ContractCancelForm({ contractId, accountId, isAdmin }: { contractId: string; accountId: string; isAdmin: boolean }) {
  const router = useRouter();
  const [exit, setExit] = useState("no_renovacion");
  const [effectiveDate, setEffectiveDate] = useState("");
  const [reason, setReason] = useState("");
  const [sites, setSites] = useState<Record<number, LinkTerminationInput>>({});
  const [calc, setCalc] = useState<Calc | null>(null);
  const [result, setResult] = useState<ActionResult | null>(null);
  const [calculating, startCalc] = useTransition();
  const [confirming, startConfirm] = useTransition();
  const needsDate = exit !== "no_renovacion";
  const options = EXIT_OPTIONS.filter((o) => isAdmin || !o.adminOnly);
  const preview = calc?.ok ? calc.preview : null;
  const resold = preview?.resoldSites ?? [];

  const draft = (): TerminationDraft => ({
    exit,
    effectiveDate,
    reason,
    sites: resold.map((s) => sites[s.idx] ?? { site: s.site, carrierPenalty: null }),
  });
  const reset = () => {
    setCalc(null);
    setResult(null);
  };
  const calculate = () => startCalc(async () => setCalc(await terminationCalcAction(contractId, draft())));
  const confirm = () => {
    if (!window.confirm("¿Confirmar la terminación de este contrato? Se registra la cancelación y facturación cobra el cargo al terminar el servicio.")) return;
    startConfirm(async () => {
      const r = await confirmTerminationAction(contractId, accountId, { ...draft(), hasResoldSites: resold.length > 0 });
      setResult(r);
      if (r.ok) router.refresh();
    });
  };
  const canConfirm = !!preview && (preview.missing ?? []).length === 0 && (!needsDate || !!effectiveDate);

  return (
    <div className="mt-3 space-y-4 rounded-lg border border-line p-3" data-testid={`cancel-form-${contractId}`}>
      <Field label="Motivo de la salida" htmlFor={`exit-${contractId}`}>
        <Select
          id={`exit-${contractId}`}
          name={`exit-${contractId}`}
          buttons="always"
          value={exit}
          onChange={(e) => {
            setExit(e.target.value);
            reset();
          }}
        >
          {options.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </Select>
      </Field>
      {needsDate ? (
        <Field label="Último día de servicio" htmlFor={`date-${contractId}`}>
          <Input
            id={`date-${contractId}`}
            type="date"
            required
            value={effectiveDate}
            onChange={(e) => {
              setEffectiveDate(e.target.value);
              reset();
            }}
          />
        </Field>
      ) : null}
      <Field label="Detalle del motivo" htmlFor={`reason-${contractId}`} hint={exit === "incumplimiento_proveedor" ? "Obligatorio para un incumplimiento de Vijor." : undefined}>
        <Input id={`reason-${contractId}`} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>

      {resold.length > 0 ? (
        <div className="space-y-3">
          <p className="text-sm font-semibold">Enlaces de internet provistos por Vijor</p>
          {resold.map((s) => (
            <SiteInputs
              key={s.idx}
              contractId={contractId}
              s={s}
              value={sites[s.idx] ?? { site: s.site, carrierPenalty: null }}
              onChange={(v) => {
                setSites((all) => ({ ...all, [s.idx]: v }));
                setResult(null);
              }}
            />
          ))}
        </div>
      ) : null}

      <Button variant="secondary" className="w-full" disabled={calculating || (needsDate && !effectiveDate)} onClick={calculate} data-testid="termination-calc">
        {calculating ? "Calculando…" : preview ? "Volver a calcular" : "Calcular terminación anticipada"}
      </Button>

      {calc && !calc.ok ? <p className="text-sm text-red-600">{calc.message}</p> : null}
      {preview ? (
        <div className="space-y-3 rounded-xl bg-slate-50 p-3 text-sm" data-testid="termination-preview">
          {preview.exit === "garantia" && exit !== "garantia" ? <p className="font-medium">Dentro de la garantía del primer mes: no hay cargo para el cliente.</p> : null}
          <ul className="space-y-3">
            {(preview.breakdown ?? []).map((l, i) => (
              <li key={i} className="border-b border-line pb-2 last:border-0" data-testid={`termination-line-${l.kind}-${l.idx ?? 0}`}>
                <div className="flex items-start justify-between gap-3">
                  <span className="font-semibold">{l.kind === "enlace" ? `Enlace · ${l.site ?? ""}` : "Instalación"}</span>
                  <span className={l.status === "falta_penalidad" ? "text-amber-700" : l.status === "cobrado" ? "font-bold text-brand-dark" : "text-muted"}>{lineStatus(l)}</span>
                </div>
                <p className="mt-1 text-muted">{l.basis}</p>
                <p className="text-xs text-muted">Cláusula «{l.clause}»</p>
              </li>
            ))}
          </ul>
          <div className="flex justify-between border-t border-line pt-2 text-base font-bold">
            <span>Cargo por terminación</span>
            <span data-testid="termination-total">{money(preview.total ?? preview.charge)} <span className="text-xs font-normal text-muted">más ITBMS</span></span>
          </div>
          {Number(preview.unservedCredit) > 0 ? <p className="text-muted">Días no servidos a acreditar: {money(preview.unservedCredit)}</p> : null}
          {(preview.absorbed ?? []).length > 0 ? (
            <p className="text-amber-800">Vijor asume la penalidad del operador: {(preview.absorbed ?? []).map((a) => `${a.site} ${money(a.amount)}`).join("; ")} (queda en contabilidad como costo).</p>
          ) : null}
          {exit === "salida_sla" ? (
            <p className={preview.slaExit.eligible ? "text-green-700" : "text-amber-800"}>
              {preview.slaExit.eligible && preview.slaExit.until ? `Salida por SLA: disponible hasta ${date(preview.slaExit.until)} (${preview.slaExit.count90} incumplimientos en 90 días)` : "Salida por SLA: no disponible"}
            </p>
          ) : null}
          {(preview.missing ?? []).length > 0 ? <p className="text-amber-700">Escribe la penalidad del operador de: {(preview.missing ?? []).join("; ")}, y vuelve a calcular.</p> : null}
        </div>
      ) : null}

      <Button className="w-full" disabled={!canConfirm || confirming} onClick={confirm} data-testid="termination-confirm">
        {confirming ? "Registrando…" : "Confirmar terminación"}
      </Button>
      {result ? <p className={`text-sm ${result.ok ? "text-green-700" : "text-red-600"}`} data-testid="cancel-result">{result.message}</p> : null}
    </div>
  );
}
