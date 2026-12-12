import Link from "next/link";

import { Empty, PageHeader, Pill } from "@/components/ui";
import { tryApi } from "@/lib/api";
import { CONTRACT_STATUS, dateTime, money } from "@/lib/format";

interface SalesContract { id: string; number: string; status: string; planName: string; users: number; monthlyTotal: string; sentAt: string | null; signedAt: string | null; lead: { id: string; contactName: string; company: string | null } }
interface CustomerContract { id: string; number: string; kind: string; status: string; planName: string; users: number; monthlyTotal: string; startAt: string; endAt: string; account: { id: string; company: string } }

export default async function ContractsPage() {
  const [sales, customers] = await Promise.all([tryApi<SalesContract[]>("ventas", "/contracts", []), tryApi<CustomerContract[]>("clientes", "/contracts", [])]);
  return (
    <div className="space-y-8">
      <div>
        <PageHeader title="Contratos en firma" subtitle="Generados automáticamente al aceptar la cotización; se firman con código" />
        {sales.length === 0 ? <Empty text="Sin contratos en proceso." /> : (
          <table className="data"><thead><tr><th>Número</th><th>Empresa</th><th>Servicio</th><th>Mensualidad</th><th>Estado</th><th>Enviado</th><th>Firmado</th></tr></thead>
            <tbody>{sales.map((c) => (<tr key={c.id}><td><Link href={`/contratos/${c.id}`} className="font-medium text-brand hover:underline">{c.number}</Link></td><td>{c.lead.company ?? c.lead.contactName}</td><td>{c.planName} · {c.users} usuarios</td><td>{money(c.monthlyTotal)}</td><td><Pill value={c.status} label={CONTRACT_STATUS[c.status]} /></td><td>{dateTime(c.sentAt)}</td><td>{dateTime(c.signedAt)}</td></tr>))}</tbody>
          </table>
        )}
      </div>
      <div>
        <PageHeader title="Contratos vigentes" subtitle="Lo que cada cliente tiene contratado (módulo clientes)" />
        {customers.length === 0 ? <Empty text="Sin contratos vigentes." /> : (
          <table className="data"><thead><tr><th>Número</th><th>Cliente</th><th>Tipo</th><th>Servicio</th><th>Mensualidad</th><th>Inicio</th><th>Vence</th><th>Estado</th></tr></thead>
            <tbody>{customers.map((c) => (<tr key={c.id}><td>{c.number}</td><td><Link href={`/clientes/${c.account.id}`} className="text-brand hover:underline">{c.account.company}</Link></td><td>{c.kind}</td><td>{c.planName}{c.users ? ` · ${c.users} usuarios` : ""}</td><td>{money(c.monthlyTotal)}</td><td>{dateTime(c.startAt)}</td><td>{dateTime(c.endAt)}</td><td><Pill value={c.status} label={CONTRACT_STATUS[c.status]} /></td></tr>))}</tbody>
          </table>
        )}
      </div>
    </div>
  );
}
