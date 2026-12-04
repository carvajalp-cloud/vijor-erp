import Link from "next/link";

import { NewRenewalForm, RenewalRowActions } from "@/components/renewal-forms";
import { Empty, PageHeader, Panel, Pill, ServiceProblem, Stat } from "@/components/ui";
import { apiResult, tryApi } from "@/lib/api";
import { RENEWAL_KIND, RENEWAL_STATE, RENEWAL_STATUS, dateTime, dayOnly, money } from "@/lib/format";
import { type SearchParams, isUuid, one, qs } from "@/lib/params";

interface Renewal {
  id: string; kind: string; description: string; vendor: string | null; reference: string | null; quantity: number | null; expiresOn: string; daysLeft: number; state: string; status: string;
  noticeDays: number; priceAmount: string | null; lastContactAt: string | null; notes: string | null; closedNote: string | null; suggestedNext: string;
  account: { id: string; company: string; status: string };
}

const VIEWS: Record<string, string> = { proximos: "Próximos 60 días y vencidos", abiertos: "Todos los vigentes", cerrado: "Cerrados" };

/** Manual: "la supervisora llama por renovaciones" — what expires in the notice window, with the call and the renewal. */
export default async function VencimientosPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const view = VIEWS[one(sp["view"])] ? one(sp["view"]) : "proximos";
  const accountId = isUuid(one(sp["accountId"])) ? one(sp["accountId"]) : "";
  const query = view === "proximos" ? { within: 60 } : { state: view };
  const [res, summary, accounts] = await Promise.all([
    apiResult<Renewal[]>("clientes", `/renewals${qs({ ...query, accountId })}`),
    tryApi<Record<string, number> | null>("clientes", "/renewals/summary", null),
    tryApi<{ id: string; company: string }[]>("clientes", "/accounts", []),
  ]);
  return (
    <div className="space-y-6">
      <PageHeader title="Vencimientos" subtitle="Licencias, garantías, dominios y certificados de cada cliente. Se avisa 60 días antes." />
      {summary ? (
        <div className="grid gap-3 sm:grid-cols-3">
          <Stat label="Por vencer" value={summary["por_vencer"] ?? 0} hint="dentro del aviso" />
          <Stat label="Vencidos" value={summary["vencido"] ?? 0} hint="sin renovar" />
          <Stat label="Al día" value={summary["al_dia"] ?? 0} />
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {Object.entries(VIEWS).map(([k, v]) => (
          <Link key={k} href={`/vencimientos${qs({ view: k === "proximos" ? "" : k, accountId })}`} className={`pill ${view === k ? "bg-brand text-white" : "border border-line bg-white"}`}>{v}</Link>
        ))}
        {accountId ? <Link href={`/vencimientos${qs({ view: view === "proximos" ? "" : view })}`} className="pill border border-line bg-white">Quitar filtro de cliente ✕</Link> : null}
      </div>
      {!res.ok ? (
        <ServiceProblem what="Clientes" status={res.status} />
      ) : res.data.length === 0 ? (
        <Empty text="Nada en esta vista." />
      ) : (
        <ul className="space-y-3" data-testid="renewals-list">
          {res.data.map((r) => (
            <li key={r.id} className="grid gap-3 rounded-xl border border-line bg-white p-4 md:grid-cols-2">
              <div className="text-sm">
                <p className="font-semibold">
                  <Pill value={r.state} label={r.state === "cerrado" ? RENEWAL_STATUS[r.status] : RENEWAL_STATE[r.state]} /> {r.description}
                </p>
                <p className="mt-1">
                  <Link href={`/vencimientos?accountId=${r.account.id}`} className="text-brand hover:underline">{r.account.company}</Link>
                  {" · "}<Link href={`/clientes/${r.account.id}`} className="text-xs text-muted hover:underline">ficha</Link>
                </p>
                <p className="text-xs text-muted">
                  {RENEWAL_KIND[r.kind]}{r.vendor ? ` · ${r.vendor}` : ""}{r.quantity ? ` · ${r.quantity} u.` : ""}{r.reference ? ` · ${r.reference}` : ""}
                </p>
                <p className="mt-1">
                  Vence el {dayOnly(r.expiresOn)}
                  {r.state !== "cerrado" ? <span className={r.daysLeft < 0 ? "text-red-600" : r.daysLeft <= r.noticeDays ? "text-amber-700" : ""}> ({r.daysLeft < 0 ? `hace ${-r.daysLeft} días` : r.daysLeft === 0 ? "hoy" : `en ${r.daysLeft} días`})</span> : null}
                  {r.priceAmount ? ` · ${money(r.priceAmount)}` : ""}
                </p>
                {r.lastContactAt ? <p className="text-xs text-muted">Último contacto: {dateTime(r.lastContactAt)}</p> : null}
                {r.notes ? <p className="mt-1 whitespace-pre-wrap text-xs">{r.notes}</p> : null}
                {r.closedNote ? <p className="mt-1 text-xs text-muted">{r.closedNote}</p> : null}
              </div>
              {r.state !== "cerrado" ? <RenewalRowActions id={r.id} suggestedNext={r.suggestedNext} /> : null}
            </li>
          ))}
        </ul>
      )}
      <Panel title="Nuevo vencimiento">
        <NewRenewalForm accounts={accounts} accountId={accountId || undefined} />
      </Panel>
    </div>
  );
}
