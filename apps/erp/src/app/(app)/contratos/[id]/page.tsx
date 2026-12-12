import { Field, Textarea } from "@vijor/ui";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { auth } from "@/auth";
import { ActionForm } from "@/components/action-form";
import { ContractCancelForm } from "@/components/contract-cancel-form";
import { PageHeader, Pill } from "@/components/ui";
import { allowEmailOtpAction, resendContractAction } from "@/lib/actions";
import { ApiError, api, apiResult } from "@/lib/api";
import { CONTRACT_STATUS, SIGNER_ID_TYPE, contractKindLabel, dateTime, money } from "@/lib/format";

interface Declaration { key: string; text: string }
interface EmailFallback { allowedBy?: string | undefined; allowedAt?: string | undefined; reason?: string | undefined; byConfig?: boolean | undefined }
interface Signature {
  id: string; method: string; signerName: string; signerContact: string; ip: string | null; userAgent?: string | null | undefined; at: string; pdfSha256: string;
  evidence?: { emailFallback?: EmailFallback | undefined; attempts?: number | undefined } | null | undefined;
  // A1 (§3.14): null / false / [] on signatures made before the amendment
  signerIdType?: string | null | undefined; signerIdNumber?: string | null | undefined; signerRole?: string | null | undefined;
  authorityDeclared?: boolean | undefined; remoteAccessAuthorized?: boolean | undefined; verifiedPhone?: string | null | undefined;
  otpCode?: string | null | undefined; signedPdfSha256?: string | null | undefined; declarations?: Declaration[] | undefined;
}
interface Contract {
  id: string; number: string; status: string; token: string; planName: string; users: number; visitsIncluded: number; monthlyTotal: string; promoCode: string | null; termMonths: number; startAt: string | null; sentAt: string | null; signedAt: string | null;
  internet: { sites: string[] } | null;
  accountDraft: { company: string; ruc: string; dv: string; legalRepresentative: string; billingEmail: string; whatsapp: string; sites: { name: string; address: string }[]; contacts: { name: string; email?: string; phone?: string; portalAccess: boolean }[] };
  signatures: Signature[];
  lead: { id: string; contactName: string };
  quote: { id: string; number: string };
  // A1 (§3.12)
  templateVersion?: string | null | undefined; pdfSha256?: string | null | undefined;
  allowEmailOtp?: boolean | undefined; emailOtpAllowedBy?: string | null | undefined; emailOtpAllowedAt?: string | null | undefined; emailOtpReason?: string | null | undefined;
}

const DASH = "—";

/** A clientes contract (GET /contracts): the service rows a signed ventas contract became (Phase 4 cancellation form). */
interface ServiceContract {
  id: string; accountId: string; salesContractId: string; number: string; kind: string; planName: string; status: string; endAt: string; effectiveEndAt: string | null;
}

function Item({ label, children, wide = false }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? "sm:col-span-2" : undefined}>
      <dt className="text-muted">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Hash({ value }: { value: string | null | undefined }) {
  return value ? <span className="break-all font-mono text-xs">{value}</span> : <>{DASH}</>;
}

/** "Teléfono verificado", or the audited e-mail fallback (A1 D19). "—" for signatures made before A1. */
function phoneLine(s: Signature, c: Contract, a1: boolean): string {
  if (!a1) return DASH;
  if (s.verifiedPhone) return s.verifiedPhone;
  const fb = s.evidence?.emailFallback;
  const by = fb?.allowedBy ?? c.emailOtpAllowedBy ?? null;
  const at = fb?.allowedAt ?? c.emailOtpAllowedAt ?? null;
  const reason = fb?.reason ?? c.emailOtpReason ?? null;
  if (by) return `Sin teléfono verificado: código por correo habilitado por ${by} el ${dateTime(at)}${reason ? ` — ${reason}` : ""}`;
  return "Sin teléfono verificado: código por correo habilitado por la configuración del sistema";
}

function Evidence({ s, c }: { s: Signature; c: Contract }) {
  // a signature made with the A1 flow carries the signer's document; older ones show "—" (never back-filled)
  const a1 = Boolean(s.signerIdType);
  const decl = s.declarations ?? [];
  return (
    <dl className="mt-3 grid gap-2 sm:grid-cols-2" data-testid="signature-evidence">
      <Item label="Firmante">{s.signerName}</Item>
      <Item label="Método">{s.method} · {s.signerContact}</Item>
      <Item label="Documento">{a1 && s.signerIdNumber ? `${SIGNER_ID_TYPE[s.signerIdType ?? ""] ?? s.signerIdType} ${s.signerIdNumber}` : DASH}</Item>
      <Item label="Cargo">{s.signerRole ?? DASH}</Item>
      <Item label="Declaraciones" wide>
        {decl.length > 0 ? (
          <ol className="list-decimal space-y-1 pl-5">
            {decl.map((d) => (
              <li key={d.key}>{d.text}</li>
            ))}
          </ol>
        ) : (
          DASH
        )}
      </Item>
      <Item label="Autorizó el acceso remoto">{a1 ? (s.remoteAccessAuthorized ? "Sí" : "No") : DASH}</Item>
      <Item label="Teléfono verificado">{phoneLine(s, c, a1)}</Item>
      <Item label="Código validado">{s.otpCode ?? DASH}{a1 && s.evidence?.attempts !== undefined ? ` · intentos fallidos: ${s.evidence.attempts}` : ""}</Item>
      <Item label="Fecha">{dateTime(s.at)}</Item>
      <Item label="IP">{s.ip ?? DASH}</Item>
      <Item label="Navegador" wide>{a1 ? (s.userAgent ?? DASH) : DASH}</Item>
      <Item label="Versión de la plantilla">{c.templateVersion ?? DASH}</Item>
      <Item label="SHA-256 del documento presentado para firma" wide><Hash value={a1 ? s.pdfSha256 : (c.pdfSha256 ?? null)} /></Item>
      <Item label="SHA-256 del documento firmado" wide><Hash value={s.signedPdfSha256} /></Item>
    </dl>
  );
}

