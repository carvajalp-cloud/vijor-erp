import { notFound } from "next/navigation";

import { ProposalForm } from "@/components/proposal-form";
import { PageHeader } from "@/components/ui";
import { ApiError, api } from "@/lib/api";
import { isUuid } from "@/lib/params";

export default async function NewProposalPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  let lead: { contactName: string; company: string | null };
  try {
    lead = await api("ventas", `/leads/${id}`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) notFound();
    throw err;
  }
  return (
    <div className="max-w-5xl">
      <PageHeader title="Nueva propuesta de proyecto" subtitle={`${lead.company ?? lead.contactName} · costos de la cotización del mayorista, precios al cliente`} />
      <ProposalForm leadId={id} />
    </div>
  );
}
