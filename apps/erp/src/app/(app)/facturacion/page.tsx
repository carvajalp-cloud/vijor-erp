import { Field, Select, buttonClasses } from "@vijor/ui";
import Link from "next/link";

import { BillingBanners } from "@/components/billing-status";
import { CollectionsTable, CreditNoteTable, InvoiceTable } from "@/components/billing-tables";
import { PageHeader, ResultRows } from "@/components/ui";
import { apiResult, tryApi } from "@/lib/api";
import { INVOICE_STATUS, periodLabel, panamaPeriod } from "@/lib/format";
import { type SearchParams, isUuid, one, qs } from "@/lib/params";
import type { CreditNoteView, FacturacionStatus, InvoiceListItem } from "@/lib/types";

const LIMIT = 200;
const TABS = [
  { key: "facturas", label: "Facturas" },
  { key: "cobranza", label: "Cobranza" },
  { key: "notas", label: "Notas de crédito" },
] as const;
type Tab = (typeof TABS)[number]["key"];

interface AccountOption { id: string; company: string }

function readFilters(sp: SearchParams) {
  const tab = TABS.find((t) => t.key === one(sp["tab"]))?.key ?? "facturas";
  const status = one(sp["status"]);
  const period = one(sp["period"]);
  const accountId = one(sp["accountId"]);
  return {
    tab,
    status: Object.hasOwn(INVOICE_STATUS, status) ? status : "",
    period: /^\d{4}-\d{2}$/.test(period) ? period : "",
    accountId: isUuid(accountId) ? accountId : "",
  };
}

/** The last 12 Panamá periods, newest first, for the "Período" filter. */
function periods(): string[] {
  return Array.from({ length: 12 }, (_, i) => panamaPeriod(new Date(), 1 - i));
}

function Tabs({ active, f }: { active: Tab; f: ReturnType<typeof readFilters> }) {
  return (
    <nav className="flex gap-1 overflow-x-auto border-b border-line" aria-label="Secciones de facturación" data-testid="billing-tabs">
      {TABS.map((t) => (
        <Link
          key={t.key}
          href={`/facturacion${qs({ tab: t.key, accountId: f.accountId })}`}
          {...(t.key === active ? { "aria-current": "page" as const } : {})}
          className={`-mb-px whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium ${t.key === active ? "border-brand text-brand" : "border-transparent text-muted hover:text-ink"}`}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

export default async function BillingPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const f = readFilters(await searchParams);
  const status = await apiResult<FacturacionStatus>("facturacion", "/status");
  const filtered = f.status !== "" || f.period !== "" || f.accountId !== "";
  return (
    <div className="space-y-6">
      <PageHeader title="Facturación" subtitle="Facturas electrónicas, cobranza y notas de crédito. Los montos salen de los precios firmados en cada contrato." />
      <BillingBanners status={status} />
      {status.ok ? (
        <>
          <Tabs active={f.tab} f={f} />
          {f.tab === "facturas" ? <InvoicesTab f={f} filtered={filtered} /> : f.tab === "cobranza" ? <CollectionsTab f={f} /> : <CreditNotesTab f={f} />}
        </>
      ) : null}
    </div>
  );
}

async function InvoicesTab({ f, filtered }: { f: ReturnType<typeof readFilters>; filtered: boolean }) {
  const [result, accounts] = await Promise.all([
    apiResult<InvoiceListItem[]>("facturacion", `/invoices${qs({ status: f.status, period: f.period, accountId: f.accountId, limit: LIMIT })}`),
    tryApi<AccountOption[]>("clientes", "/accounts", []),
  ]);
  return (
    <section data-testid="tab-facturas">
      <form method="get" action="/facturacion" className="mb-4 grid gap-3 rounded-xl border border-line bg-white p-4 sm:grid-cols-2 lg:grid-cols-4" data-testid="billing-filters">
        <input type="hidden" name="tab" value="facturas" />
        <Field label="Estado" htmlFor="f-status">
          <Select id="f-status" name="status" defaultValue={f.status}>
            <option value="">Todos</option>
            {Object.entries(INVOICE_STATUS).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </Select>
        </Field>
        <Field label="Período" htmlFor="f-period">
          <Select id="f-period" name="period" defaultValue={f.period}>
            <option value="">Todos</option>
            {periods().map((p) => (
              <option key={p} value={p}>{periodLabel(p)}</option>
            ))}
          </Select>
        </Field>
        <Field label="Cuenta" htmlFor="f-account">
          <Select id="f-account" name="accountId" defaultValue={f.accountId}>
            <option value="">Todas</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>{a.company}</option>
            ))}
          </Select>
        </Field>
        <div className="flex items-end gap-2">
          <button type="submit" className={buttonClasses("primary", "sm")}>Filtrar</button>
          {filtered ? <Link href="/facturacion" className={buttonClasses("ghost", "sm")}>Limpiar</Link> : null}
        </div>
      </form>
      <ResultRows result={result} what="Facturación" empty={filtered ? "Ninguna factura coincide con estos filtros." : "Todavía no hay facturas."} limit={LIMIT} more={`Se muestran las primeras ${LIMIT} facturas: usa los filtros para acotar.`}>
        {(rows) => <InvoiceTable rows={rows} />}
      </ResultRows>
    </section>
  );
}

async function CollectionsTab({ f }: { f: ReturnType<typeof readFilters> }) {
  const result = await apiResult<InvoiceListItem[]>("facturacion", `/invoices${qs({ overdue: true, accountId: f.accountId, limit: LIMIT })}`);
  return (
    <section data-testid="tab-cobranza">
      <ResultRows result={result} what="Facturación" empty="No hay facturas vencidas." limit={LIMIT}>
        {(rows) => <CollectionsTable rows={rows} />}
      </ResultRows>
    </section>
  );
}

async function CreditNotesTab({ f }: { f: ReturnType<typeof readFilters> }) {
  const result = await apiResult<CreditNoteView[]>("facturacion", `/credit-notes${qs({ accountId: f.accountId })}`);
  return (
    <section data-testid="tab-notas">
      <ResultRows result={result} what="Facturación" empty="Todavía no hay notas de crédito.">
        {(rows) => <CreditNoteTable rows={rows} />}
      </ResultRows>
    </section>
  );
}
