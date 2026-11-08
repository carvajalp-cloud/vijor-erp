import { Button, Input, Select } from "@vijor/ui";
import Link from "next/link";

import { Empty, PageHeader, Panel, Unavailable } from "@/components/ui";
import { load } from "@/lib/api";
import { sentence } from "@/lib/bitacora";
import { formatDateTime } from "@/lib/format";
import { accessLogSchema } from "@/lib/schemas";
import { t } from "@/lib/t";

export const metadata = { title: "Bitácora" };

const WHO = ["todos", "vijor", "equipo"] as const;
type Who = (typeof WHO)[number];
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Bitácora de accesos (D14–D17, F5): reportes' access log of the account, newest first, filtered by who and dates.
 * "Cargar más" follows reportes' cursor (the filters are kept); `sistema` rows (download links) only under "Todos".
 */
export default async function AccessLogPage({ searchParams }: { searchParams: Promise<{ quien?: string; desde?: string; hasta?: string; cursor?: string }> }) {
  const sp = await searchParams;
  const quien: Who = (WHO as readonly string[]).includes(sp.quien ?? "") ? (sp.quien as Who) : "todos";
  const desde = sp.desde && DAY.test(sp.desde) ? sp.desde : undefined;
  const hasta = sp.hasta && DAY.test(sp.hasta) ? sp.hasta : undefined;
  const cursor = sp.cursor && sp.cursor.length <= 300 ? sp.cursor : undefined;
  const q = new URLSearchParams({ quien, limit: "50" });
  if (desde) q.set("desde", desde);
  if (hasta) q.set("hasta", hasta);
  const filters = new URLSearchParams(q);
  filters.delete("limit");
  if (cursor) q.set("cursor", cursor);
  const log = await load("reportes", `/portal/access-log?${q.toString()}`, accessLogSchema);
  const more = log.ok && log.data.nextCursor ? `/bitacora?${new URLSearchParams({ ...Object.fromEntries(filters), cursor: log.data.nextCursor }).toString()}` : null;
  return (
    <>
      <PageHeader title={t("bitacora.title")} subtitle={t("bitacora.intro")} />
      <form method="get" action="/bitacora" className="mb-4 flex flex-wrap items-end gap-3 rounded-xl border border-line bg-white p-4" data-testid="bitacora-filters">
        <label className="text-sm">
          <span className="mb-1 block font-medium">{t("bitacora.who.label")}</span>
          <Select name="quien" defaultValue={quien} className="w-48" data-testid="bitacora-quien">
            <option value="todos">{t("bitacora.who.all")}</option>
            <option value="vijor">{t("bitacora.who.vijor")}</option>
            <option value="equipo">{t("bitacora.who.team")}</option>
          </Select>
        </label>
        <label className="text-sm">
          <span className="mb-1 block font-medium">{t("bitacora.from")}</span>
          <Input type="date" name="desde" defaultValue={desde ?? ""} className="w-44" />
        </label>
        <label className="text-sm">
          <span className="mb-1 block font-medium">{t("bitacora.to")}</span>
          <Input type="date" name="hasta" defaultValue={hasta ?? ""} className="w-44" />
        </label>
        <Button type="submit" size="sm" data-testid="bitacora-filter">
          {t("bitacora.filter")}
        </Button>
      </form>
      {!log.ok ? (
        <Unavailable />
      ) : log.data.items.length === 0 ? (
        <Empty text={t("bitacora.empty")} testId="bitacora-empty" />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="data" data-testid="bitacora-table">
            <thead>
              <tr>
                <th>{t("bitacora.col.when")}</th>
                <th>{t("bitacora.col.what")}</th>
              </tr>
            </thead>
            <tbody>
              {log.data.items.map((item) => (
                <tr key={item.id} data-testid="bitacora-row" data-source={item.source} data-actor={item.actor.kind}>
                  <td className="whitespace-nowrap text-muted">{formatDateTime(item.at)}</td>
                  <td>{sentence(item)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="mt-3 flex gap-4 text-sm">
        {more ? (
          <Link href={more} className="font-semibold text-brand hover:underline" data-testid="bitacora-more">
            {t("bitacora.more")}
          </Link>
        ) : null}
        {cursor ? (
          <Link href={`/bitacora?${filters.toString()}`} className="font-semibold text-brand hover:underline">
            {t("bitacora.newest")}
          </Link>
        ) : null}
      </div>
      <Panel className="mt-6">
        <p className="text-xs text-muted" data-testid="bitacora-legal">
          {t("bitacora.legal")}
        </p>
      </Panel>
    </>
  );
}
