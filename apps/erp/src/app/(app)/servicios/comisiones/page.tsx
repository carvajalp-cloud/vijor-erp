import { notFound } from "next/navigation";

import { auth } from "@/auth";
import { CommissionButtons, SellerRow } from "@/components/services-admin";
import { PageHeader, Pill } from "@/components/ui";
import { tryApi } from "@/lib/api";

interface Commission { id: string; ownerName: string | null; eligible: boolean; mrcPart: string; nrcPart: string; total: string; status: string; signedAt: string; paidInvoices: number }
interface Seller { ownerId: string; name: string; commissionEligible: boolean; phone: string | null }

const STATUS: Record<string, string> = { por_pagar: "Retenida", liberada: "Lista para pagar", pagada: "Pagada", anulada: "Anulada" };

/** A4 (admin): one month of new MRC (Internet Vijor only by its margin) + 10 % of the NRC margin; held until 3 paid invoices. */
export default async function CommissionsPage() {
  const session = await auth();
  if (!(session?.roles ?? []).includes("admin")) notFound();
  const [rows, team] = await Promise.all([tryApi<Commission[]>("ventas", "/admin/commissions", []), tryApi<Seller[]>("ventas", "/sales-team", [])]);
  const usd = (a: string) => `US$${Number(a).toFixed(2)}`;
  return (
    <div className="space-y-8">
      <PageHeader title="Comisiones" subtitle="Se liberan cuando el cliente tiene 3 facturas pagadas." />
      <table className="data">
        <thead><tr><th>Vendedor</th><th>Firmado</th><th>Mensual</th><th>Pago único</th><th>Total</th><th>Facturas pagadas</th><th>Estado</th><th></th></tr></thead>
        <tbody>
          {rows.map((c) => (
            <tr key={c.id}>
              <td>{c.ownerName ?? "—"}{c.eligible ? null : <div className="text-xs text-muted">Sin comisión</div>}</td>
              <td>{c.signedAt.slice(0, 10)}</td>
              <td>{usd(c.mrcPart)}</td>
              <td>{usd(c.nrcPart)}</td>
              <td className="font-semibold">{usd(c.total)}</td>
              <td>{c.paidInvoices} de 3</td>
              <td><Pill value={c.status} label={STATUS[c.status] ?? c.status} /></td>
              <td><CommissionButtons id={c.id} status={c.status} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <section>
        <h2 className="mb-2 font-bold">Equipo de ventas</h2>
        <table className="data">
          <thead><tr><th>Nombre</th><th>Comisión</th><th>Teléfono en la propuesta</th><th></th></tr></thead>
          <tbody>{team.map((s) => <SellerRow key={s.ownerId} ownerId={s.ownerId} name={s.name} eligible={s.commissionEligible} phone={s.phone} />)}</tbody>
        </table>
      </section>
    </div>
  );
}
