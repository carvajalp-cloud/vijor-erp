import { Field, Input, Textarea, buttonClasses } from "@vijor/ui";

import { ActionForm } from "@/components/action-form";
import { Amount, CLOSE_CONFIRM, PERIOD_STATUS, Tag } from "@/components/conta-ui";
import { Banner, Pill, ResultRows, ServiceProblem } from "@/components/ui";
import { closePeriodAction, reopenPeriodAction } from "@/lib/actions";
import { apiResult } from "@/lib/api";
import { dateTime, panamaPeriod, periodLabel } from "@/lib/format";
import { type SearchParams, one, qs } from "@/lib/params";
import type { PeriodView, ReceivablesReport } from "@/lib/types";

/** Today as a Panamá calendar date `YYYY-MM-DD`. */
export function panamaToday(at: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Panama", year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

/** "Períodos": month, state, entries, pending; "Cerrar período" (admin, contador) and "Reabrir período" (admin). */
export async function PeriodsTab({ isAdmin }: { isAdmin: boolean }) {
  const result = await apiResult<PeriodView[]>("contabilidad", "/periods");
  const current = panamaPeriod();
  const earlierOpen = result.ok && result.data.some((p) => p.status === "abierto" && p.entries > 0 && p.period < current);
  return (
    <section data-testid="tab-periodos" className="space-y-4">
      {earlierOpen ? <Banner tone="warning" testId="earlier-open">Hay meses anteriores abiertos.</Banner> : null}
      <ResultRows result={result} what="Contabilidad" empty="Todavía no hay períodos con movimientos.">
        {(rows) => (
          <div className="overflow-x-auto rounded-xl border border-line bg-white">
            <table className="data">
              <thead>
                <tr>
                  <th>Mes</th>
                  <th>Estado</th>
                  <th className="text-right">Asientos</th>
                  <th className="text-right">Pendientes</th>
                  <th>Detalle</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.period} data-testid={`period-${p.period}`}>
                    <td className="whitespace-nowrap capitalize">{periodLabel(p.period)}</td>
                    <td><Pill value={p.status === "cerrado" ? "cerrado" : "en_curso"} label={PERIOD_STATUS[p.status]} /></td>
                    <td className="text-right">{p.entries}</td>
                    <td className="text-right">{p.pendingDocuments}</td>
                    <td className="text-xs text-muted">
                      {p.closedAt ? `Cerrado el ${dateTime(p.closedAt)}${p.closedBy ? ` por ${p.closedBy}` : ""}` : null}
                      {(p.closeCount ?? 0) > 1 ? <span className="block" data-testid={`close-count-${p.period}`}>Cerrado {p.closeCount} veces</span> : null}
                      {p.reopenedAt ? <span className="block">Reabierto el {dateTime(p.reopenedAt)}{p.reopenReason ? `: ${p.reopenReason}` : ""}</span> : null}
                    </td>
                    <td className="min-w-48">
                      {p.status === "abierto" ? (
                        <ActionForm action={closePeriodAction} submitLabel="Cerrar período" variant="secondary" confirm={CLOSE_CONFIRM}>
                          <input type="hidden" name="period" value={p.period} />
                        </ActionForm>
                      ) : isAdmin ? (
                        <details>
                          <summary className="cursor-pointer text-sm font-medium text-brand">Reabrir período</summary>
                          <ActionForm action={reopenPeriodAction} submitLabel="Reabrir período" variant="secondary" className="mt-2 space-y-2">
                            <input type="hidden" name="period" value={p.period} />
                            <Field label="Motivo" htmlFor={`reopen-${p.period}`}>
                              <Textarea id={`reopen-${p.period}`} name="reason" required minLength={10} maxLength={500} className="min-h-20" />
                            </Field>
                          </ActionForm>
                        </details>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </ResultRows>
      <p className="text-xs text-muted">{CLOSE_CONFIRM} Solo un administrador puede reabrir un mes cerrado, con un motivo.</p>
    </section>
  );
}

/** "Cuentas por cobrar": balance per customer at a cut-off date (M11), with its CSV. */
export async function ReceivablesTab({ sp }: { sp: SearchParams }) {
  const raw = one(sp["fecha"]);
  const at = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : panamaToday();
  const r = await apiResult<ReceivablesReport>("contabilidad", `/reports/receivables${qs({ at })}`);
  return (
    <section data-testid="tab-cxc" className="space-y-4">
      <form method="get" action="/contabilidad" className="flex flex-wrap items-end gap-3 rounded-xl border border-line bg-white p-4">
        <input type="hidden" name="tab" value="cxc" />
        <Field label="Fecha de corte" htmlFor="cxc-at">
          <Input id="cxc-at" name="fecha" type="date" defaultValue={at} required />
        </Field>
        <button type="submit" className={buttonClasses("primary", "sm")}>Ver</button>
        <a href={`/contabilidad/exportar/cxc${qs({ at })}`} className={buttonClasses("secondary", "sm")} data-testid="cxc-download">Descargar CSV</a>
      </form>
      {!r.ok ? (
        <ServiceProblem what="Contabilidad" status={r.status} />
      ) : (
        <>
          {r.data.provisional ? <p className="text-sm"><Tag tone="amber">Provisional</Tag> <span className="text-muted">Hay meses abiertos hasta esa fecha: los saldos pueden cambiar.</span></p> : null}
          {r.data.rows.length === 0 ? (
            <p className="text-sm text-muted">Ningún cliente tiene saldo a esa fecha.</p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-line bg-white">
              <table className="data" data-testid="cxc-table">
                <thead>
                  <tr>
                    <th>Cliente</th>
                    <th>RUC</th>
                    <th>DV</th>
                    <th className="text-right">Saldo</th>
                  </tr>
                </thead>
                <tbody>
                  {r.data.rows.map((x) => (
                    <tr key={x.accountId}>
                      <td>{x.company}</td>
                      <td>{x.ruc ?? "—"}</td>
                      <td>{x.dv ?? "—"}</td>
                      <td className="text-right"><Amount value={x.balance} /></td>
                    </tr>
                  ))}
                  <tr className="font-semibold">
                    <td colSpan={3}>Total</td>
                    <td className="text-right"><Amount value={r.data.total} /></td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
