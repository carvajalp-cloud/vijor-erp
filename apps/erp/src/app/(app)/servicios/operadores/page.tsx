import { notFound } from "next/navigation";

import { auth } from "@/auth";
import { CarrierRow, type CarrierRowView } from "@/components/services-admin";
import { PageHeader } from "@/components/ui";
import { tryApi } from "@/lib/api";

/** A4 (admin): carriers for Internet Vijor. Without «convenio de reventa vigente» the resale is refused. Internal only. */
export default async function CarriersPage() {
  const session = await auth();
  if (!(session?.roles ?? []).includes("admin")) notFound();
  const rows = await tryApi<CarrierRowView[]>("catalogo", "/admin/carriers", []);
  return (
    <div className="space-y-5">
      <PageHeader title="Operadores" subtitle="El operador solo aparece en el contrato, nunca en la propuesta ni en el mensaje." />
      <table className="data">
        <thead><tr><th>Código</th><th>Nombre</th><th>Convenio</th><th>Referencia</th><th>Vence</th><th>Estado</th><th></th></tr></thead>
        <tbody>
          {rows.map((r) => <CarrierRow key={r.code} row={r} />)}
          <CarrierRow />
        </tbody>
      </table>
    </div>
  );
}
