import { Empty, PageHeader, Unavailable } from "@/components/ui";
import { load } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { reportListSchema } from "@/lib/schemas";
import { t } from "@/lib/t";

export const metadata = { title: "Reportes" };

/** Reportes (F6.8): the generated monthly reports; downloads through /api/descargas/reportes/<id> (§19 B3). */
export default async function ReportsPage() {
  const reports = await load("reportes", "/portal/reports", reportListSchema);
  return (
    <>
      <PageHeader title={t("reports.title")} subtitle={t("reports.intro")} />
      {!reports.ok ? (
        <Unavailable />
      ) : reports.data.length === 0 ? (
        <Empty text={t("reports.empty")} testId="reports-empty" />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="data" data-testid="reports-table">
            <thead>
              <tr>
                <th>{t("reports.col.month")}</th>
                <th>{t("reports.col.generated")}</th>
                <th>{t("reports.col.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {reports.data.map((r) => (
                <tr key={r.id} data-testid="report-row" data-report-id={r.id}>
                  <td className="font-semibold capitalize">{r.periodLabel}</td>
                  <td>
                    {formatDate(r.generatedAt)}
                    {r.late ? <span className="ml-2 text-xs text-muted">{t("reports.late")}</span> : null}
                  </td>
                  <td>
                    <a href={`/api/descargas/reportes/${r.id}`} className="text-sm font-semibold text-brand hover:underline" data-testid="report-download">
                      {t("reports.download")}
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
