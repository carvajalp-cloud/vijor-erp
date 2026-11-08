import { fmtDate, fmtMinutes, fmtMoney, fmtPercent, fmtShortDate, statusLabel } from "../../domain/format.js";
import type { ReportModel } from "../../domain/types.js";

import { esc, p, page, section, table, tile } from "./layout.js";

/**
 * Monthly report HTML for Gotenberg (CONTRACT §9). Texts verbatim from the contract; every value comes from the model
 * (through `format.ts`) and is escaped. The footer's WhatsApp number and issuer come from `model.issuer` (reportes
 * env), never from a literal here.
 */

export const TEST_BANNER = "Reporte de prueba: se generó en un ambiente de pruebas y puede contener datos simulados.";
export const LATE_NOTE = "Este reporte se generó después del día 1 por un retraso de nuestro sistema.";
export const FRESHNESS_NOTE = "Algunos datos de los últimos minutos del mes pueden no aparecer.";
export const NOT_FISCAL = "Este reporte no es un documento fiscal.";

const pct = (v: number | null, empty: string): string => (v === null ? empty : fmtPercent(v));

function summarySection(m: ReportModel): string {
  const tiles = [
    tile("Tickets atendidos", String(m.summary.ticketsResolved)),
    tile("Respuesta a tiempo", pct(m.summary.slaMetPercent, "Sin tickets con tiempo de respuesta")),
    tile("Visitas en sitio", String(m.summary.visitsDone)),
    tile("Alertas críticas", String(m.summary.criticalAlerts)),
    tile("Respaldos al día", pct(m.summary.backupOkPercent, "Sin respaldos monitoreados")),
    tile("Equipos administrados", String(m.summary.devicesManaged)),
    tile("Saldo vencido", fmtMoney(m.summary.overdueBalance.amount)),
  ];
  return section("Resumen", `<div class="tiles">${tiles.join("")}</div>`);
}

function ticketsSection(m: ReportModel): string {
  const t = m.tickets;
  if (t.opened === 0 && t.resolved === 0 && t.openAtEnd === 0) return section("Tickets y tiempos de respuesta", p("No hubo tickets este mes."));
  const lines = [
    p(`Abiertos en el mes: ${t.opened}`),
    p(`Resueltos en el mes: ${t.resolved}`),
    p(`Abiertos al cierre del mes: ${t.openAtEnd}`),
  ];
  if (t.slaMetPercent !== null) lines.push(p(`Respondidos a tiempo: ${t.slaMet} de ${t.slaEligible} (${fmtPercent(t.slaMetPercent)})`));
  if (t.avgFirstResponseMin !== null) lines.push(p(`Tiempo promedio de primera respuesta: ${fmtMinutes(t.avgFirstResponseMin)} hábiles`));
  lines.push(p(`Respuestas fuera de tiempo: ${t.breaches}`));
  if (t.list.length > 0) {
    lines.push(`<h3 class="muted">${esc("Últimos tickets del mes")}</h3>`);
    lines.push(table(["Número", "Asunto", "Estado", "Abierto"], t.list.map((r) => [r.number, r.subject, statusLabel("ticket", r.status), fmtShortDate(r.openedAt)])));
  }
  return section("Tickets y tiempos de respuesta", lines.join("\n"));
}

function visitsSection(m: ReportModel): string {
  const v = m.visits;
  const included = v.included > 0 ? p(`Visitas incluidas en tu plan: ${v.included} al mes`) : "";
  if (v.done === 0 && v.onsiteEligible === 0) return section("Visitas", p("No hubo visitas en sitio este mes.") + included);
  const lines = [p(`Visitas realizadas: ${v.done} (soporte ${v.soporte}, preventivas ${v.preventiva})`)];
  if (v.onsiteEligible > 0) lines.push(p(`Visitas en sitio a tiempo: ${v.onsiteOnTime} de ${v.onsiteEligible}`));
  lines.push(p(`Visitas incluidas en tu plan: ${v.included} al mes`));
  lines.push(p(`Visitas adicionales: ${v.extra}`));
  return section("Visitas", lines.join("\n"));
}

function alertsSection(m: ReportModel): string {
  const a = m.alerts;
  if (a.critical === 0 && a.linkOutages === 0) return section("Alertas e internet", p("No hubo alertas críticas ni caídas de internet este mes."));
  return section(
    "Alertas e internet",
    [
      p(`Alertas críticas de tus equipos: ${a.critical} (${a.autoResolved} se resolvieron solas)`),
      p(`Caídas de internet: ${a.linkOutages} (tiempo total sin servicio: ${fmtMinutes(a.downtimeMin)})`),
    ].join("\n"),
  );
}

