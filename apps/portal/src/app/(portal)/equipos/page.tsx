import { Empty, PageHeader, Pill, Unavailable } from "@/components/ui";
import { load } from "@/lib/api";
import { equipmentRows } from "@/lib/equipment";
import { equipmentListSchema } from "@/lib/schemas";
import { t, tOr } from "@/lib/t";

export const metadata = { title: "Equipos" };

/** Equipos (Phase 8, CONTRACT §9.2): mesa's equipment register only; live monitoring lives in Vijor NetOps. */
export default async function EquipmentPage() {
  const items = await load("mesa", "/portal/equipment", equipmentListSchema);
  const rows = items.ok ? equipmentRows(items.data) : [];
  return (
    <>
      <PageHeader title={t("equipment.title")} />
      <div className="space-y-4">
        <p className="text-sm text-muted" data-testid="equipment-intro">
          {t("equipment.intro")}
        </p>
        {!items.ok ? (
          <Unavailable />
        ) : rows.length === 0 ? (
          <Empty text={t("equipment.empty")} />
        ) : (
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="data" data-testid="equipment-table">
              <thead>
                <tr>
                  <th>{t("equipment.col.name")}</th>
                  <th>{t("equipment.col.type")}</th>
                  <th>{t("equipment.col.os")}</th>
                  <th>{t("equipment.col.site")}</th>
                  <th>{t("equipment.col.status")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key} data-testid="equipment-row">
                    <td className="font-semibold">{r.hostname}</td>
                    <td>{r.typeLabel}</td>
                    <td>{r.os ?? "—"}</td>
                    <td>{r.siteName ?? "—"}</td>
                    <td>
                      <Pill value={r.status} label={tOr(`equipment.status.${r.status}`, r.status)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