export default async function ContractPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let c: Contract;
  try {
    c = await api<Contract>("ventas", `/contracts/${id}`);
  } catch (err) {
    if (err instanceof ApiError && (err.status === 404 || err.status === 400)) notFound();
    throw err;
  }
  const session = await auth();
  const isAdmin = (session?.roles ?? []).includes("admin");
  // Phase 4 (§10.1): the cancellation acts on the clientes contracts (soporte / Conecta) this signed contract became
  const services = isAdmin && !["borrador", "enviado", "anulado"].includes(c.status) ? await apiResult<ServiceContract[]>("clientes", "/contracts") : null;
  const mine = services?.ok ? services.data.filter((s) => s.salesContractId === c.id) : [];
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
              {c.planName ? <div><dt className="text-muted">Plan anterior</dt><dd>{c.planName} · {c.users} usuarios · {c.visitsIncluded} visita(s)/mes</dd></div> : null}
              <div><dt className="text-muted">Mensualidad</dt><dd>{money(c.monthlyTotal)} (ITBMS incluido)</dd></div>
              {c.internet ? <div><dt className="text-muted">Conecta (sedes)</dt><dd>{c.internet.sites.join(", ")}</dd></div> : null}
              {c.promoCode ? <div><dt className="text-muted">Promoción</dt><dd>{c.promoCode}</dd></div> : null}
              <div><dt className="text-muted">Vigencia</dt><dd>{c.termMonths} meses desde {dateTime(c.startAt) === "—" ? "la firma" : dateTime(c.startAt)}</dd></div>
              <div><dt className="text-muted">Cotización</dt><dd><Link href={`/cotizaciones/${c.quote.id}`} className="text-brand hover:underline">{c.quote.number}</Link></dd></div>
              <div><dt className="text-muted">Versión de la plantilla</dt><dd>{c.templateVersion ?? DASH}</dd></div>
              <div className="sm:col-span-2"><dt className="text-muted">SHA-256 del documento presentado para firma</dt><dd><Hash value={c.pdfSha256} /></dd></div>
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
                <Evidence key={s.id} s={s} c={c} />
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
          {c.allowEmailOtp ? (
            <div className="rounded-xl border border-line bg-white p-5 text-sm" data-testid="email-otp-allowed">
              <p className="font-semibold">Código por correo habilitado</p>
              <p className="text-muted">
                por {c.emailOtpAllowedBy ?? DASH} el {dateTime(c.emailOtpAllowedAt)}
                {c.emailOtpReason ? ` — ${c.emailOtpReason}` : ""}
              </p>
            </div>
          ) : c.status === "enviado" && isAdmin ? (
            <div className="rounded-xl border border-line bg-white p-5 text-sm" data-testid="allow-email-otp">
              <details>
                <summary className="cursor-pointer font-medium text-brand">Permitir código por correo</summary>
                <p className="mt-2 text-xs text-muted">
                  El código para firmar se envía por WhatsApp. Habilítalo por correo solo si el firmante no puede recibirlo: queda registrado quién lo permitió y por qué.
                </p>
                <ActionForm action={allowEmailOtpAction} submitLabel="Permitir código por correo" variant="secondary" className="mt-3 space-y-3">
                  <input type="hidden" name="id" value={c.id} />
                  <Field label="Motivo" htmlFor="email-otp-reason">
                    <Textarea id="email-otp-reason" name="reason" required minLength={5} maxLength={300} className="min-h-20" />
                  </Field>
                </ActionForm>
              </details>
            </div>
          ) : null}
          {services ? (
            <div className="rounded-xl border border-line bg-white p-5 text-sm" data-testid="contract-cancellation">
              <p className="font-semibold">Cancelación</p>
              {!services.ok ? (
                <p className="mt-1 text-muted">Clientes no responde: no se puede registrar la cancelación ahora.</p>
              ) : mine.length === 0 ? (
                <p className="mt-1 text-muted">Este contrato todavía no tiene servicios activos en Clientes.</p>
              ) : (
                mine.map((s) => (
                  <div key={s.id} className="mt-3">
                    <p>
                      {contractKindLabel(s.kind)} · {s.planName} · {s.number}{" "}
                      <Pill value={s.status} label={CONTRACT_STATUS[s.status] ?? s.status} />
                    </p>
                    {s.status === "cancelado" ? (
                      <p className="text-xs text-muted">Termina {dateTime(s.effectiveEndAt)}</p>
                    ) : (
                      <details className="mt-1">
                        <summary className="cursor-pointer font-medium text-brand">Registrar cancelación</summary>
                        <ContractCancelForm contractId={s.id} accountId={s.accountId} isAdmin={isAdmin} />
                      </details>
                    )}
                  </div>
                ))
              )}
            </div>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
