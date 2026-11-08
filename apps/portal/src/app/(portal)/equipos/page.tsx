import { Banner, Empty, PageHeader, Panel, Pill, Unavailable } from "@/components/ui";
import { load } from "@/lib/api";
import { type EquipmentRow, mergeEquipment } from "@/lib/equipment";
import { formatDate } from "@/lib/format";
import { equipmentListSchema, monitoringSchema } from "@/lib/schemas";
import { t } from "@/lib/t";

export const metadata = { title: "Equipos" };

function backupText(b: EquipmentRow["backup"]): string {
  if (!b) return t("equipment.noBackup");
  if (b.ok) return t("equipment.backupOk", { date: formatDate(b.lastOkAt) });
  return b.lastOkAt ? t("equipment.backupFailed", { date: formatDate(b.lastOkAt) }) : t("equipment.backupNever");
}

/** Equipos (D8): mesa's inventory with monitoreo's live state; internet links per site. */
export default async function EquipmentPage() {
  const [items, monitoring] = await Promise.all([load("mesa", "/portal/equipment", equipmentListSchema), load("monitoreo", "/portal/monitoring", monitoringSchema)]);
  const rows = items.ok ? mergeEquipment(items.data, monitoring.ok ? monitoring.data : null) : [];
  return (
    <>
      <PageHeader title={t("equipment.title")} />
      <div className="space-y-4">
        {monitoring.ok && monitoring.data.simulated ? (
          <Banner tone="warning" testId="monitoring-simulated">
            {t("equipment.simulated")}
          </Banner>
        ) : null}
        {!monitoring.ok ? <Banner tone="warning">{t("equipment.monitoringDown")}</Banner> : null}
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
                  <th>{t("equipment.col.backup")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key} data-testid="equipment-row">
                    <td className="font-semibold">{r.hostname}</td>
                    <td>{r.typeLabel ?? t("equipment.monitored")}</td>
                    <td>{r.os ?? "—"}</td>
                    <td>{r.siteName ?? "—"}</td>
                    <td>
                      <Pill value={r.state} label={t(`equipment.state.${r.state}`)} />
                    </td>
                    <td className={r.backup && !r.backup.ok ? "text-red-700" : undefined}>{backupText(r.backup)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Panel title={t("equipment.internet")} testId="links">
          {!monitoring.ok ? (
            <Unavailable />
          ) : monitoring.data.links.length === 0 ? (
            <p className="text-sm text-muted">{t("equipment.noLinks")}</p>
          ) : (
            <ul className="divide-y divide-line text-sm">
              {monitoring.data.links.map((l) => (
                <li key={l.siteName} className="flex items-center justify-between py-2">
                  <span className="font-medium">{l.siteName}</span>
                  <span className="flex items-center gap-2">
                    <Pill value={l.state} label={t(`equipment.link.${l.state}`)} />
                    {l.since ? <span className="text-xs text-muted">{t("equipment.since", { date: formatDate(l.since) })}</span> : null}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </>
  );
}
