import { readFileSync } from "node:fs";

import { Inject, Injectable } from "@nestjs/common";
import type { ContratoCancelado, PayloadOf } from "@vijor/events";
import { LOGGER, type Logger, PdfService, StorageService } from "@vijor/service-kit";

import { type NotifTx, NotifyService } from "./notify.service.js";

/**
 * Plan B (Pablo 16-12): when a contract ends, the customer gets a "Constancia de terminación de servicio" (PDF) by
 * e-mail. One-time product contracts get none. One per contract (dedupe).
 */
const SERVICE: Record<string, string> = { soporte: "Soporte de TI", internet: "Enlace de internet", servicios: "Servicios administrados" };
const EXIT: Record<string, string> = {
  garantia: "Cancelación dentro de la garantía de satisfacción",
  no_renovacion: "Fin del plazo sin renovación",
  anticipada: "Terminación anticipada solicitada por el cliente",
  salida_sla: "Terminación por incumplimiento del nivel de servicio",
  incumplimiento_proveedor: "Terminación por falla del servicio de terceros",
};

const day = new Intl.DateTimeFormat("es-PA", { timeZone: "America/Panama", day: "numeric", month: "long", year: "numeric" });
const esc = (s: string | null | undefined) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

let logo: string | null | undefined;
function logoUrl(): string | null {
  if (logo !== undefined) return logo;
  try {
    logo = `data:image/png;base64,${readFileSync(new URL("../../assets/vijor-logo.png", import.meta.url)).toString("base64")}`;
  } catch {
    logo = null;
  }
  return logo;
}

export interface TerminationView {
  number: string;
  company: string;
  service: string;
  cancelledAt: Date;
  effectiveAt: Date;
  reason: string;
  issuedAt: Date;
}

export function terminationHtml(v: TerminationView): string {
  const brand = logoUrl();
  const row = (k: string, val: string) => `<tr><th>${esc(k)}</th><td>${esc(val)}</td></tr>`;
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><style>
body{font-family:Helvetica,Arial,sans-serif;color:#111;font-size:12pt;line-height:1.45}
header{display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid #0b3d91;padding-bottom:10px;margin-bottom:24px}
header img{height:48px}h1{font-size:18pt;margin:0 0 4px}.muted{color:#555;font-size:10pt}
table{width:100%;border-collapse:collapse;margin:18px 0}th,td{text-align:left;padding:8px;border-bottom:1px solid #ddd;vertical-align:top}th{width:38%;color:#333}
footer{margin-top:48px;font-size:9.5pt;color:#555;border-top:1px solid #ddd;padding-top:8px}
</style></head><body>
<header>${brand ? `<img src="${brand}" alt="Vijor Networks">` : "<strong>Vijor Networks</strong>"}<div class="muted">Constancia N.º ${esc(v.number)}</div></header>
<h1>Constancia de terminación de servicio</h1>
<p class="muted">Emitida el ${esc(day.format(v.issuedAt))}</p>
<p>Vijor Networks, S.A. hace constar que el contrato indicado abajo queda terminado en la fecha efectiva señalada.</p>
<table>
${row("Cliente", v.company)}
${row("Contrato", v.number)}
${row("Servicio", v.service)}
${row("Fecha de registro de la terminación", day.format(v.cancelledAt))}
${row("Fecha efectiva de terminación", day.format(v.effectiveAt))}
${row("Motivo", v.reason)}
</table>
<p>Los cargos o créditos que correspondan a esta terminación se reflejan en el estado de cuenta del portal del cliente.</p>
<footer>Vijor Networks, S.A. · vijornetworks.com · info@vijornetworks.com · +507 6569-0050</footer>
</body></html>`;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

@Injectable()
export class TerminationNotifier {
  constructor(
    @Inject(NotifyService) private readonly notify: NotifyService,
    @Inject(PdfService) private readonly pdf: PdfService,
    @Inject(StorageService) private readonly storage: StorageService,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  async onCancelled(tx: NotifTx, p: PayloadOf<typeof ContratoCancelado>): Promise<string | undefined> {
    if (p.kind === "productos") return undefined;
    const dedupeKey = `constancia_terminacion:${p.contractId}`;
    if (await this.notify.findByDedupe(tx, dedupeKey)) return undefined;
    const account = await this.notify.account(tx, p.accountId);
    const contacts = (Array.isArray(account?.contacts) ? account.contacts : []) as { name?: string | null; email?: string | null }[];
    const to = [account?.billingEmail, ...contacts.map((c) => c.email)].find((x): x is string => !!x && EMAIL.test(x.trim()));
    if (!to) {
      this.log.warn({ contractId: p.contractId }, "contract ended but the account has no e-mail; no termination notice");
      return undefined;
    }
    const number = p.number ?? p.contractId.slice(0, 8).toUpperCase();
    const service = SERVICE[p.kind] ?? "Servicio";
    const exit = p.exit ?? (p.withinGuarantee ? "garantia" : "anticipada");
    const pdf = await this.pdf.fromHtml(
      terminationHtml({
        number,
        company: account?.company ?? "Cliente",
        service,
        cancelledAt: new Date(p.cancelledAt),
        effectiveAt: new Date(p.effectiveAt),
        reason: EXIT[exit] ?? "Terminación del contrato",
        issuedAt: new Date(),
      }),
    );
    const filename = `constancia-terminacion-${number}.pdf`;
    const key = `constancias/${p.contractId}/${filename}`;
    await this.storage.put("reportes", key, pdf, "application/pdf");
    const name = contacts.find((c) => c.name)?.name ?? account?.company ?? "cliente";
    return this.notify.queue(tx, {
      channel: "email",
      to,
      templateCode: "constancia_terminacion",
      variables: { name, number, service, day: day.format(new Date(p.effectiveAt)) },
      extra: { attachment: { bucket: "reportes", key, filename, contentType: "application/pdf" } },
      correlation: { accountId: p.accountId, contractId: p.contractId },
      dedupeKey,
    });
  }
}
