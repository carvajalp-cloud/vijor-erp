import { buttonClasses, Card } from "@vijor/ui";

import { isReportToken, isUuid } from "@/lib/schemas";
import { t } from "@/lib/t";

export const dynamic = "force-dynamic";
export const metadata = { title: "Tu reporte mensual", robots: { index: false, follow: false } };

/**
 * The tokenized link of the monthly report (D22, §19 M5): an HTML page without session that calls no service and
 * records nothing — link previews and mail scanners fetch only this page. Its button opens `/r/<id>/pdf?token=`, the
 * only route that downloads (and is recorded by reportes as the `sistema` download).
 */
export default async function PublicReportPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ token?: string; invalido?: string }> }) {
  const { id } = await params;
  const { token, invalido } = await searchParams;
  const valid = !invalido && isUuid(id) && isReportToken(token);
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <Card className="w-full max-w-md text-center" data-testid="public-report">
        <p className="text-lg font-extrabold">
          <span className="text-brand">Vijor</span> <span className="text-brand-dark">Networks</span>
        </p>
        <h1 className="mt-4 text-2xl font-extrabold text-ink">{t("publicReport.title")}</h1>
        {valid ? (
          <>
            <p className="mt-3 text-sm text-muted">{t("publicReport.text")}</p>
            <a href={`/r/${id}/pdf?token=${encodeURIComponent(token)}`} className={buttonClasses("primary", "lg", "mt-6 w-full")} data-testid="public-report-download" rel="nofollow">
              {t("publicReport.download")}
            </a>
          </>
        ) : (
          <p className="mt-4 text-sm text-red-700" data-testid="public-report-invalid">
            {t("publicReport.invalid")}
          </p>
        )}
        <p className="mt-6 text-xs text-muted">{t("publicReport.portal")}</p>
      </Card>
    </main>
  );
}
