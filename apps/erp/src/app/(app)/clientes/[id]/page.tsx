import { Input } from "@vijor/ui";
import { notFound } from "next/navigation";

import { auth } from "@/auth";
import { ActionForm } from "@/components/action-form";
import { PageHeader, Pill } from "@/components/ui";
import { cancelContractAction } from "@/lib/actions";
import { ApiError, api } from "@/lib/api";
import { CONTRACT_STATUS, dateTime, money } from "@/lib/format";

interface Account {
  id: string; company: string; ruc: string; dv: string; legalRepresentative: string | null; status: string; billingEmail: string; whatsapp: string; keycloakUserIds: string[]; createdAt: string;
  contacts: { id: string; name: string; role: string | null; phone: string | null; email: string | null; portalAccess: boolean; keycloakUserId: string | null }[];
  sites: { id: string; name: string; address: string; onsiteCoverage: boolean }[];
  contracts: { id: string; number: string; kind: string; planName: string; users: number; visitsIncluded: number; monthlyTotal: string; status: string; startAt: string; endAt: string; autoRenew: boolean; withinGuarantee: boolean | null; cancelledAt: string | null; sites: string[] }[];
}

export default async function AccountPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await auth();
  let a: Account;
  try {
    a = await api<Account>("clientes", `/accounts/${id}`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) notFound();
    throw err;
  }
  const isAdmin = session?.roles.includes("admin") ?? false;
  return (
    <div className="space-y-6">
      <PageHeader title={a.company} subtitle={`RUC ${a.ruc} DV ${a.dv} · ${a.legalRepresentative ?? ""}`} actions={<Pill value={a.status} label={CONTRACT_STATUS[a.status] ?? a.status} />} />
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-line bg-white p-5 text-sm">
          <h2 className="font-bold">Contactos</h2>
          <ul className="mt-2 space-y-1">{a.contacts.map((c) => (<li key={c.id}>{c.name}{c.role ? ` · ${c.role}` : ""}{c.phone ? ` · ${c.phone}` : ""}{c.email ? ` · ${c.email}` : ""}{c.portalAccess ? <span className="ml-2 pill bg-brand-soft text-brand-dark">portal</span> : null}</li>))}</ul>
          <h2 className="mt-4 font-bold">Sedes</h2>
          <ul className="mt-2 space-y-1">{a.sites.map((s) => (<li key={s.id}>{s.name}: {s.address}{s.onsiteCoverage ? "" : " (sin cobertura en sitio)"}</li>))}</ul>
          <p className="mt-4 text-muted">Facturación: {a.billingEmail} · WhatsApp {a.whatsapp} · cliente desde {dateTime(a.createdAt)}</p>
        </div>
        <div className="space-y-4">
          {a.contracts.map((c) => (
            <div key={c.id} className="rounded-xl border border-line bg-white p-5 text-sm">
              <div className="flex items-center justify-between"><h2 className="font-bold">{c.kind === "soporte" ? "Soporte" : "Internet"} · {c.planName}</h2><Pill value={c.status} label={CONTRACT_STATUS[c.status]} /></div>
              <dl className="mt-2 grid gap-1 sm:grid-cols-2">
                <div><dt className="text-muted">Contrato</dt><dd>{c.number}</dd></div>
                {c.users ? <div><dt className="text-muted">Usuarios</dt><dd>{c.users} · {c.visitsIncluded} visita(s)/mes</dd></div> : null}
                {c.sites.length ? <div><dt className="text-muted">Sedes</dt><dd>{c.sites.join(", ")}</dd></div> : null}
                <div><dt className="text-muted">Mensualidad</dt><dd>{money(c.monthlyTotal)}</dd></div>
                <div><dt className="text-muted">Vigencia</dt><dd>{dateTime(c.startAt)} → {dateTime(c.endAt)}{c.autoRenew ? " (renueva solo)" : ""}</dd></div>
                {c.cancelledAt ? <div className="sm:col-span-2"><dt className="text-muted">Cancelado</dt><dd>{dateTime(c.cancelledAt)}{c.withinGuarantee ? " · dentro de la garantía del primer mes" : ""}</dd></div> : null}
              </dl>
              {isAdmin && c.status !== "cancelado" ? (
                <ActionForm action={cancelContractAction} submitLabel="Registrar cancelación" variant="ghost" className="mt-3" confirm="¿Registrar la cancelación de este contrato?">
                  <input type="hidden" name="id" value={c.id} />
                  <input type="hidden" name="accountId" value={a.id} />
                  <Input name="reason" placeholder="Motivo (opcional)" />
                </ActionForm>
              ) : null}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
