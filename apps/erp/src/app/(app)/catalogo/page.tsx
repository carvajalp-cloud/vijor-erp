import Link from "next/link";

import { auth } from "@/auth";
import { ActionForm } from "@/components/action-form";
import { CarrierRow, type CarrierRowView, ServicePriceRow } from "@/components/services-admin";
import { Empty, PageHeader } from "@/components/ui";
import { setExtraVisitPriceAction } from "@/lib/actions";
import { tryApi } from "@/lib/api";
import { money } from "@/lib/format";
import type { ServiceRow } from "@/lib/service-actions";

interface Product { slug: string; category: string; name: string; summary: string; active: boolean }
interface Addon { code: string; name: string; price: { amount: string } | string; billing?: string }

const UNIT: Record<string, string> = { sede: "sede", usuario: "usuario", local: "local", enlace: "enlace", unidad: "unidad", servidor: "servidor" };
const amount = (p: Addon["price"]) => (typeof p === "string" ? p : p.amount);

/** Pablo 17-12: everything Vijor sells, in one place (services, extra visit, carriers, equipment). Admin edits here. */
export default async function CatalogPage() {
  const session = await auth();
  const isAdmin = (session?.roles ?? []).includes("admin");
  const [services, adminServices, addons, carriers, products] = await Promise.all([
    tryApi<Omit<ServiceRow, "internalCost">[]>("catalogo", "/services", []),
    isAdmin ? tryApi<(ServiceRow & { internalCost: string | null })[]>("catalogo", "/admin/services", []) : Promise.resolve([]),
    tryApi<Addon[]>("catalogo", "/addons", []),
    isAdmin ? tryApi<CarrierRowView[]>("catalogo", "/admin/carriers", []) : Promise.resolve([]),
    tryApi<Product[]>("catalogo", "/products", []),
  ]);
  const visit = addons.find((a) => a.code === "visita_adicional");
  return (
    <div className="space-y-8">
      <PageHeader title="Catálogo" subtitle="Todo lo que vendes: una sola fuente para la propuesta, el contrato y la factura." />

      <section data-testid="catalog-services">
        <h2 className="mb-1 text-lg font-bold">Servicios</h2>
        <p className="mb-3 text-xs text-muted">Precio sin ITBMS. Un cambio crea una versión nueva; los contratos firmados conservan la suya.</p>
        {isAdmin ? (
          <table className="data">
            <thead><tr><th>Servicio</th><th>Precio</th><th>Costo interno</th><th>Parámetros</th><th></th></tr></thead>
            <tbody>{adminServices.map((r) => <ServicePriceRow key={r.code} row={{ ...r, internalCost: r.internalCost ?? "0.00" }} />)}</tbody>
          </table>
        ) : services.length === 0 ? <Empty text="Sin servicios publicados." /> : (
          <table className="data">
            <thead><tr><th>Servicio</th><th>Precio</th><th>Cobro</th></tr></thead>
            <tbody>
              {services.map((s) => (
                <tr key={s.code}>
                  <td><p className="font-medium">{s.name}</p><p className="text-xs text-muted">{s.summary}</p></td>
                  <td>{s.pricing === "costo_mas_margen" ? <span className="text-muted">Se cotiza</span> : <>{money(s.price)} <span className="text-xs text-muted">por {UNIT[s.unit] ?? s.unit}</span></>}</td>
                  <td>{s.chargeType === "mrc" ? "Mensual" : "Una sola vez"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section data-testid="catalog-extra-visit">
        <h2 className="mb-1 text-lg font-bold">Visita adicional en sitio</h2>
        <p className="mb-3 text-xs text-muted">La que pasa del cupo del cliente; se le cotiza sola antes de ir.</p>
        {visit ? (
          isAdmin ? (
            <ActionForm action={setExtraVisitPriceAction} submitLabel="Guardar precio" className="flex flex-wrap items-end gap-3">
              <label className="text-sm">Precio sin ITBMS (US$)
                <input name="price" defaultValue={amount(visit.price)} inputMode="decimal" className="ml-2 w-28 rounded-lg border border-line px-3 py-2" />
              </label>
            </ActionForm>
          ) : <p className="text-sm">{money(amount(visit.price))} por visita</p>
        ) : <Empty text="La visita adicional no está en el catálogo." />}
      </section>

      {isAdmin ? (
        <section data-testid="catalog-carriers">
          <h2 className="mb-1 text-lg font-bold">Operadores de internet</h2>
          <p className="mb-3 text-xs text-muted">Solo aparecen en el contrato, nunca en la propuesta ni en el mensaje.</p>
          <table className="data">
            <thead><tr><th>Código</th><th>Nombre</th><th>Convenio</th><th>Referencia</th><th>Vence</th><th>Estado</th><th></th></tr></thead>
            <tbody>
              {carriers.map((r) => <CarrierRow key={r.code} row={r} />)}
              <CarrierRow />
            </tbody>
          </table>
        </section>
      ) : null}

      <section>
        <h2 className="mb-3 text-lg font-bold">Equipos ({products.length})</h2>
        <table className="data"><thead><tr><th>Categoría</th><th>Equipo</th><th>Resumen</th><th>Activo</th></tr></thead>
          <tbody>{products.map((p) => (<tr key={p.slug}><td>{p.category}</td><td>{p.name}</td><td>{p.summary}</td><td>{p.active ? "sí" : "no"}</td></tr>))}</tbody>
        </table>
        <p className="mt-2 text-xs text-muted">Otros productos y trabajos se cotizan con «Mis productos» en <Link href="/cotizaciones/nueva" className="text-brand hover:underline">Cotizar</Link>.</p>
      </section>
    </div>
  );
}
