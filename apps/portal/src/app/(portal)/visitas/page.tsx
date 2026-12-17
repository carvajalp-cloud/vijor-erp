import { Empty, PageHeader, Unavailable } from "@/components/ui";
import { load } from "@/lib/api";
import { visitListSchema } from "@/lib/schemas";
import { t, tOr } from "@/lib/t";

export const metadata = { title: "Visitas" };

const day = new Intl.DateTimeFormat("es-PA", { timeZone: "America/Panama", day: "numeric", month: "short", year: "numeric" });

/** Plan B (Pablo 16-12): finished visits with their service form or installation acta, to download. */
export default async function VisitsPage() {
  const items = await load("mesa", "/portal/visits", visitListSchema);
  const rows = items.ok ? items.data : [];
  return (
    <>
      <PageHeader title={t("visits.title")} />
      <div className="space-y-4">
        <p className="text-sm text-muted">{t("visits.intro")}</p>
        {!items.ok ? (
          <Unavailable />
        ) : rows.length === 0 ? (
          <Empty text={t("visits.empty")} />
        ) : (
          <ul className="space-y-3" data-testid="visits-list">
            {rows.map((v) => (
              <li key={v.id} className="flex items-center justify-between gap-3 rounded-xl border border-line p-4" data-testid="visit-row">
                <div>
                  <p className="font-semibold">{tOr(`visits.kind.${v.kind}`, v.kind)}</p>
                  <p className="text-sm text-muted">
                    {day.format(new Date(v.at))} · {t(`visits.document.${v.document}`)} {v.number}
                  </p>
                </div>
                <a href={`/api/descargas/visitas/${v.id}`} className="inline-flex min-h-12 items-center rounded-lg bg-brand px-4 font-semibold text-white">
                  {t("visits.download")}
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
