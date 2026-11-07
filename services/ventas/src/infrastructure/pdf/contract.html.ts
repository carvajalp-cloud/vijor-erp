import type { QuoteLine } from "../../domain/quote.js";

import { dateLong, dateTime, esc, money, page } from "./layout.js";

export interface AccountDraftView {
  company: string;
  ruc: string;
  dv: string;
  legalRepresentative: string;
  billingEmail: string;
  whatsapp: string;
  sites: { name: string; address: string }[];
}

export interface ContractView {
  number: string;
  quoteNumber: string;
  createdAt: Date;
  termMonths: number;
  planName: string;
  users: number;
  visitsIncluded: number;
  lines: QuoteLine[];
  monthlyTotal: string;
  oneTime: string;
  promoCode: string | null;
  internetSites: string[];
  account: AccountDraftView;
}

export interface SignatureView {
  signerName: string;
  method: "otp_whatsapp" | "otp_email";
  signerContact: string;
  at: Date;
  ip: string | null;
  pdfSha256: string;
}

const CLAUSES = (c: ContractView) => [
  ["Objeto", `EL PROVEEDOR prestará a EL CLIENTE el servicio de soporte de tecnología administrado bajo el plan ${esc(c.planName)} para hasta ${c.users} usuarios${c.internetSites.length ? `, y el servicio de internet gestionado "Conecta" en ${c.internetSites.length} sede(s): ${esc(c.internetSites.join("; "))}` : ""}, conforme a la cotización ${esc(c.quoteNumber)} que forma parte de este contrato.`],
  ["Alcance del soporte", `Atención remota en horario hábil (lunes a viernes de 8:00 a. m. a 6:00 p. m. y sábados de 8:00 a. m. a 12:00 m., solo remoto) para computadoras, correo, red y respaldos de EL CLIENTE; ${c.visitsIncluded} visita(s) en sitio incluida(s) por mes en Ciudad de Panamá y alrededores; visitas adicionales se cotizan aparte. No incluye equipos, licencias ni cableado.`],
  ["Precio y forma de pago", `EL CLIENTE pagará una mensualidad de ${money(c.monthlyTotal)} (ITBMS incluido)${Number(c.oneTime) > 0 ? ` más un pago único de instalación de ${money(c.oneTime)} más ITBMS` : c.promoCode ? ", con instalación sin costo por la promoción de primeros clientes" : ""}. El cobro es automático y mensual por el medio de pago que EL CLIENTE registre (tarjeta, ACH o Yappy), con factura electrónica. Los usuarios por encima del plan se facturan a $15.00 mensuales cada uno según el conteo automático de equipos.`],
  ["Vigencia y renovación", `El contrato tiene una vigencia de ${c.termMonths} meses contados desde la fecha de firma. Se renueva automáticamente por períodos iguales salvo que una de las partes notifique su decisión de no renovar con al menos 30 días de anticipación. EL PROVEEDOR avisará a EL CLIENTE 60 días antes del vencimiento.`],
  ["Garantía del primer mes", "Si durante el primer mes de servicio EL CLIENTE no está satisfecho, podrá cancelar el contrato sin penalidad y la mensualidad de ese primer mes no se cobrará (o será acreditada si ya fue cobrada)."],
  ["Niveles de servicio", "Respuesta remota en un máximo de 2 horas hábiles y atención en sitio al siguiente día hábil cuando el problema no pueda resolverse de forma remota. Los incumplimientos registrados por el sistema generan un crédito automático en la siguiente factura, según la política vigente de EL PROVEEDOR."],
  ["Obligaciones de EL CLIENTE", "Permitir la instalación del agente de monitoreo en los equipos cubiertos, designar un contacto responsable, facilitar el acceso a sus instalaciones para las visitas programadas y mantener al día los pagos."],
  ["Suspensión", "Ante mora superior a 15 días, EL PROVEEDOR podrá suspender el servicio previo aviso por WhatsApp y correo, y reactivarlo al regularizarse el pago."],
  ["Confidencialidad", "Las partes se obligan a la confidencialidad conforme al Acuerdo de Confidencialidad anexo, que forma parte integral de este contrato."],
  ["Datos personales", "EL PROVEEDOR trata los datos personales de EL CLIENTE conforme a la Ley 81 de 2019 y a su política de privacidad publicada en vijornetworks.com."],
  ["Ley aplicable", "Este contrato se rige por las leyes de la República de Panamá. Las partes intentarán resolver de buena fe cualquier diferencia; de no lograrlo, se someten a los tribunales ordinarios de la Ciudad de Panamá."],
  ["Firma electrónica", "Las partes acuerdan que la firma electrónica mediante código de verificación enviado al WhatsApp o correo registrado de EL CLIENTE tiene plena validez, conforme a la Ley 51 de 2008 y sus modificaciones. El sistema conserva la evidencia de la firma (fecha y hora, canal, dirección IP y huella digital del documento)."],
];

