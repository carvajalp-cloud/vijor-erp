import { Field, Input, Select, buttonClasses } from "@vijor/ui";

import { panamaToday } from "@/components/conta-periods";
import { EXPORT_KINDS, EXPORT_LOG_KIND, ITBMS_NOTE, PROVISIONAL_NOTE, Tag } from "@/components/conta-ui";
import { Banner, Panel, ResultRows } from "@/components/ui";
import { apiResult, tryApi } from "@/lib/api";
import { dateTime, panamaPeriod } from "@/lib/format";
import { type SearchParams, one } from "@/lib/params";
import type { ChartAccount, ExportLogRow } from "@/lib/types";

/**
 * "Exportar" (§10, D13): one GET form per file. Each goes to the ERP route handler `/contabilidad/exportar/<kind>`,
 * which proxies contabilidad's CSV with the user's token (the browser never talks to the service). The history below
 * is contabilidad's `export_log` with "Cambió desde la descarga anterior" when the same file came out different.
 */
export async function ExportTab({ sp }: { sp: SearchParams }) {
  const p = one(sp["periodo"]);
  const period = /^\d{4}-(0[1-9]|1[0-2])$/.test(p) ? p : panamaPeriod();
  const [accounts, history] = await Promise.all([
    tryApi<ChartAccount[]>("contabilidad", "/accounts", []),
    apiResult<ExportLogRow[]>("contabilidad", "/exports"),
  ]);
  return (
    <section data-testid="tab-exportar" className="space-y-6">
      <Banner tone="info">{PROVISIONAL_NOTE}</Banner>
      <div className="grid gap-4 md:grid-cols-2">
        {EXPORT_KINDS.map((k) => (
          <Panel key={k.key} title={k.label} testId={`export-${k.key}`}>
            <form method="get" action={`/contabilidad/exportar/${k.key}`} className="mt-3 space-y-3">
              {k.query === "at" ? (
                <Field label="Fecha" htmlFor={`x-${k.key}-at`}>
                  <Input id={`x-${k.key}-at`} name="at" type="date" defaultValue={panamaToday()} required />
                </Field>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Desde" htmlFor={`x-${k.key}-from`}>
                    <Input id={`x-${k.key}-from`} name="from" type="month" defaultValue={period} required pattern="\d{4}-\d{2}" />
                  </Field>
                  <Field label="Hasta" htmlFor={`x-${k.key}-to`}>
                    <Input id={`x-${k.key}-to`} name="to" type="month" defaultValue={period} required pattern="\d{4}-\d{2}" />
                  </Field>
                </div>
              )}
              {k.query === "ledger" ? (
                <Field label="Cuenta" htmlFor={`x-${k.key}-account`}>
                  <Select id={`x-${k.key}-account`} name="account" required defaultValue="">
                    <option value="" disabled>Elige una cuenta</option>
                    {accounts.map((a) => (
                      <option key={a.id} value={a.code}>{a.code} · {a.name}</option>
                    ))}
                  </Select>
                </Field>
              ) : null}
              {k.key === "itbms" || k.key === "itbms-detalle" ? <p className="text-xs text-muted">{ITBMS_NOTE}</p> : null}
              <button type="submit" className={buttonClasses("primary", "sm")}>Descargar CSV</button>
            </form>
          </Panel>
        ))}
      </div>
      <Panel title="Descargas anteriores" testId="export-history">
        <ResultRows result={history} what="Contabilidad" empty="Todavía no se ha descargado ningún archivo.">
          {(rows) => (
            <div className="mt-3 overflow-x-auto">
              <table className="data">
                <thead>
                  <tr>
                    <th>Fecha</th>
                    <th>Archivo</th>
                    <th className="text-right">Filas</th>
                    <th>Huella</th>
                    <th>Usuario</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((x) => (
                    <tr key={x.id}>
                      <td className="whitespace-nowrap">{dateTime(x.createdAt)}</td>
                      <td>
                        <span className="block">{x.fileName}</span>
                        <span className="text-xs text-muted">{EXPORT_LOG_KIND[x.kind] ?? x.kind}</span>
                      </td>
                      <td className="text-right">{x.rows}</td>
                      <td className="font-mono text-xs">{x.sha256.slice(0, 12)}</td>
                      <td className="text-xs">{x.createdBy}</td>
                      <td className="space-x-1">
                        {x.provisional ? <Tag tone="amber">Provisional</Tag> : null}
                        {x.changedSinceLast ? <Tag tone="red">Cambió desde la descarga anterior</Tag> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </ResultRows>
      </Panel>
    </section>
  );
}
