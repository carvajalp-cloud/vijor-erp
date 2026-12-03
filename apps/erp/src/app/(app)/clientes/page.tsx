import { buttonClasses } from "@vijor/ui";
import Link from "next/link";

import { Empty, PageHeader, Pill } from "@/components/ui";
import { tryApi } from "@/lib/api";
import { fiscalPending } from "@/lib/format";
import { CONTRACT_STATUS, dateTime, money } from "@/lib/format";

interface Account { id: string; company: string; ruc: string; dv: string; status: string; billingEmail: string; whatsapp: string; createdAt: string; contracts: { id: string; kind: string; planName: string; users: number; status: string; endAt: string; monthlyTotal: string }[] }

export default async function AccountsPage() {
  const accounts = await tryApi<Account[]>("clientes", "/accounts", []);
  return (
    <div>
      <PageHeader
        title="Clientes"
        subtitle="Se crean solos al firmar un contrato, o a mano con «Nuevo cliente»"
        actions={<Link href="/clientes/nuevo" className={buttonClasses("primary", "sm")} data-testid="new-account">Nuevo cliente</Link>}
      />
      {accounts.length === 0 ? <Empty text="Todavía no hay clientes. Aparecen al firmar un contrato, o regístralos con «Nuevo cliente»." /> : (
        <table className="data" data-testid="accounts-table">
          <thead><tr><th>Empresa</th><th>RUC</th><th>Contratos</th><th>Mensualidad</th><th>Estado</th><th>Desde</th></tr></thead>
          <tbody>
            {accounts.map((a) => (
              <tr key={a.id}>
                <td><Link href={`/clientes/${a.id}`} className="font-medium text-brand hover:underline">{a.company}</Link><span className="block text-xs text-muted">{a.whatsapp} · {a.billingEmail}</span></td>
                <td>{fiscalPending(a.ruc) ? <span className="text-amber-700">RUC pendiente</span> : `${a.ruc} DV ${a.dv}`}</td>
                <td>{a.contracts.map((c) => (<span key={c.id} className="mr-2 inline-block">{c.planName}{c.users ? ` (${c.users})` : ""} <Pill value={c.status} label={CONTRACT_STATUS[c.status]} /></span>))}</td>
                <td>{money(a.contracts.filter((c) => c.status !== "cancelado").reduce((s, c) => s + Number(c.monthlyTotal), 0).toFixed(2))}</td>
                <td><Pill value={a.status} label={CONTRACT_STATUS[a.status] ?? a.status} /></td>
                <td>{dateTime(a.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