export function contractHtml(c: ContractView, signature?: SignatureView): string {
  const a = c.account;
  const lines = c.lines.map((l) => `<tr><td>${esc(l.description)}</td><td class="num">${l.qty}</td><td class="num">${money(l.lineTotal)}</td><td>${l.recurring ? "mensual" : "único"}</td></tr>`).join("");
  const sites = a.sites.map((s) => `<li>${esc(s.name)}: ${esc(s.address)}</li>`).join("");
  const body = `
<h1>Contrato de servicios ${esc(c.number)}</h1>
<p class="muted">Fecha de emisión: ${esc(dateLong(c.createdAt))} · Cotización ${esc(c.quoteNumber)}</p>
<div class="box"><strong>EL PROVEEDOR:</strong> Vijor Networks, S.A., RUC 155586305-2-2014 DV 26, San Francisco, Ciudad de Panamá.<br>
<strong>EL CLIENTE:</strong> ${esc(a.company)}, RUC ${esc(a.ruc)} DV ${esc(a.dv)}, representada por ${esc(a.legalRepresentative)}; correo de facturación ${esc(a.billingEmail)}; WhatsApp ${esc(a.whatsapp)}.</div>
<h2>Sedes</h2><ul>${sites}</ul>
<h2>Servicios contratados</h2>
<table><thead><tr><th>Concepto</th><th class="num">Cant.</th><th class="num">Total</th><th>Cobro</th></tr></thead><tbody>${lines}</tbody></table>
<p><strong>Mensualidad: ${money(c.monthlyTotal)}</strong> (ITBMS incluido).</p>
<h2>Cláusulas</h2>
<ol>${CLAUSES(c).map(([h, t]) => `<li><strong>${esc(h)}.</strong> ${t}</li>`).join("")}</ol>
<div class="page-break"></div>
<h1>Anexo A — Acuerdo de Confidencialidad</h1>
<ol>
  <li><strong>Información confidencial.</strong> Toda información técnica, comercial, financiera o de personal a la que EL PROVEEDOR acceda con ocasión del servicio (configuraciones, contraseñas, documentos, correos, datos de clientes y empleados de EL CLIENTE) es confidencial, así como las condiciones comerciales de este contrato para ambas partes.</li>
  <li><strong>Uso permitido.</strong> La información confidencial se usará únicamente para prestar el servicio contratado y no se divulgará a terceros, salvo a los proveedores estrictamente necesarios (por ejemplo, plataformas de monitoreo, respaldo o mensajería) bajo obligaciones equivalentes.</li>
  <li><strong>Accesos.</strong> Cada acceso remoto de EL PROVEEDOR a los sistemas de EL CLIENTE queda registrado en una bitácora que EL CLIENTE puede consultar en su portal.</li>
  <li><strong>Vigencia.</strong> Esta obligación se mantiene durante el contrato y por tres (3) años después de su terminación.</li>
  <li><strong>Devolución.</strong> Al terminar el contrato, EL PROVEEDOR entregará o eliminará la información de EL CLIENTE que tenga en su poder, salvo la que deba conservar por ley.</li>
</ol>
${
  signature
    ? `<div class="page-break"></div>
<h1>Constancia de firma electrónica</h1>
<div class="box">
  <p><strong>Contrato:</strong> ${esc(c.number)}<br>
  <strong>Firmante por EL CLIENTE:</strong> ${esc(signature.signerName)} (${esc(a.company)})<br>
  <strong>Método:</strong> código de verificación por ${signature.method === "otp_whatsapp" ? "WhatsApp" : "correo"} al ${esc(signature.signerContact)}<br>
  <strong>Fecha y hora (Panamá):</strong> ${esc(dateTime(signature.at))}<br>
  <strong>Dirección IP:</strong> ${esc(signature.ip ?? "no disponible")}<br>
  <strong>Huella SHA-256 del documento firmado:</strong> <span class="small">${esc(signature.pdfSha256)}</span></p>
</div>
<p class="small">Firmado por EL PROVEEDOR: Vijor Networks, S.A. — aceptación registrada automáticamente al emitir el contrato.</p>`
    : `<div class="sig"><div>EL PROVEEDOR<br>Vijor Networks, S.A.</div><div>EL CLIENTE<br>${esc(a.legalRepresentative)}<br>${esc(a.company)}</div></div>`
}`;
  return page(`Contrato ${c.number}`, body, "Borrador pendiente de revisión legal");
}
