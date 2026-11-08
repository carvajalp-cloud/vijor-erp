import { Field, Input, Select, buttonClasses } from "@vijor/ui";

import { Amount } from "@/components/conta-ui";
import { ATTRIBUTION_HEADERS, ATTRIBUTION_NOTE } from "@/components/merc-ui";
import { Banner, ServiceProblem } from "@/components/ui";
import { apiResult } from "@/lib/api";
import { type SearchParams, one, qs } from "@/lib/params";
import type { AttributionReportView } from "@/lib/types";

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export function attributionQuery(sp: SearchParams | URLSearchParams) {
  const get = (k: string): string => (sp instanceof URLSearchParams ? (sp.get(k) ?? "").trim() : one(sp[k]));
  const model = get("modelo") === "ultimo" ? "ultimo" : "primer";
  const byRaw = get("por");
  const by = byRaw === "fuente" || byRaw === "campana" ? byRaw : "canal";
  const from = get("desde");
  const to = get("hasta");
  return { model, by, from: DAY.test(from) ? from : "", to: DAY.test(to) ? to : "" } as const;
}

/** "Atribución" (D30–D33): single-touch report by channel, source/medium or campaign over a lead-creation range. */
export async function AttributionTab({ sp }: { sp: SearchParams }) {
  const q = attributionQuery(sp);
  const r = await apiResult<AttributionReportView>("mercadeo", `/attribution${qs({ model: q.model, by: q.by, from: q.from, to: q.to })}`);
  const csvHref = `/mercadeo/atribucion/csv${qs({ modelo: q.model, por: q.by, desde: q.from || (r.ok ? r.data.from : ""), hasta: q.to || (r.ok ? r.data.to : "") })}`;
  return (
    <section data-testid="tab-atribucion" className="space-y-4">
      <form method="get" action="/mercadeo" className="grid gap-3 rounded-xl border border-line bg-white p-4 sm:grid-cols-2 lg:grid-cols-5">
        <input type="hidden" name="tab" value="atribucion" />
        <Field label="Modelo" htmlFor="a-model">
          <Select id="a-model" name="modelo" defaultValue={q.model}>
            <option value="primer">Primer contacto</option>
            <option value="ultimo">Último contacto</option>
          </Select>
        </Field>
        <Field label="Agrupar por" htmlFor="a-by">
          <Select id="a-by" name="por" defaultValue={q.by}>
            <option value="canal">Canal</option>
            <option value="fuente">Fuente</option>
            <option value="campana">Campaña</option>
          </Select>
        </Field>
        <Field label="Desde" htmlFor="a-from">
          <Input id="a-from" name="desde" type="date" defaultValue={q.from || (r.ok ? r.data.from : "")} />
        </Field>
        <Field label="Hasta" htmlFor="a-to">
          <Input id="a-to" name="hasta" type="date" defaultValue={q.to || (r.ok ? r.data.to : "")} />
        </Field>
        <div className="flex items-end gap-2">
          <button type="submit" className={buttonClasses("primary", "sm")}>Ver</button>
          <a href={csvHref} className={buttonClasses("secondary", "sm")} data-testid="attribution-csv">Descargar CSV</a>
        </div>
      </form>
      <Banner>{ATTRIBUTION_NOTE}</Banner>
      {!r.ok ? (
        <ServiceProblem what="Mercadeo" status={r.status} />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-line bg-white">
          <table className="data" data-testid="attribution-table">
            <thead>
              <tr>
                {ATTRIBUTION_HEADERS.map((h, i) => (
                  <th key={h} scope="col" className={i === 0 ? "" : "text-right"}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {r.data.rows.length === 0 ? (
                <tr>
                  <td colSpan={ATTRIBUTION_HEADERS.length} className="text-center text-muted">No hay leads creados en ese rango.</td>
                </tr>
              ) : (
                r.data.rows.map((x) => (
                  <tr key={x.key}>
                    <td>{x.label}</td>
                    <td className="text-right">{x.leads}</td>
                    <td className="text-right">{x.visits}</td>
                    <td className="text-right">{x.quotes}</td>
                    <td className="text-right">{x.contracts}</td>
                    <td className="text-right"><Amount value={x.signedMonthly} /></td>
                    <td className="text-right"><Amount value={x.invoicedNet} /></td>
                    <td className="text-right"><Amount value={x.collected} /></td>
                  </tr>
                ))
              )}
              <tr className="font-semibold">
                <td>TOTAL</td>
                <td className="text-right">{r.data.totals.leads}</td>
                <td className="text-right">{r.data.totals.visits}</td>
                <td className="text-right">{r.data.totals.quotes}</td>
                <td className="text-right">{r.data.totals.contracts}</td>
                <td className="text-right"><Amount value={r.data.totals.signedMonthly} /></td>
                <td className="text-right"><Amount value={r.data.totals.invoicedNet} /></td>
                <td className="text-right"><Amount value={r.data.totals.collected} /></td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
