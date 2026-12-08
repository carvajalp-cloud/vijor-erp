import { buttonClasses } from "@vijor/ui";
import Link from "next/link";

import { auth } from "@/auth";
import { PageHeader, Pill } from "@/components/ui";
import { tryApi } from "@/lib/api";
import copy from "@/messages/es-PA.json";

interface Row { id: string; number: string; status: keyof typeof copy.servicios.estado; mrcTotal: string; nrcTotal: string; createdAt: string; lead: { id: string; contactName: string; company: string | null; ownerName: string | null } }

/** A4 (Phase 9): every 2027 services proposal; Pablo's queue first. New ones start from the lead card. */
export default async function ServicesPage() {
  const session = await auth();
  const isAdmin = (session?.roles ?? []).includes("admin");
  const rows = await tryApi<Row[]>("ventas", "/service-proposals?limit=100", []);
  const usd = (a: string) => `US$${Number(a).toFixed(2)}`;
  const sorted = [...rows.filter((r) => r.status === "por_aprobar"), ...rows.filter((r) => r.status !== "por_aprobar")];
  return (
    <div className="space-y-5">
      <PageHeader
        title="Servicios 2027"
        subtitle="Las propuestas nuevas se crean desde la ficha del lead."
        actions={isAdmin ? (
          <div className="flex flex-wrap gap-2">
            <Link href="/servicios/catalogo" className={buttonClasses("secondary", "sm")}>Precios</Link>
            <Link href="/servicios/operadores" className={buttonClasses("secondary", "sm")}>Operadores</Link>
            <Link href="/servicios/comisiones" className={buttonClasses("secondary", "sm")}>Comisiones</Link>
          </div>
        ) : undefined}
      />
      <table className="data">
        <thead><tr><th>Número</th><th>Cliente</th><th>Estado</th><th>Al mes</th><th>Una sola vez</th></tr></thead>
        <tbody>
          {sorted.map((r) => (
            <tr key={r.id}>
              <td><Link href={`/servicios/${r.id}`} className="text-brand hover:underline">{r.number}</Link></td>
              <td>{r.lead.company ?? r.lead.contactName}<div className="text-xs text-muted">{r.lead.ownerName}</div></td>
              <td><Pill value={r.status} label={copy.servicios.estado[r.status]} /></td>
              <td>{usd(r.mrcTotal)}</td>
              <td>{usd(r.nrcTotal)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
