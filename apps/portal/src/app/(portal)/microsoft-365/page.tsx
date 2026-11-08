import { M365Panel } from "@/components/m365-panel";
import { Banner, PageHeader, Panel, Pill, Unavailable } from "@/components/ui";
import { load } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { m365ViewSchema } from "@/lib/schemas";
import { t, tOr } from "@/lib/t";

export const metadata = { title: "Microsoft 365" };

/**
 * Microsoft 365 (F4): counters, users, alta/baja (when staff enabled it and Graph is available) and the last 30 changes.
 * The temporary password lives only in the client component's state after the alta answer (D11).
 */
export default async function M365Page() {
  const view = await load("clientes", "/portal/m365", m365ViewSchema);
  if (!view.ok) {
    return (
      <>
        <PageHeader title={t("m365.title")} />
        <Unavailable />
      </>
    );
  }
  const v = view.data;
  if (!v.linked) {
    return (
      <>
        <PageHeader title={t("m365.title")} />
        <Banner testId="m365-not-linked">{t("m365.notLinked")}</Banner>
      </>
    );
  }
  const free = v.licences ? Math.max(0, v.licences.total - v.licences.consumed) : 0;
  return (
    <>
      <PageHeader
        title={t("m365.title")}
        subtitle={`${v.domain ?? ""}${v.sku ? ` · ${v.sku.name}` : ""}`}
      />
      <div className="space-y-4">
        {v.graphMode === "simulated" ? <Banner tone="warning" testId="m365-simulated">{t("m365.simulated")}</Banner> : null}
        <div className="flex flex-wrap gap-4 rounded-xl border border-line bg-white p-5 text-sm" data-testid="m365-counts">
          <p className="font-semibold">{t("m365.counts", { licensed: v.licensedUsers, free })}</p>
          <p className="text-muted">{t("m365.enabled", { enabled: v.enabledUsers })}</p>
        </div>
        {!v.available ? <Banner testId="m365-not-available">{t("m365.notAvailable")}</Banner> : null}
        <M365Panel
          available={v.available}
          domain={v.domain}
          users={v.users.map((u) => ({ id: u.id, upn: u.userPrincipalName, name: u.displayName, enabled: u.enabled, licensed: u.licensed, protected: u.protected }))}
        />
        <Panel title={t("m365.history")} testId="m365-history">
          {v.changes.length === 0 ? (
            <p className="text-sm text-muted">{t("m365.historyEmpty")}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="data">
                <thead>
                  <tr>
                    <th>{t("m365.hcol.date")}</th>
                    <th>{t("m365.hcol.change")}</th>
                    <th>{t("m365.hcol.user")}</th>
                    <th>{t("m365.hcol.status")}</th>
                    <th>{t("m365.hcol.by")}</th>
                  </tr>
                </thead>
                <tbody>
                  {v.changes.map((c) => (
                    <tr key={c.id} data-testid="m365-change" data-status={c.status}>
                      <td className="whitespace-nowrap">{formatDateTime(c.at)}</td>
                      <td>{t(`m365.action.${c.action}`)}</td>
                      <td>{c.userPrincipalName}</td>
                      <td>
                        <Pill value={c.status} label={t(`m365.changeStatus.${c.status}`)} />
                        {c.status === "fallido" && c.errorCode ? <p className="mt-1 text-xs text-muted">{tOr(`m365.errors.${c.errorCode}`, t("m365.errors.m365_error"))}</p> : null}
                      </td>
                      <td>{c.requestedByName ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </div>
    </>
  );
}
