import { describe, expect, it } from "vitest";

import { type VisitFormView, visitFormHtml } from "./visit-form.html.js";

const base: VisitFormView = {
  number: "FA-20261215-ABC123",
  kindLabel: "Instalación nueva",
  company: "Cliente <Prueba>",
  siteName: "Oficina",
  address: "Calle 50",
  ticketNumber: "TK-2026-000123",
  technician: "Instalador Vijor",
  scheduledAt: new Date("2026-12-15T14:00:00Z"),
  checkinAt: new Date("2026-12-15T14:05:00Z"),
  checkoutAt: new Date("2026-12-15T15:10:00Z"),
  summary: "Router instalado y probado.",
  photos: ["data:image/jpeg;base64,AAAA"],
  omittedPhotos: 2,
  signature: { name: "Ana Pérez", idNumber: "8-123-456", image: "data:image/png;base64,BBBB" },
  customerAbsent: false,
};

describe("O4 service form", () => {
  it("has the work, the photos, the signature and escapes the customer's text", () => {
    const html = visitFormHtml(base);
    expect(html).toContain("Formulario de atención · Instalación nueva");
    expect(html).toContain("Cliente &lt;Prueba&gt;");
    expect(html).toContain("Router instalado y probado.");
    expect(html).toContain("data:image/jpeg;base64,AAAA");
    expect(html).toContain("2 fotos más");
    expect(html).toContain("Ana Pérez · Cédula 8-123-456");
    expect(html).toContain("TK-2026-000123");
  });

  it("says when the customer was absent and never invents a signature", () => {
    const html = visitFormHtml({ ...base, signature: null, customerAbsent: true, photos: [], omittedPhotos: 0 });
    expect(html).toContain("El cliente no estaba presente");
    expect(html).not.toContain("Firma de conformidad del cliente");
    expect(html).not.toContain("Evidencia fotográfica");
  });
});
