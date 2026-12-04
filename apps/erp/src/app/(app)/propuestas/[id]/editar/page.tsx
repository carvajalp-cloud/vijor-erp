import { notFound, redirect } from "next/navigation";

import { ProposalForm } from "@/components/proposal-form";
import { PageHeader } from "@/components/ui";
import { ApiError, api } from "@/lib/api";
import { isUuid } from "@/lib/params";

interface Proposal { id: string; number: string; title: string; status: string; validDays: number; paymentTerms: string | null; deliveryTerms: string | null; notes: string | null; lines: { kind: string; description: string; sku: string | null; qty: string; unitCost: string; unitPrice: string; taxable: boolean }[] }

export default async function EditProposalPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  let p: Proposal;
  try {
    p = await api<Proposal>("ventas", `/proposals/${id}`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) notFound();
    throw err;
  }
  if (p.status !== "borrador") redirect(`/propuestas/${id}`);
  return (
    <div className="max-w-5xl">
      <PageHeader title={`Editar ${p.number}`} subtitle="Solo un borrador se edita; al guardarlo vuelve a necesitar la aprobación de Pablo" />
      <ProposalForm
        proposalId={id}
        initial={{
          title: p.title,
          validDays: p.validDays,
          paymentTerms: p.paymentTerms ?? undefined,
          deliveryTerms: p.deliveryTerms ?? undefined,
          notes: p.notes ?? undefined,
          lines: p.lines.map((l) => ({ kind: l.kind, description: l.description, sku: l.sku ?? "", qty: l.qty, unitCost: l.unitCost, unitPrice: l.unitPrice, taxable: l.taxable })),
        }}
      />
    </div>
  );
}
