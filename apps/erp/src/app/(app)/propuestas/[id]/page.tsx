import { buttonClasses } from "@vijor/ui";
import Link from "next/link";
import { notFound } from "next/navigation";

import { auth } from "@/auth";
import { ProposalActions } from "@/components/proposal-actions";
import { PageHeader, Panel, Pill } from "@/components/ui";
import { ApiError, api } from "@/lib/api";
import { LINE_KIND, PROPOSAL_STATUS, dateTime, money } from "@/lib/format";
import { isUuid } from "@/lib/params";

interface Proposal {
  id: string; number: string; title: string; status: string; taxRate: string; subtotal: string; tax: string; total: string; costTotal: string; marginPercent: string | null;
  validDays: number; validUntil: string | null; paymentTerms: string | null; deliveryTerms: string | null; notes: string | null; reviewNote: string | null; decisionNote: string | null;
  submittedAt: string | null; approvedAt: string | null; approvedByName: string | null; sentAt: string | null; decidedAt: string | null; createdAt: string;
  lines: { kind: string; description: string; sku: string | null; qty: string; unitCost: string; unitPrice: string; taxable: boolean; lineCost: string; lineTotal: string }[];
  lead: { id: string; contactName: string; company: string | null; ownerName: string | null; stage: string };
}

export default async function ProposalPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  let p: Proposal;
  try {
    p = await api<Proposal>("ventas", `/proposals/${id}`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) notFound();
    throw err;
  }
  const session = await auth();
  const isAdmin = (session?.roles ?? []).includes("admin");
  const low = p.marginPercent === null || Number(p.marginPercent) < 20;
  return (
    <div className="space-y-6">
      <PageHeader
        title={`${p.number} · ${p.title}`}
        subtitle={`${p.lead.company ?? p.lead.contactName}${p.lead.ownerName ? ` · ${p.lead.ownerName}` : ""}`}
        actions={<Pill value={p.status} label={PROPOSAL_STATUS[p.status]} />}
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <section className="space-y-6 lg:col-span-2">
          {p.reviewNote && p.status === "borrador" ? <p className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm">Pablo la devolvió: {p.reviewNote}</p> : null}
          <Panel title="Líneas">
            <table className="data mt-3">
              <thead><tr><th>Descripción</th><th className="text-right">Cant.</th><th className="text-right">Costo</th><th className="text-right">Precio</th><th className="text-right">Total</th></tr></thead>
              <tbody>
                {p.lines.map((l, i) => (
                  <tr key={i}>
                    <td>{l.description}<span className="block text-xs text-muted">{LINE_KIND[l.kind]}{l.sku ? ` · ${l.sku}` : ""}{l.taxable ? "" : " · exento"}</span></td>
                    <td className="text-right">{l.qty}</td>
                    <td className="text-right text-muted">{money(l.unitCost)}</td>
                    <td className="text-right">{money(l.unitPrice)}</td>
                    <td className="text-right">{money(l.lineTotal)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <dl className="ml-auto mt-3 grid max-w-sm grid-cols-2 gap-1 text-sm">
              <dt>Subtotal</dt><dd className="text-right">{money(p.subtotal)}</dd>
              <dt>ITBMS</dt><dd className="text-right">{money(p.tax)}</dd>
              <dt className="font-bold">Total</dt><dd className="text-right font-bold">{money(p.total)}</dd>
              <dt className="text-muted">Costo (interno)</dt><dd className="text-right text-muted">{money(p.costTotal)}</dd>
              <dt className="text-muted">Margen (interno)</dt><dd className={`text-right ${low ? "font-semibold text-red-600" : "text-muted"}`}>{p.marginPercent ?? "—"} %{low ? " · bajo el 20 %" : ""}</dd>
            </dl>
          </Panel>
          <Panel title="Condiciones">
            <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
              <div><dt className="text-muted">Forma de pago</dt><dd>{p.paymentTerms ?? "—"}</dd></div>
              <div><dt className="text-muted">Entrega</dt><dd>{p.deliveryTerms ?? "—"}</dd></div>
              <div><dt className="text-muted">Validez</dt><dd>{p.validUntil ? `hasta ${dateTime(p.validUntil)}` : `${p.validDays} días desde que se envíe`}</dd></div>
              {p.notes ? <div className="sm:col-span-2"><dt className="text-muted">Notas</dt><dd className="whitespace-pre-wrap">{p.notes}</dd></div> : null}
            </dl>
          </Panel>
        </section>
        <aside className="space-y-6">
          <Panel title="Acciones">
            <div className="mt-3 space-y-3">
              <a href={`/propuestas/${p.id}/pdf`} target="_blank" rel="noreferrer" className={buttonClasses("ghost", "sm")}>{p.sentAt ? "Descargar PDF enviado" : "Ver PDF (borrador)"}</a>
              {p.status === "borrador" ? <Link href={`/propuestas/${p.id}/editar`} className={buttonClasses("secondary", "sm")}>Editar</Link> : null}
              <ProposalActions id={p.id} status={p.status} isAdmin={isAdmin} />
            </div>
          </Panel>
          <Panel title="Historial">
            <ul className="mt-3 space-y-1 text-sm">
              <li>Creada: {dateTime(p.createdAt)}</li>
              {p.submittedAt ? <li>Enviada a aprobación: {dateTime(p.submittedAt)}</li> : null}
              {p.approvedAt ? <li>Aprobada: {dateTime(p.approvedAt)}{p.approvedByName ? ` por ${p.approvedByName}` : ""}</li> : null}
              {p.sentAt ? <li>Enviada al cliente: {dateTime(p.sentAt)}</li> : null}
              {p.decidedAt ? <li>Respuesta: {dateTime(p.decidedAt)}{p.decisionNote ? ` · ${p.decisionNote}` : ""}</li> : null}
            </ul>
          </Panel>
          <Link href={`/leads/${p.lead.id}`} className={buttonClasses("ghost", "sm")}>← Volver al lead</Link>
        </aside>
      </div>
    </div>
  );
}
