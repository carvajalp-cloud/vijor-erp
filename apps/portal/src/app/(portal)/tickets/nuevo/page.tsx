import { TicketForm } from "@/components/ticket-form";
import { PageHeader, Panel } from "@/components/ui";
import { load } from "@/lib/api";
import { meSchema } from "@/lib/schemas";
import { t } from "@/lib/t";

export const metadata = { title: "Abrir un ticket" };

export default async function NewTicketPage() {
  const me = await load("clientes", "/portal/me", meSchema);
  const sites = me.ok ? me.data.sites.map((s) => ({ id: s.siteId, name: s.name })) : [];
  return (
    <>
      <PageHeader title={t("tickets.new")} />
      <Panel className="max-w-2xl">
        <TicketForm sites={sites} />
      </Panel>
    </>
  );
}
