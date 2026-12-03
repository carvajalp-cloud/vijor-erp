import { buttonClasses } from "@vijor/ui";
import Link from "next/link";

import { Empty, PageHeader } from "@/components/ui";
import { tryApi } from "@/lib/api";
import { money } from "@/lib/format";
import { type SearchParams, one } from "@/lib/params";

interface Expense {
  id: string; date: string; period: string; supplierName: string | null; documentNumber: string | null; description: string;
  categoryLabel: string; paidWithLabel: string; subtotal: string; itbms: string; total: string; status: string; detail: string | null; hasReceipt: boolean;
}

const STATUS: Record<string, string> = { contabilizado: "Registrado", pendiente: "Pendiente", ignorado: "Descartado" };
const monthLabel = (p: string): string => {
  const [y, m] = p.split("-");
  return new Date(Number(y), Number(m) - 1, 1).toLocaleDateString("es-PA", { month: "long", year: "numeric" });
};

/** Gastos: what was bought, grouped by month with its totals; each one with its automatic entry and invoice photo. */
export default async function ExpensesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const created = one(sp["nuevo"]);
  const status = one(sp["estado"]);
  const photoError = one(sp["foto"]);
  const detail = one(sp["detalle"]);
  const expenses = await tryApi<Expense[] | null>("contabilidad", "/expenses?limit=300", null);
  const months = new Map<string, Expense[]>();
  for (const e of expenses ?? []) months.set(e.period, [...(months.get(e.period) ?? []), e]);

  return (
    <div className="space-y-6">
      <PageHeader title="Gastos" subtitle="Cada gasto hace su asiento solo y guarda la foto de la factura" actions={<Link href="/contabilidad/gastos/nuevo" className={buttonClasses("primary", "sm")} data-testid="new-expense">Nuevo gasto</Link>} />
      {created ? (
        <div className={`rounded-xl border p-4 text-sm ${status === "contabilizado" ? "border-green-200 bg-green-50" : "border-amber-200 bg-amber-50"}`} role="status">
          {status === "contabilizado" ? "Gasto guardado y registrado en la contabilidad." : `Gasto guardado, pero el asiento quedó pendiente${detail ? `: ${detail}` : "."}`}
          {photoError ? <span className="block text-red-700">La foto no se pudo subir: {photoError}</span> : null}
        </div>
      ) : null}
      {expenses === null ? (
        <p className="rounded-xl border border-line bg-white p-5 text-sm text-muted">Contabilidad no responde en este momento.</p>
      ) : expenses.length === 0 ? (
        <Empty text="Todavía no hay gastos. Toca «Nuevo gasto» y toma la foto de la factura." />
      ) : (
        [...months.entries()].map(([period, list]) => {
          const sum = (k: "subtotal" | "itbms" | "total") => list.reduce((a, e) => a + Number(e[k]), 0).toFixed(2);
          return (
            <section key={period} className="space-y-2">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-lg font-bold capitalize">{monthLabel(period)}</h2>
                <p className="text-sm text-muted">Total {money(sum("total"))} · ITBMS {money(sum("itbms"))} · sin ITBMS {money(sum("subtotal"))}</p>
              </div>
              <ul className="space-y-2">
                {list.map((e) => (
                  <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-white p-3" data-testid="expense-row">
                    <div className="min-w-0">
                      <p className="font-semibold text-ink">{e.supplierName} <span className="font-normal text-muted">· {e.description}</span></p>
                      <p className="text-xs text-muted">{e.date} · {e.categoryLabel} · {e.paidWithLabel}{e.documentNumber && e.documentNumber !== "S/N" ? ` · Fact. ${e.documentNumber}` : ""}</p>
                      {e.status !== "contabilizado" ? <p className="text-xs text-amber-700">{STATUS[e.status] ?? e.status}{e.detail ? `: ${e.detail}` : ""}</p> : null}
                    </div>
                    <div className="flex items-center gap-3">
                      {e.hasReceipt ? <a href={`/contabilidad/gastos/${e.id}/recibo`} target="_blank" rel="noopener" className="text-sm font-semibold text-brand hover:underline">Ver factura</a> : <span className="text-xs text-muted">sin foto</span>}
                      <span className="text-base font-bold">{money(e.total)}</span>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          );
        })
      )}
    </div>
  );
}
