import { notFound } from "next/navigation";

import { auth } from "@/auth";
import { ServicePriceRow } from "@/components/services-admin";
import { PageHeader } from "@/components/ui";
import { tryApi } from "@/lib/api";
import type { ServiceRow } from "@/lib/service-actions";

/** A4 (admin): prices and internal costs of the 2027 services. Saving makes a new version; signed contracts keep theirs. */
export default async function ServicesCatalogPage() {
  const session = await auth();
  if (!(session?.roles ?? []).includes("admin")) notFound();
  const rows = await tryApi<(ServiceRow & { internalCost: string | null })[]>("catalogo", "/admin/services", []);
  return (
    <div className="space-y-5">
      <PageHeader title="Servicios 2027 · precios" subtitle="Precio al cliente sin ITBMS. El costo interno solo lo ves tú." />
      <table className="data">
        <thead><tr><th>Servicio</th><th>Precio</th><th>Costo interno</th><th>Parámetros</th><th></th></tr></thead>
        <tbody>{rows.map((r) => <ServicePriceRow key={r.code} row={{ ...r, internalCost: r.internalCost ?? "0.00" }} />)}</tbody>
      </table>
    </div>
  );
}
