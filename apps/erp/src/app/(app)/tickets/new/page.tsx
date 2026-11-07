import { Field, Select, buttonClasses } from "@vijor/ui";
import Link from "next/link";

import { type NewTicketAccount, TicketNewForm } from "@/components/ticket-new-form";
import { PageHeader, ServiceProblem } from "@/components/ui";
import { apiResult } from "@/lib/api";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface AccountOption { id: string; company: string }
interface Account { id: string; company: string; whatsapp: string | null; sites: { id: string; name: string; address: string; onsiteCoverage: boolean }[] }

/** Two steps (F2.1): a GET form picks the account (its sites load with it), then the ticket form. */
export default async function NewTicketPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const raw = typeof sp["accountId"] === "string" ? sp["accountId"].trim() : "";
  const accountId = UUID.test(raw) ? raw : "";
  const [accounts, account] = await Promise.all([
    apiResult<AccountOption[]>("clientes", "/accounts?status=activo"),
    accountId ? apiResult<Account>("clientes", `/accounts/${accountId}`) : Promise.resolve(null),
  ]);
  const chosen: NewTicketAccount | null = account?.ok
    ? { id: account.data.id, company: account.data.company, whatsapp: account.data.whatsapp ?? null, sites: account.data.sites ?? [] }
    : null;
  const options: AccountOption[] = accounts.ok ? [...accounts.data].sort((a, b) => a.company.localeCompare(b.company, "es")) : [];
  if (chosen && !options.some((o) => o.id === chosen.id)) options.unshift({ id: chosen.id, company: chosen.company });

  return (
    <div className="max-w-3xl space-y-4">
      <PageHeader
        title="Nuevo ticket"
        subtitle="Una llamada, un correo o una solicitud en persona: entra a la misma cola que WhatsApp"
        actions={<Link href="/tickets" className={buttonClasses("ghost", "sm")}>← Volver a la cola</Link>}
      />
      <form method="get" action="/tickets/new" className="flex flex-wrap items-end gap-3 rounded-xl border border-line bg-white p-5" data-testid="ticket-account-picker">
        <div className="min-w-64 flex-1">
          <Field label="Cliente" htmlFor="pick-account">
            <Select id="pick-account" name="accountId" defaultValue={chosen?.id ?? ""}>
              <option value="">Sin cliente</option>
              {options.map((a) => (
                <option key={a.id} value={a.id}>{a.company}</option>
              ))}
            </Select>
          </Field>
        </div>
        <button type="submit" className={buttonClasses("secondary", "sm", "mb-1")}>Elegir</button>
        <p className="w-full text-xs text-muted">Al elegir un cliente se cargan sus sedes y su WhatsApp.</p>
      </form>
      {!accounts.ok ? <ServiceProblem what="Clientes" status={accounts.status} /> : null}
      {account && !account.ok ? (
        <p className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">No pudimos cargar ese cliente: si sigues, el ticket se crea sin cliente.</p>
      ) : null}
      <TicketNewForm key={chosen?.id ?? "none"} account={chosen} />
    </div>
  );
}
