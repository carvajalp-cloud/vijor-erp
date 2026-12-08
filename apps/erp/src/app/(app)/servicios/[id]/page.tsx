import Link from "next/link";
import { notFound } from "next/navigation";

import { auth } from "@/auth";
import { ServicesProposalActions } from "@/components/services-proposal-actions";
import { Summary } from "@/components/services-wizard";
import { PageHeader, Pill } from "@/components/ui";
import { ApiError, api } from "@/lib/api";
import { isUuid } from "@/lib/params";
import type { ServicesPreview } from "@/lib/service-actions";
import copy from "@/messages/es-PA.json";

interface Row {
  id: string;
  number: string;
  status: keyof typeof copy.servicios.estado;
  leadId: string;
  result: ServicesPreview;
  reviewNote: string | null;
  sentAt: string | null;
  sentChannel: string | null;
  lead: { id: string; contactName: string; company: string | null };
}

export default async function ServiceProposalPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  let p: Row;
  try {
    p = await api<Row>("ventas", `/service-proposals/${id}`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) notFound();
    throw err;
  }
  const session = await auth();
  const isAdmin = (session?.roles ?? []).includes("admin");
  return (
    <div className="max-w-3xl space-y-5">
      <PageHeader
        title={`${copy.servicios.titulo} ${p.number}`}
        subtitle={p.lead.company ?? p.lead.contactName}
        actions={<Pill value={p.status} label={copy.servicios.estado[p.status]} />}
      />
      <p className="text-sm"><Link href={`/leads/${p.lead.id}`} className="text-brand hover:underline">← {p.lead.company ?? p.lead.contactName}</Link></p>
      {p.reviewNote ? <p className="rounded-lg bg-amber-50 p-3 text-sm">{p.reviewNote}</p> : null}
      <Summary p={p.result} isAdmin={isAdmin} />
      <ServicesProposalActions id={p.id} status={p.status} isAdmin={isAdmin} />
    </div>
  );
}
