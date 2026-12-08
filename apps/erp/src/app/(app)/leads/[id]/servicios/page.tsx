import { notFound } from "next/navigation";

import { auth } from "@/auth";
import { ServicesWizard, type ServicesOptions } from "@/components/services-wizard";
import { PageHeader } from "@/components/ui";
import { ApiError, api, tryApi } from "@/lib/api";
import { isUuid } from "@/lib/params";
import copy from "@/messages/es-PA.json";

/** A4 (Phase 9): the 2027 services proposal of a lead, in 3 steps. */
export default async function ServicesProposalPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  let lead: { contactName: string; company: string | null };
  try {
    lead = await api("ventas", `/leads/${id}`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) notFound();
    throw err;
  }
  const [session, options] = await Promise.all([auth(), tryApi<ServicesOptions>("ventas", "/service-proposals/presets", { services: [], carriers: [], presets: [] })]);
  const isAdmin = (session?.roles ?? []).includes("admin");
  return (
    <div className="max-w-3xl">
      <PageHeader title={copy.servicios.titulo} subtitle={`${lead.company ?? lead.contactName} · ${copy.servicios.subtitulo}`} />
      <ServicesWizard leadId={id} options={options} isAdmin={isAdmin} />
    </div>
  );
}
