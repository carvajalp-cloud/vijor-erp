import { describe, expect, it } from "vitest";

import { FICHA_SLUGS, SERVERS_SLUG, commonConditions, pdfAvailable, serverConditions, serverInventoryText, shownItem, shownServers } from "./fichas";
import { t } from "./t";

const ON = { asistente: true, reporte: true, garantia: true, cuotas: true, servidoresTiempos: true };
const OFF = { asistente: false, reporte: false, garantia: false, cuotas: false, servidoresTiempos: false };
const item = (slug: string) => t.fichas.items.find((i) => i.slug === slug)!;

describe("Phase 14 datasheets", () => {
  it("seven sheets: the six services and Servidores vigilados", () => {
    expect(FICHA_SLUGS).toHaveLength(7);
    expect(FICHA_SLUGS).toContain(SERVERS_SLUG);
  });

  it("a promise whose flag is off is left out", () => {
    const a = shownItem(item("asistente-microsoft-365"), OFF);
    expect(JSON.stringify(a)).not.toMatch(/24\/7|a cualquier hora/);
    expect(JSON.stringify(shownItem(item("asistente-microsoft-365"), ON))).toMatch(/24\/7/);
    expect(shownItem(item("internet-vigilado"), OFF).includes.map((i) => i.title)).not.toContain("Reporte mensual");
    const s = shownServers(t.fichas.servers, OFF);
    expect(JSON.stringify(s.plans)).not.toMatch(/24\/7/);
    expect(s.showTimes).toBe(false);
    expect(s.offer).not.toMatch(/48 horas/);
    expect(shownServers(t.fichas.servers, ON).showTimes).toBe(true);
  });

  it("PDFs only where every printed promise is on; the servers sheet waits for the owner", () => {
    expect(pdfAvailable("seguridad-administrada", OFF)).toBe(true);
    expect(pdfAvailable("asistente-microsoft-365", OFF)).toBe(false);
    expect(pdfAvailable("internet-vigilado", ON)).toBe(true);
    expect(pdfAvailable(SERVERS_SLUG, ON)).toBe(false);
  });

  it("conditions come from the catalogue price and the flags", () => {
    expect(commonConditions("125.00", ON)).toBe("Precios más ITBMS. Instalación US$125 una vez (o 3 cuotas de US$41.67). Contrato de 12 meses con garantía de 30 días: si no te convence, cancela sin multa en el primer mes.");
    expect(commonConditions("125.00", OFF)).toBe("Precios más ITBMS. Instalación US$125 una vez. Contrato de 12 meses.");
    expect(commonConditions(null, ON)).toBeNull();
    expect(serverConditions("150.00")).toBe("Precios más ITBMS. Instalación US$150 por servidor, una vez. Contrato de 12 meses. 15 % de descuento en la mensualidad desde 10 servidores.");
  });

  it("the server inventory text the quote form relays", () => {
    expect(serverInventoryText([{ os: "Windows Server 2022", internet: true }, { os: "Ubuntu", internet: false }])).toBe("Servidores (2):\n1. Windows Server 2022 · da a internet\n2. Ubuntu");
  });
});
