import { describe, expect, it } from "vitest";

import { NETOPS_REPORT_BASE, emptyInput, fullInput } from "../../domain/report.fixtures.js";
import { buildReport } from "../../domain/report.js";
import type { ReportInput } from "../../domain/types.js";

import { esc, table } from "./layout.js";
import { FRESHNESS_NOTE, LATE_NOTE, NOT_FISCAL, TECHNICAL_REPORT_INTRO, TECHNICAL_REPORT_PENDING, TEST_BANNER, renderReportHtml } from "./report.html.js";

const LINK = `${NETOPS_REPORT_BASE}/00000000-0000-4000-8000-000000000001/2026-11`;
const html = (over: Partial<ReportInput> = {}) => renderReportHtml(buildReport(fullInput(over)));
const bodyOf = (h: string) => h.replace(/<style>[\s\S]*?<\/style>/, "");
const amountsIn = (h: string) => [...bodyOf(h).matchAll(/-?\$[\d,]+\.\d{2}/g)].map((m) => m[0]);

describe("layout", () => {
  it("escapes every value", () => {
    expect(esc(`<a href="x">'&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
    expect(esc(null)).toBe("");
    expect(esc(3)).toBe("3");
    expect(table(["<h>"], [["<c>"]], [0])).toContain(`<th class="num">&lt;h&gt;</th>`);
  });
});

describe("renderReportHtml (§9)", () => {
  it("header, sections and verbatim texts", () => {
    const h = html();
    expect(h).toContain(`<html lang="es-PA">`);
    expect(h).toContain("@page { size: letter;");
    expect(h).toContain(`<span class="a">Vijor</span> <span class="b">Networks</span>`);
    expect(h).toContain("Reporte mensual de noviembre de 2026");
    expect(h).toContain("TEST Ferretería &lt;Uno&gt; &amp; Hijos · RUC 155700000-1-2020 DV 45");
    expect(h).toContain("Generado el 1 de diciembre de 2026");
    for (const s of [
      "Resumen",
      "Tickets atendidos",
      "Respuesta a tiempo",
      "50 %",
      "Visitas en sitio",
      "Avisos técnicos",
      "Equipos administrados",
      "Tickets y tiempos de respuesta",
      "Abiertos en el mes: 6",
      "Resueltos en el mes: 5",
      "Abiertos al cierre del mes: 1",
      "Respondidos a tiempo: 1 de 2 (50 %)",
      "Tiempo promedio de primera respuesta: 1 h hábiles",
      "Respuestas fuera de tiempo: 1",
      "Avisos técnicos atendidos: 2 (internet caído: 1)",
      "Últimos tickets del mes",
      "Esperando tu respuesta",
      "28/11/2026",
      "Visitas realizadas: 2 (soporte 1, preventivas 1)",
      "Visitas en sitio a tiempo: 1 de 1",
      "Visitas incluidas en tu plan: 2 al mes",
      "Visitas adicionales: 0",
      "Informe técnico",
      `${TECHNICAL_REPORT_INTRO} <a href="${LINK}">${LINK}</a>`,
      "Equipos administrados: 3",
      "Servidores",
      "Laptops",
      "Impresoras",
      "Inventario al 1 de diciembre de 2026",
      "Total (ITBMS incluido)",
      "Total facturado en el mes: $484.18",
      "Saldo vencido: $242.09",
      "Por vencer: $452.50",
      "Vencida",
      NOT_FISCAL,
      "Microsoft 365",
      "Usuarios con licencia al cierre del mes: 4",
      "Altas: 1 · Bajas: 0",
      "Accesos a tu información",
      "Accesos de nuestro equipo a tus datos: 2",
      "Sesiones remotas en tus equipos: 1",
      "Puedes ver el detalle en la bitácora de tu portal.",
    ]) {
      expect(h, s).toContain(s);
    }
    expect(h).not.toContain("Cambios que no se completaron");
    expect(h).not.toContain("Notas de crédito:");
    // Phase 8: no RMM-era technical section is left (alerts, backups, link downtime live in the NetOps report)
    for (const s of ["Alertas críticas", "Alertas e internet", "Respaldos al día", "Respaldos fallidos", "respaldo monitoreado", "tiempo total sin servicio", "se resolvieron solas", TECHNICAL_REPORT_PENDING]) {
      expect(h, s).not.toContain(s);
    }
  });

  it("Informe técnico: with the NetOps URL (escaped, linked only when http/https) and without it", () => {
    const without = html({ technicalReport: null });
    expect(without).toContain(TECHNICAL_REPORT_PENDING);
    expect(without).not.toContain(TECHNICAL_REPORT_INTRO);
    const odd = html({ technicalReport: { url: `https://netops.example.test/r?a=1&b="<x>"` } });
    expect(odd).toContain(`<a href="https://netops.example.test/r?a=1&amp;b=&quot;&lt;x&gt;&quot;">`);
    expect(odd).not.toContain(`"<x>"`);
    const notHttp = html({ technicalReport: { url: "javascript:alert(1)" } });
    expect(notHttp).not.toContain("<a href");
    expect(notHttp).toContain(`${TECHNICAL_REPORT_INTRO} javascript:alert(1)`);
  });

  it("escapes <script> in company and ticket subject", () => {
    const h = html({
      account: { accountId: "00000000-0000-4000-8000-000000000001", company: "<script>alert(1)</script>", ruc: null, dv: null, status: "activo" },
      tickets: fullInput().tickets.map((t) => ({ ...t, subject: "<script>x()</script>" })),
    });
    expect(h).not.toContain("<script>");
    expect(h).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(h).toContain("&lt;script&gt;x()&lt;/script&gt;");
    expect(h).not.toContain("· RUC  DV");
  });

  it("test banner only when testData; late and freshness notes only when set", () => {
    const dev = html();
    expect(dev).toContain(TEST_BANNER);
    expect(dev).not.toContain(LATE_NOTE);
    expect(dev).not.toContain(FRESHNESS_NOTE);
    const prod = html({ envName: "prod", late: true, freshness: "con_retraso" });
    expect(prod).not.toContain(TEST_BANNER);
    expect(prod).toContain(LATE_NOTE);
    expect(prod).toContain(FRESHNESS_NOTE);
  });

  it("no amount other than the model's", () => {
    const model = buildReport(fullInput());
    const allowed = new Set(["$484.18", "$242.09", "$452.50"]);
    const amounts = amountsIn(renderReportHtml(model));
    expect(amounts.length).toBeGreaterThan(0);
    for (const a of amounts) expect(allowed.has(a), a).toBe(true);
  });

  it("footer from model.issuer; no literal phone or RUC", () => {
    const h = html();
    expect(h).toContain("¿Dudas sobre este reporte? Escríbenos por WhatsApp al TEST 0000-0000.");
    expect(h).toContain("TEST EMISOR, S.A. · RUC TEST-RUC-1 DV 99");
    expect(h).not.toContain("6112-4242");
    expect(h).not.toContain("155586305");
    const other = html({ issuer: { whatsappDisplay: "TEST 1111-2222", name: "TEST OTRO", ruc: "R-2", dv: "1" } });
    expect(other).toContain("WhatsApp al TEST 1111-2222.");
    expect(other).toContain("TEST OTRO · RUC R-2 DV 1");
  });

  it("Microsoft 365 section only when linked; failed changes line only when > 0", () => {
    expect(renderReportHtml(buildReport(emptyInput()))).not.toContain("Microsoft 365");
    const h = html({
      m365Changes: [
        { changeId: "m1", action: "alta", status: "aplicado", userPrincipalName: "a@e.com", licensedUsers: 4, at: new Date("2026-11-02T15:00:00Z") },
        { changeId: "m2", action: "alta", status: "fallido", userPrincipalName: "b@e.com", licensedUsers: 4, at: new Date("2026-11-03T15:00:00Z") },
      ],
    });
    expect(h).toContain("Cambios que no se completaron: 1");
  });

  it("on-site line only when there are visits with a deadline", () => {
    const visits = fullInput().visits.map((v) => ({ ...v, onsiteDueAt: null, onsiteOk: null }));
    expect(html({ visits })).not.toContain("Visitas en sitio a tiempo");
  });

  it("credit notes line when there are credit notes", () => {
    const h = html({ creditNotes: [{ creditNoteId: "n1", invoiceId: "i1", number: "NC-2026-000001", issuedAt: new Date("2026-11-20T15:00:00Z"), total: "10.00" }] });
    expect(h).toContain("Notas de crédito: 1");
  });

  it("empty month: every empty text, saldo lines and the fiscal note", () => {
    const h = renderReportHtml(buildReport(emptyInput()));
    for (const s of [
      "No hubo tickets este mes.",
      "No hubo visitas en sitio este mes.",
      "Visitas incluidas en tu plan: 2 al mes",
      TECHNICAL_REPORT_PENDING,
      "Equipos administrados: 0",
      "No se emitieron facturas este mes.",
      "Saldo vencido: $0.00",
      "Por vencer: $0.00",
      NOT_FISCAL,
      "Sin tickets con tiempo de respuesta",
    ]) {
      expect(h, s).toContain(s);
    }
    expect(h).not.toContain("Inventario al");
    expect(h).not.toContain("Respondidos a tiempo:");
    expect(h).not.toContain("Tiempo promedio de primera respuesta");
  });

  it("empty month without a support contract omits the included-visits line; open tickets alone show the lines", () => {
    const h = renderReportHtml(
      buildReport(
        emptyInput({
          contracts: fullInput().contracts.filter((c) => c.kind === "internet"),
          tickets: [{ ...fullInput().tickets[3]!, openedAt: new Date("2026-10-28T14:00:00Z") }],
        }),
      ),
    );
    expect(h).not.toContain("Visitas incluidas en tu plan");
    expect(h).toContain("Abiertos al cierre del mes: 1");
    expect(h).toContain("Avisos técnicos atendidos: 0 (internet caído: 0)");
    expect(h).not.toContain("Últimos tickets del mes");
  });
});
