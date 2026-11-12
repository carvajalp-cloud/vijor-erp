import { Field, Input, Select, buttonClasses } from "@vijor/ui";
import Link from "next/link";

import { Empty, PageHeader, Pill, ServiceProblem } from "@/components/ui";
import { apiResult } from "@/lib/api";
import { EQUIPMENT_SOURCE, EQUIPMENT_STATUS, EQUIPMENT_TYPE, dateTime } from "@/lib/format";
import { type SearchParams, one, qs } from "@/lib/params";
import type { EquipmentListItem } from "@/lib/types";

const LIMIT = 500;
const known = (map: Record<string, string>, key: string): boolean => key !== "" && Object.hasOwn(map, key);

/**
 * /inventario (stretch S3): every customer's equipment from mesa's register, with links to the account's equipment
 * tab. Phase 8 (D13): the register is the commercial asset record; the live technical inventory is in Vijor NetOps.
 */
export default async function InventoryPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const f = {
    q: one(sp["q"]).slice(0, 80).trim(),
    source: known(EQUIPMENT_SOURCE, one(sp["source"])) ? one(sp["source"]) : "",
    status: known(EQUIPMENT_STATUS, one(sp["status"])) ? one(sp["status"]) : "",
  };
  const result = await apiResult<EquipmentListItem[]>("mesa", `/equipment${qs({ ...f, limit: LIMIT })}`);
  const filtered = f.q !== "" || f.source !== "" || f.status !== "";
  return (
    <div>
      <PageHeader title="Inventario" subtitle="Los equipos registrados de todos los clientes, incluidos los que prestamos en comodato" />
      <form method="get" action="/inventario" className="mb-4 grid gap-3 rounded-xl border border-line bg-white p-4 sm:grid-cols-4" data-testid="inventory-filters">
        <Field label="Texto" htmlFor="i-q">
          <Input id="i-q" name="q" defaultValue={f.q} maxLength={80} placeholder="Equipo, serie o cliente" />
        </Field>
        <Field label="Origen" htmlFor="i-source">
          <Select id="i-source" name="source" defaultValue={f.source}>
            <option value="">Todos</option>
            {Object.entries(EQUIPMENT_SOURCE).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </Select>
        </Field>
        <Field label="Estado" htmlFor="i-status">
          <Select id="i-status" name="status" defaultValue={f.status}>
            <option value="">Todos</option>
            {Object.entries(EQUIPMENT_STATUS).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </Select>
        </Field>
        <div className="flex items-end gap-2">
          <button type="submit" className={buttonClasses("primary", "sm")}>Filtrar</button>
          {filtered ? <Link href="/inventario" className={buttonClasses("ghost", "sm")}>Limpiar</Link> : null}
        </div>
      </form>
      {!result.ok ? (
        <ServiceProblem what="Mesa de ayuda" status={result.status} />
      ) : result.data.length === 0 ? (
        <Empty text={filtered ? "Ningún equipo coincide con estos filtros." : "Todavía no hay equipos registrados."} />
      ) : (
        <>
          <p className="mb-2 text-xs text-muted">
            {result.data.length === LIMIT ? `Se muestran los primeros ${LIMIT} equipos: usa los filtros para acotar.` : `${result.data.length} equipo(s)`}
          </p>
          <div className="overflow-x-auto">
            <table className="data" data-testid="inventory-table">
              <thead>
                <tr><th>Equipo</th><th>Cliente</th><th>Tipo</th><th>Sistema</th><th>Estado</th><th>Origen</th><th>Actualizado</th></tr>
              </thead>
              <tbody>
                {result.data.map((e) => (
                  <tr key={e.id}>
                    <td>
                      <span className="font-medium">{e.hostname}</span>
                      {e.serial ? <span className="block text-xs text-muted">Serie {e.serial}</span> : null}
                    </td>
                    <td>
                      <Link href={`/clientes/${e.accountId}?tab=equipos`} className="text-brand hover:underline">{e.company}</Link>
                    </td>
                    <td>{EQUIPMENT_TYPE[e.type] ?? e.type}</td>
                    <td>{e.os ?? "—"}</td>
                    <td><Pill value={e.status} label={EQUIPMENT_STATUS[e.status] ?? e.status} /></td>
                    <td>{EQUIPMENT_SOURCE[e.source] ?? e.source}</td>
                    <td>{dateTime(e.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
