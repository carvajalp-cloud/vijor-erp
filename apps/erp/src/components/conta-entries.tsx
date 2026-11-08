import { Checkbox, Field, Select, Textarea, buttonClasses } from "@vijor/ui";
import Link from "next/link";

import { ActionForm } from "@/components/action-form";
import { Amount, ENTRY_KIND, SOURCE_KIND, Tag } from "@/components/conta-ui";
import { Panel, ResultRows, ServiceProblem } from "@/components/ui";
import { reverseEntryAction } from "@/lib/actions";
import { apiResult, tryApi } from "@/lib/api";
import { date, panamaPeriod, periodLabel } from "@/lib/format";
import { type SearchParams, isUuid, one, qs } from "@/lib/params";
import type { ChartAccount, JournalEntryDetail, JournalEntryItem, JournalEntryPage } from "@/lib/types";

const LIMIT = 100;

function filtersOf(sp: SearchParams) {
  const period = one(sp["periodo"]);
  const account = one(sp["cuenta"]);
  const kind = one(sp["tipo"]);
  const cursor = one(sp["cursor"]);
  const entry = one(sp["asiento"]);
  return {
    period: /^\d{4}-(0[1-9]|1[0-2])$/.test(period) ? period : "",
    account: /^[0-9]{3,8}$/.test(account) ? account : "",
    kind: kind === "automatico" || kind === "reverso" ? kind : "",
    cursor: /^\d{4}-\d{2}-\d{2}\|AS-\d{4}-\d+$/.test(cursor) ? cursor : "",
    entry: isUuid(entry) ? entry : "",
  };
}

function Badges({ e }: { e: JournalEntryItem }) {
  return (
    <span className="flex flex-wrap gap-1">
      {e.kind === "reverso" ? <Tag tone="violet">Reverso</Tag> : null}
      {e.reversedBy ? <Tag tone="slate">Revertido</Tag> : null}
      {e.late ? <Tag tone="amber">Tardío</Tag> : null}
      {e.simulated ? <Tag tone="slate">Prueba</Tag> : null}
    </span>
  );
}

