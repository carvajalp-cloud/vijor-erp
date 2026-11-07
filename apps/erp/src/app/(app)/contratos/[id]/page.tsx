import Link from "next/link";
import { notFound } from "next/navigation";

import { ActionForm } from "@/components/action-form";
import { PageHeader, Pill } from "@/components/ui";
import { resendContractAction } from "@/lib/actions";
import { ApiError, api } from "@/lib/api";
import { CONTRACT_STATUS, dateTime, money } from "@/lib/format";

interface Contract {
  id: string; number: string; status: string; token: string; planName: string; users: number; visitsIncluded: number; monthlyTotal: string; promoCode: string | null; termMonths: number; startAt: string | null; sentAt: string | null; signedAt: string | null;
  internet: { sites: string[] } | null;
  accountDraft: { company: string; ruc: string; dv: string; legalRepresentative: string; billingEmail: string; whatsapp: string; sites: { name: string; address: string }[]; contacts: { name: string; email?: string; phone?: string; portalAccess: boolean }[] };
  signatures: { id: string; method: string; signerName: string; signerContact: string; ip: string | null; at: string; pdfSha256: string }[];
  lead: { id: string; contactName: string };
  quote: { id: string; number: string };
}

export default async function ContractPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let c: Contract;
  try {
    c = await api<Contract>("ventas", `/contracts/${id}`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) notFound();
    throw err;
  }
  const site = process.env["PUBLIC_SITE_URL"] ?? "http://localhost:3100";
  const link = `${site}/firma/${c.id}?token=${c.token}`;
  const a = c.accountDraft;
  return (
    <div className="space-y-6">
      <PageHeader title={`Contrato ${c.number}`} subtitle={`${a.company} · RUC ${a.ruc} DV ${a.dv}`} actions={<Pill value={c.status} label={CONTRACT_STATUS[c.status]} />} />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <div className="rounded-xl border border-line bg-white p-5 text-sm">
            <h2 className="font-bold">Servicio</h2>
            <dl className="mt-3 grid gap-2 sm:grid-cols-2">
              <div><dt className="text-muted">Plan</dt><dd>{c.planName} · {c.users} usuarios · {c.visitsIncluded} visita(s)/mes</dd></div>
              <div><dt className="text-muted">Mensualidad</dt><dd>{money(c.monthlyTotal)} (ITBMS incluido)</dd></div>
              {c.internet ? <div><dt className="text-muted">Internet</dt><dd>{c.internet.sites.join(", ")}</dd></div> : null}
              {c.promoCode ? <div><dt className="text-muted">Promoción</dt><dd>{c.promoCode}</dd></div> : null}
              <div><dt className="text-muted">Vigencia</dt><dd>{c.termMonths} meses desde {dateTime(c.startAt) === "—" ? "la firma" : dateTime(c.startAt)}</dd></div>
              <div><dt className="text-muted">Cotización</dt><dd><Link href={`/cotizaciones/${c.quote.id}`} className="text-brand hover:underline">{c.quote.number}</Link></dd></div>
            </dl>
          </div>
          <div className="rounded-xl border border-line bg-white p-5 text-sm">
            <h2 className="font-bold">Cliente (datos legales)</h2>
            <dl className="mt-3 grid gap-2 sm:grid-cols-2">
              <div><dt className="text-muted">Representante legal</dt><dd>{a.legalRepresentative}</dd></div>
              <div><dt className="text-muted">Facturación</dt><dd>{a.billingEmail} · {a.whatsapp}</dd></div>
              <div className="sm:col-span-2"><dt className="text-muted">Sedes</dt><dd>{a.sites.map((s) => `${s.name}: ${s.address}`).join(" · ")}</dd></div>
              <div className="sm:col-span-2"><dt className="text-muted">Contactos</dt><dd>{a.contacts.map((x) => `${x.name}${x.email ? ` <${x.email}>` : ""}${x.portalAccess ? " (portal)" : ""}`).join(" · ")}</dd></div>
            </dl>
          </div>
          {c.signatures.length > 0 ? (
            <div className="rounded-xl border border-line bg-white p-5 text-sm">
              <h2 className="font-bold">Evidencia de firma</h2>
              {c.signatures.map((s) => (
                <dl key={s.id} className="mt-3 grid gap-2 sm:grid-cols-2">
                  <div><dt className="text-muted">Firmante</dt><dd>{s.signerName}</dd></div>
                  <div><dt className="text-muted">Método</dt><dd>{s.method} · {s.signerContact}</dd></div>
                  <div><dt className="text-muted">Fecha</dt><dd>{dateTime(s.at)}</dd></div>
                  <div><dt className="text-muted">IP</dt><dd>{s.ip ?? "—"}</dd></div>
                  <div className="sm:col-span-2"><dt className="text-muted">SHA-256 del documento</dt><dd className="break-all font-mono text-xs">{s.pdfSha256}</dd></div>
                </dl>
              ))}
            </div>
          ) : null}
        </div>
        <aside className="space-y-4">
          <div className="rounded-xl border border-line bg-white p-5 text-sm">
            <p><span className="text-muted">Enviado:</span> {dateTime(c.sentAt)}</p>
            <p><span className="text-muted">Firmado:</span> {dateTime(c.signedAt)}</p>
            <p className="mt-2"><Link href={`/leads/${c.lead.id}`} className="text-brand hover:underline">Ver lead</Link></p>
          </div>
          <div className="rounded-xl border border-line bg-white p-5 text-sm">
            <p className="font-semibold">Enlace de firma / PDF</p>
            <a href={link} target="_blank" rel="noopener" className="break-all text-brand hover:underline" data-testid="contract-link">{link}</a>
          </div>
          {c.status === "enviado" ? (
            <div className="rounded-xl border border-line bg-white p-5">
              <ActionForm action={resendContractAction} submitLabel="Reenviar enlace de firma" variant="secondary">
                <input type="hidden" name="id" value={c.id} />
              </ActionForm>
            </div>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