function backupsSection(m: ReportModel): string {
  const k = m.backups;
  if (k.devices === 0) return section("Respaldos", p("No hay respaldos monitoreados para tu cuenta en este mes."));
  return section(
    "Respaldos",
    [
      p(`Equipos con respaldo monitoreado: ${k.devices}`),
      p(`Días con todos los respaldos al día: ${k.okDays} de ${k.daysWithData}`),
      p(`Respaldos fallidos: ${k.failures}`),
      table(
        ["Equipo", "Último respaldo correcto", "Fallas"],
        k.perDevice.map((d) => [d.hostname, d.lastOkAt ? fmtShortDate(d.lastOkAt) : "—", String(d.failures)]),
        [2],
      ),
    ].join("\n"),
  );
}

function devicesSection(m: ReportModel): string {
  const d = m.devices;
  const lines = [p(`Equipos administrados: ${d.managed}`)];
  if (d.byType.length > 0) {
    lines.push(table(["Tipo", "Cantidad"], d.byType.map((r) => [r.label, String(r.count)]), [1]));
    lines.push(p(`Inventario al ${fmtDate(m.generatedDate)}`, "muted"));
  }
  return section("Equipos", lines.join("\n"));
}

function invoicesSection(m: ReportModel): string {
  const f = m.invoices;
  const lines: string[] = [];
  if (f.issued.length === 0) {
    lines.push(p("No se emitieron facturas este mes."));
  } else {
    lines.push(
      table(
        ["Factura", "Fecha", "Total (ITBMS incluido)", "Estado"],
        f.issued.map((i) => [i.number, fmtShortDate(i.issuedDate), fmtMoney(i.total), statusLabel("factura", i.status)]),
        [2],
      ),
    );
    lines.push(p(`Total facturado en el mes: ${fmtMoney(f.issuedTotal)}`));
  }
  lines.push(p(`Saldo vencido: ${fmtMoney(f.overdueBalance)}`));
  lines.push(p(`Por vencer: ${fmtMoney(f.notYetDue)}`));
  if (f.creditNotes.length > 0) lines.push(p(`Notas de crédito: ${f.creditNotes.length}`));
  lines.push(p(NOT_FISCAL, "muted"));
  return section("Facturas", lines.join("\n"));
}

function m365Section(m: ReportModel): string {
  const x = m.m365;
  if (!x || x.licensedUsersAtEnd === null) return "";
  const lines = [p(`Usuarios con licencia al cierre del mes: ${x.licensedUsersAtEnd}`), p(`Altas: ${x.altas} · Bajas: ${x.bajas}`)];
  if (x.fallidos > 0) lines.push(p(`Cambios que no se completaron: ${x.fallidos}`));
  return section("Microsoft 365", lines.join("\n"));
}

function accessSection(m: ReportModel): string {
  return section(
    "Accesos a tu información",
    [
      p(`Accesos de nuestro equipo a tus datos: ${m.access.vijorAccesses}`),
      p(`Sesiones remotas en tus equipos: ${m.access.remoteSessions}`),
      p("Puedes ver el detalle en la bitácora de tu portal."),
    ].join("\n"),
  );
}

export function renderReportHtml(model: ReportModel): string {
  const title = `Reporte mensual de ${model.periodLabel}`;
  const company = model.account.ruc ? `${model.account.company} · RUC ${model.account.ruc} DV ${model.account.dv ?? ""}`.trimEnd() : model.account.company;
  const header = [`<h1>${esc(title)}</h1>`, p(company), p(`Generado el ${fmtDate(model.generatedDate)}`, "muted")].join("\n");

  const banners: string[] = [];
  if (model.testData) banners.push(TEST_BANNER);
  if (model.late) banners.push(LATE_NOTE);
  if (model.freshness === "con_retraso") banners.push(FRESHNESS_NOTE);

  const body = [
    summarySection(model),
    ticketsSection(model),
    visitsSection(model),
    alertsSection(model),
    backupsSection(model),
    devicesSection(model),
    invoicesSection(model),
    m365Section(model),
    accessSection(model),
  ]
    .filter(Boolean)
    .join("\n");

  const i = model.issuer;
  const footer = [p(`¿Dudas sobre este reporte? Escríbenos por WhatsApp al ${i.whatsappDisplay}.`), p(`${i.name} · RUC ${i.ruc} DV ${i.dv}`)].join("\n");

  return page({ title, banners, header, body, footer });
}