/** "Asientos": filters período / cuenta / tipo, the journal table and the entry detail with "Revertir asiento". */
export async function EntriesTab({ sp }: { sp: SearchParams }) {
  const f = filtersOf(sp);
  const [page, accounts] = await Promise.all([
    apiResult<JournalEntryPage>("contabilidad", `/entries${qs({ period: f.period, account: f.account, kind: f.kind, cursor: f.cursor, limit: LIMIT })}`),
    tryApi<ChartAccount[]>("contabilidad", "/accounts", []),
  ]);
  const periods = Array.from({ length: 24 }, (_, i) => panamaPeriod(new Date(), -i));
  const base = { tab: "asientos", periodo: f.period, cuenta: f.account, tipo: f.kind };
  const filtered = f.period !== "" || f.account !== "" || f.kind !== "";
  return (
    <section data-testid="tab-asientos" className="space-y-4">
      <form method="get" action="/contabilidad" className="grid gap-3 rounded-xl border border-line bg-white p-4 sm:grid-cols-2 lg:grid-cols-4">
        <input type="hidden" name="tab" value="asientos" />
        <Field label="Período" htmlFor="e-period">
          <Select id="e-period" name="periodo" defaultValue={f.period}>
            <option value="">Todos</option>
            {periods.map((p) => (
              <option key={p} value={p}>{periodLabel(p)}</option>
            ))}
          </Select>
        </Field>
        <Field label="Cuenta" htmlFor="e-account">
          <Select id="e-account" name="cuenta" defaultValue={f.account}>
            <option value="">Todas</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.code}>{a.code} · {a.name}</option>
            ))}
          </Select>
        </Field>
        <Field label="Tipo" htmlFor="e-kind">
          <Select id="e-kind" name="tipo" defaultValue={f.kind}>
            <option value="">Todos</option>
            {Object.entries(ENTRY_KIND).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </Select>
        </Field>
        <div className="flex items-end gap-2">
          <button type="submit" className={buttonClasses("primary", "sm")}>Filtrar</button>
          {filtered ? <Link href="/contabilidad?tab=asientos" className={buttonClasses("ghost", "sm")}>Limpiar</Link> : null}
        </div>
      </form>
      {f.entry ? <EntryDetail id={f.entry} back={`/contabilidad${qs({ ...base, cursor: f.cursor })}`} /> : null}
      {!page.ok ? (
        <ServiceProblem what="Contabilidad" status={page.status} />
      ) : (
        <ResultRows result={{ ok: true, data: page.data.items }} what="Contabilidad" empty={filtered ? "Ningún asiento coincide con estos filtros." : "Todavía no hay asientos."}>
          {(rows) => (
            <div className="overflow-x-auto rounded-xl border border-line bg-white">
              <table className="data" data-testid="entries-table">
                <thead>
                  <tr>
                    <th>Fecha</th>
                    <th>Asiento</th>
                    <th>Documento</th>
                    <th>Descripción</th>
                    <th className="text-right">Débito</th>
                    <th className="text-right">Crédito</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((e) => (
                    <tr key={e.id}>
                      <td className="whitespace-nowrap">{date(`${e.entryDate}T12:00:00Z`)}</td>
                      <td className="whitespace-nowrap">
                        <Link href={`/contabilidad${qs({ ...base, cursor: f.cursor, asiento: e.id })}`} className="text-brand hover:underline">{e.number}</Link>
                      </td>
                      <td>{e.documentNumber ?? "—"}</td>
                      <td>{e.memo}</td>
                      <td className="text-right"><Amount value={e.totalDebit} /></td>
                      <td className="text-right"><Amount value={e.totalCredit} /></td>
                      <td><Badges e={e} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </ResultRows>
      )}
      {page.ok && page.data.next ? (
        <Link href={`/contabilidad${qs({ ...base, cursor: page.data.next })}`} className={buttonClasses("secondary", "sm")}>Ver más antiguos</Link>
      ) : null}
    </section>
  );
}

/** The entry "drawer": lines with the account and third-party snapshots, the source document and the reversal form. */
async function EntryDetail({ id, back }: { id: string; back: string }) {
  const r = await apiResult<JournalEntryDetail>("contabilidad", `/entries/${id}`);
  if (!r.ok) return <ServiceProblem what="Asiento" status={r.status} />;
  const e = r.data;
  const reversible = e.kind !== "reverso" && !e.reversedBy;
  return (
    <Panel title={`Asiento ${e.number}`} testId="entry-detail" className="border-brand/40">
      <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
        <span>{date(`${e.entryDate}T12:00:00Z`)} · {periodLabel(e.period)} · {ENTRY_KIND[e.kind] ?? e.kind}</span>
        <Badges e={e} />
        <Link href={back} className="ml-auto text-brand hover:underline">Cerrar</Link>
      </div>
      <p className="mt-2 text-sm">{e.memo}</p>
      {e.sourceDocument ? (
        <p className="mt-1 text-sm text-muted">
          {SOURCE_KIND[e.sourceDocument.kind] ?? e.sourceDocument.kind} {e.sourceDocument.documentNumber}
          {e.sourceDocument.fiscalNumber ? ` · número fiscal ${e.sourceDocument.fiscalNumber}` : ""}
          {e.sourceDocument.cufe ? ` · CUFE ${e.sourceDocument.cufe}` : ""}
        </p>
      ) : null}
      {e.reason ? <p className="mt-1 text-sm">Motivo: {e.reason}</p> : null}
      <div className="mt-3 overflow-x-auto">
        <table className="data">
          <thead>
            <tr>
              <th>Cuenta</th>
              <th>Descripción</th>
              <th>Tercero</th>
              <th className="text-right">Débito</th>
              <th className="text-right">Crédito</th>
            </tr>
          </thead>
          <tbody>
            {e.lines.map((l) => (
              <tr key={l.lineNo}>
                <td className="whitespace-nowrap">{l.accountCode} · {l.accountName}</td>
                <td>{l.description}</td>
                <td>{l.thirdPartyName ?? "—"}{l.thirdPartyRuc ? ` · RUC ${l.thirdPartyRuc}${l.thirdPartyDv ? ` DV ${l.thirdPartyDv}` : ""}` : ""}</td>
                <td className="text-right"><Amount value={l.debit} /></td>
                <td className="text-right"><Amount value={l.credit} /></td>
              </tr>
            ))}
            <tr className="font-semibold">
              <td colSpan={3}>Total</td>
              <td className="text-right"><Amount value={e.totalDebit} /></td>
              <td className="text-right"><Amount value={e.totalCredit} /></td>
            </tr>
          </tbody>
        </table>
      </div>
      {reversible ? (
        <details className="mt-4">
          <summary className="cursor-pointer text-sm font-medium text-brand">Revertir asiento</summary>
          <ActionForm action={reverseEntryAction} submitLabel="Revertir asiento" variant="secondary" className="mt-3 space-y-3">
            <input type="hidden" name="id" value={e.id} />
            <Field label="Motivo" htmlFor={`rev-${e.id}`} hint="Al menos 10 caracteres. Queda registrado con tu usuario.">
              <Textarea id={`rev-${e.id}`} name="reason" required minLength={10} maxLength={500} className="min-h-20" />
            </Field>
            <label className="flex items-start gap-2 text-sm">
              <Checkbox name="repost" />
              <span>Volver a contabilizar con las cuentas actuales</span>
            </label>
          </ActionForm>
        </details>
      ) : null}
    </Panel>
  );
}
