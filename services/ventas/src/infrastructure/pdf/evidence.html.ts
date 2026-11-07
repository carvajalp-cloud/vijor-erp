import { type Declaration, SIGNER_ID_LABEL, type SignerIdType } from "../../domain/contract.js";

import { LEGAL_FOOTER } from "./contract.html.js";
import { dateTime, esc, page } from "./layout.js";

/** Everything the evidence page prints (contract A1 §3.9). [LEGAL] */
export interface SignatureEvidenceView {
  number: string;
  templateVersion: string | null;
  createdAt: Date;
  company: string;
  ruc: string;
  dv: string;
  /** SHA-256 of the document presented for signature (the stored unsigned bytes). */
  pdfSha256: string;
  signerName: string;
  signerIdType: SignerIdType;
  signerIdNumber: string;
  signerRole: string;
  declarations: Declaration[];
  channel: "whatsapp" | "email";
  /** E.164 number the WhatsApp code was sent to and validated with (null for an e-mail code). */
  verifiedPhone: string | null;
  /** Where the code went (the e-mail address for the e-mail variant). */
  signerContact: string;
  /** Present for an e-mail code: allowed for this contract by an admin, or by the system configuration. */
  emailFallback: { allowedBy: string; allowedAt: Date; reason: string } | { byConfig: true } | null;
  otpCode: string;
  otpSentAt: Date;
  otpExpiresAt: Date;
  attempts: number;
  at: Date;
  ip: string | null;
  userAgent: string | null;
  envName: string;
}

function method(e: SignatureEvidenceView): string {
  if (e.channel === "whatsapp") {
    return `firma electrónica simple con código de verificación de un solo uso enviado por WhatsApp al ${esc(e.verifiedPhone ?? e.signerContact)} (teléfono verificado con el código).`;
  }
  const base = `firma electrónica simple con código de verificación de un solo uso enviado por correo a ${esc(e.signerContact)}; sin teléfono verificado`;
  if (e.emailFallback && "allowedBy" in e.emailFallback) {
    return `${base} (canal habilitado por ${esc(e.emailFallback.allowedBy)} el ${esc(dateTime(e.emailFallback.allowedAt))}: «${esc(e.emailFallback.reason)}»).`;
  }
  return `${base} (canal habilitado por la configuración del sistema).`;
}

/** The standalone "Constancia de firma electrónica" page, merged after the presented document (D21). */
export function signatureEvidenceHtml(e: SignatureEvidenceView): string {
  const decl = e.declarations.map((d, i) => `${i + 1}. ${esc(d.text)}`).join("<br>");
  const body = `
<h1>Constancia de firma electrónica</h1>
<p class="muted">Contrato ${esc(e.number)} · plantilla ${esc(e.templateVersion ?? "anterior a 2026-11-A1")}</p>
<div class="box"><p>
<strong>Documento presentado para firma:</strong> las páginas anteriores de este archivo · huella SHA-256 <span class="small">${esc(e.pdfSha256)}</span><br>
<strong>Firmante por EL CLIENTE:</strong> ${esc(e.signerName)}, ${esc(SIGNER_ID_LABEL[e.signerIdType])} ${esc(e.signerIdNumber)}, ${esc(e.signerRole)} de ${esc(e.company)} (RUC ${esc(e.ruc)} DV ${esc(e.dv)})<br>
<strong>Declaraciones aceptadas:</strong><br>${decl}<br>
<strong>Método:</strong> ${method(e)}<br>
<strong>Código validado:</strong> ${esc(e.otpCode)} · solicitado ${esc(dateTime(e.otpSentAt))} · vencía ${esc(dateTime(e.otpExpiresAt))} · validado ${esc(dateTime(e.at))} · intentos fallidos: ${e.attempts}<br>
<strong>Fecha y hora de la firma (hora de Panamá):</strong> ${esc(dateTime(e.at))}<br>
<strong>Dirección IP:</strong> ${esc(e.ip ?? "no disponible")} · <strong>Navegador:</strong> ${esc(e.userAgent ?? "no disponible")}
</p></div>
<p class="small">La huella SHA-256 del archivo firmado completo, que incluye esta página, queda registrada en el sistema de EL PROVEEDOR y se envía a EL CLIENTE con su copia.</p>
<p class="small">Firmado por EL PROVEEDOR: Vijor Networks, S.A., al emitir el contrato el ${esc(dateTime(e.createdAt))}.</p>
${e.envName !== "prod" ? `<p class="small"><strong>Entorno de pruebas (${esc(e.envName)}): esta firma no tiene efectos legales.</strong></p>` : ""}`;
  return page(`Constancia de firma ${e.number}`, body, LEGAL_FOOTER);
}
