import { eq } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import * as schema from "../src/infrastructure/db/index.js";

import { type Booted, activateSeeded, as, boot, cleanup, contactPointsOf, createLead, enrollmentsOf, landline, mail, meta, mobile, stamp } from "./support.js";

let b: Booted;
const leadIds: string[] = [];
const accountIds: string[] = [];

beforeAll(async () => {
  b = await boot();
});

afterAll(async () => {
  if (b) {
    await cleanup(b.db, { leadIds, accountIds }, b.since);
    await b.app.close();
  }
});

async function lead(o: Parameters<typeof createLead>[1] = {}) {
  const l = await createLead(b, o);
  leadIds.push(l.leadId);
  return l;
}

const leadRow = async (leadId: string) => (await b.db.select().from(schema.leadRm).where(eq(schema.leadRm.leadId, leadId)))[0];

describe("mercadeo read models (§17.2)", () => {
  it("lead.creado keeps first and last touch, classifies channels and creates contact points", async () => {
    const campaign = `test-wp6-${stamp()}`;
    const phone = mobile();
    const email = mail("rm");
    const { leadId } = await lead({
      phone,
      email,
      attribution: {
        source: "Facebook",
        medium: "social",
        landingPath: "/soporte-ti",
        firstTouch: { source: "google", medium: "cpc", campaign: campaign.toUpperCase(), landingPath: "/" },
      },
    });
    const row = await leadRow(leadId);
    expect(row).toMatchObject({ firstChannel: "pagado", lastChannel: "redes_sociales", firstCampaign: campaign, initiatedByContact: true, stage: "nuevo" });
    const cps = await contactPointsOf(b.db, leadId);
    expect(cps.map((c) => `${c.channel}:${c.address}`).sort()).toEqual([`email:${email}`, `whatsapp:${phone}`].sort());
    for (const c of cps) expect(c.publicToken).toMatch(/^[0-9a-f]{48}$/);
  });

  it("classifies own-site referrers, own e-mail links and the Phase-1 landingPath-only shape", async () => {
    const own = await lead({ attribution: { referrer: "https://vijornetworks.com/soporte-ti" } });
    const mailLink = await lead({ attribution: { source: "correo", medium: "mensaje", campaign: "demo" } });
    const phase1 = await lead({ attribution: { landingPath: "/contacto" } });
    expect((await leadRow(own.leadId))?.firstChannel).toBe("directo");
    expect((await leadRow(mailLink.leadId))?.firstChannel).toBe("correo");
    expect((await leadRow(phase1.leadId))?.firstChannel).toBe("directo");
  });

  it("initiated_by_contact: web, WhatsApp by the system yes; ERP-entered (user) no", async () => {
    const web = await lead({ source: "web" });
    const wa = await lead({ source: "whatsapp", actorKind: "system", phone: mobile() });
    const erpMail = await lead({ source: "email", actorKind: "user", email: mail("erp") });
    const erpWa = await lead({ source: "whatsapp", actorKind: "user", phone: mobile() });
    const manual = await lead({ source: "manual", actorKind: "user" });
    expect((await leadRow(web.leadId))?.initiatedByContact).toBe(true);
    expect((await leadRow(wa.leadId))?.initiatedByContact).toBe(true);
    expect((await leadRow(erpMail.leadId))?.initiatedByContact).toBe(false);
    expect((await leadRow(erpWa.leadId))?.initiatedByContact).toBe(false);
    expect((await leadRow(manual.leadId))?.initiatedByContact).toBe(false);
    expect((await leadRow(wa.leadId))?.firstChannel).toBe("whatsapp");
    expect((await leadRow(erpMail.leadId))?.firstChannel).toBe("correo");
    expect((await leadRow(manual.leadId))?.firstChannel).toBe("manual");
  });

  it("a landline gets no WhatsApp contact point (M4)", async () => {
    const email = mail("landline");
    const { leadId } = await lead({ phone: landline(), email });
    const cps = await contactPointsOf(b.db, leadId);
    expect(cps.map((c) => c.channel)).toEqual(["email"]);
  });

  it("a pre-cutover lead.creado updates lead_rm but enrols nothing (D20)", async () => {
    const restore = await activateSeeded(b.db);
    try {
      const { leadId } = await lead({ at: new Date("2020-01-06T15:00:00Z"), phone: mobile() });
      expect(await leadRow(leadId)).toBeDefined();
      expect(await enrollmentsOf(b.db, leadId)).toHaveLength(0);
    } finally {
      await restore();
    }
  });

  it("cuenta.creada stores account-level fields only: no temporary password reaches any table", async () => {
    const { leadId } = await lead({ phone: mobile() });
    const accountId = uuidv7();
    accountIds.push(accountId);
    const secret = `NUNCA-${stamp()}-Clave!`;
    const wa = mobile();
    await b.db.transaction((tx) =>
      b.rm.onAccountCreated(
        tx,
        {
          accountId,
          company: `TEST WP6 Cuenta ${stamp()}`,
          ruc: "TEST-8-888-888",
          dv: "11",
          leadId,
          billingEmail: "Facturas@Vijor.Test",
          whatsapp: `+${wa}`,
          contacts: [{ contactId: uuidv7(), name: "TEST Contacto", portalAccess: true, email: "contacto-secreto@vijor.test", temporaryPassword: secret }],
          sites: [],
          keycloakUserIds: [],
        },
        meta(),
      ),
    );
    const [acc] = await b.db.select().from(schema.accountRm).where(eq(schema.accountRm.accountId, accountId));
    expect(acc).toMatchObject({ leadId, status: "activo", whatsapp: wa, billingEmail: "facturas@vijor.test" });
    expect((await leadRow(leadId))?.accountId).toBe(accountId);
    const cps = await b.db.select().from(schema.contactPoints).where(eq(schema.contactPoints.accountId, accountId));
    expect(cps.map((c) => c.channel).sort()).toEqual(["email", "whatsapp"]);
    const dump = JSON.stringify([acc, cps]);
    expect(dump).not.toContain(secret);
    expect(dump).not.toContain("contacto-secreto");
  });

  it("cuenta.actualizada honours last_event_at; contrato.activado / cancelado keep the contracts list", async () => {
    const accountId = uuidv7();
    accountIds.push(accountId);
    const company = `TEST WP6 Cuenta ${stamp()}`;
    const base = { accountId, company, ruc: "R", dv: "1", billingEmail: "a@vijor.test", whatsapp: "+50760000001", contacts: [], sites: [] };
    const t1 = new Date();
    await b.db.transaction((tx) =>
      b.rm.onAccountUpdated(tx, { ...base, status: "activo", contracts: [], reason: "republish" }, meta(t1)),
    );
    await b.db.transaction((tx) =>
      b.rm.onAccountUpdated(tx, { ...base, company: "TEST WP6 viejo", status: "suspendido", contracts: [], reason: "estado" }, meta(new Date(t1.getTime() - 60_000))),
    );
    let [acc] = await b.db.select().from(schema.accountRm).where(eq(schema.accountRm.accountId, accountId));
    expect(acc).toMatchObject({ company, status: "activo" });
    const contractId = uuidv7();
    const start = new Date().toISOString();
    await b.db.transaction((tx) =>
      b.rm.onContractActivated(
        tx,
        {
          accountId,
          contractId,
          salesContractId: uuidv7(),
          kind: "internet",
          planCode: "conecta",
          users: 0,
          visitsIncluded: 0,
          slaPolicy: { responseMin: 120, onsiteNextBusinessDay: true },
          startAt: start,
          endAt: start,
          autoRenew: true,
        },
        meta(),
      ),
    );
    [acc] = await b.db.select().from(schema.accountRm).where(eq(schema.accountRm.accountId, accountId));
    expect(acc?.contracts).toEqual([{ contractId, kind: "internet", planCode: "conecta", status: "activo" }]);
    await b.db.transaction((tx) =>
      b.rm.onContractCancelled(tx, { accountId, contractId, kind: "internet", cancelledAt: start, effectiveAt: start, withinGuarantee: false }, meta()),
    );
    [acc] = await b.db.select().from(schema.accountRm).where(eq(schema.accountRm.accountId, accountId));
    expect(acc?.contracts).toEqual([{ contractId, kind: "internet", planCode: "conecta", status: "cancelado" }]);
  });

  it("funnel to money (D32): contract, invoice, credit note, payments (retención excluded), refunds; report and CSV", async () => {
    const campaign = `test-wp6-${stamp()}`;
    const { leadId } = await lead({ attribution: { source: "google", medium: "cpc", campaign } });
    const second = await lead({ attribution: { source: "facebook", medium: "social" } });
    const accountId = uuidv7();
    accountIds.push(accountId);
    const now = new Date().toISOString();
    const usd = (amount: string) => ({ amount, currency: "USD" as const });
    await b.db.transaction(async (tx) => {
      await b.rm.onVisitRequested(tx, { visitRequestId: uuidv7(), leadId, address: "TEST", kind: "preventa", durationMin: 120 }, meta());
      await b.rm.onContractSigned(tx, contractSigned(leadId, "401.25"), meta());
      await b.rm.onContractSigned(tx, contractSigned(second.leadId, "100.00"), meta());
      await b.rm.onAccountCreated(
        tx,
        { accountId, company: "TEST WP6 Funnel", ruc: "R", dv: "1", leadId, billingEmail: "f@vijor.test", whatsapp: "+50760000002", contacts: [], sites: [], keycloakUserIds: [] },
        meta(),
      );
      const invoiceId = uuidv7();
      await b.rm.onInvoiceIssued(tx, invoice(invoiceId, accountId, "375.00", "0.00"), meta());
      await b.rm.onInvoiceIssued(tx, invoice(invoiceId, accountId, "375.00", "0.00"), meta()); // replay: same doc key
      await b.rm.onPaymentRecorded(tx, payment(invoiceId, accountId, "401.25", "automatico"), meta());
      await b.rm.onPaymentRecorded(tx, payment(invoiceId, accountId, "26.25", "retencion"), meta());
      await b.rm.onCreditNoteIssued(
        tx,
        {
          creditNoteId: uuidv7(),
          number: "NC-2026-000001",
          accountId,
          invoiceId,
          invoiceNumber: "FAC-2026-000001",
          reason: "ajuste",
          subtotal: usd("75.00"),
          itbms: usd("5.25"),
          total: usd("80.25"),
          cufe: "FE-SIM-TEST",
          pacSimulated: true,
          pdfKey: "k",
          link: { url: "https://vijornetworks.com/x" },
          issuedAt: now,
        },
        meta(),
      );
      await b.rm.onRefundProcessed(
        tx,
        { refundId: uuidv7(), creditNoteId: uuidv7(), creditNoteNumber: "NC-1", paymentId: uuidv7(), accountId, channel: "tarjeta", amount: usd("80.25"), status: "aprobado", at: now },
        meta(),
      );
      await b.rm.onRefundProcessed(
        tx,
        { refundId: uuidv7(), creditNoteId: uuidv7(), creditNoteNumber: "NC-2", paymentId: uuidv7(), accountId, channel: "tarjeta", amount: usd("10.00"), status: "rechazado", at: now },
        meta(),
      );
    });

    const res = await request(b.app.getHttpServer()).get(`/api/v1/leads/${leadId}/attribution`).set(as("ventas")).expect(200);
    expect(res.body).toMatchObject({
      leadId,
      firstChannel: "pagado",
      firstCampaign: campaign,
      first: { source: "google", medium: "cpc", channel: "pagado", channelLabel: "Publicidad pagada" },
      funnel: { visitRequested: true, quoteSent: false, contractSigned: true, signedMonthly: "401.25", invoicedNet: "300.00", collected: "321.00" },
    });
    await request(b.app.getHttpServer()).get(`/api/v1/leads/${uuidv7()}/attribution`).set(as("ventas")).expect(404);
    await request(b.app.getHttpServer()).get(`/api/v1/leads/${leadId}/attribution`).set(as("contador")).expect(403);

    const rep = await request(b.app.getHttpServer()).get(`/api/v1/attribution?model=primer&by=campana&from=2020-01-01&to=2099-12-31`).set(as("ventas")).expect(200);
    const row = (rep.body.rows as { key: string }[]).find((r) => r.key === campaign);
    expect(row).toMatchObject({ leads: 1, visits: 1, contracts: 1, signedMonthly: "401.25", invoicedNet: "300.00", collected: "321.00" });
    const byChannel = await request(b.app.getHttpServer()).get(`/api/v1/attribution?model=ultimo&by=canal&from=2020-01-01&to=2099-12-31`).set(as("ventas")).expect(200);
    expect((byChannel.body.rows as { key: string }[]).some((r) => r.key === "redes_sociales")).toBe(true);

    const csv = await request(b.app.getHttpServer()).get(`/api/v1/attribution.csv?model=primer&by=campana&from=2020-01-01&to=2099-12-31`).set(as("ventas")).buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on("data", (c: Buffer) => chunks.push(c));
      r.on("end", () => cb(null, Buffer.concat(chunks).toString("utf8")));
    }).expect(200);
    const text = csv.body as string;
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(csv.headers["content-disposition"]).toContain("vijor-atribucion-primer-campana-2020-01-01_2099-12-31.csv");
    expect(text.charCodeAt(0)).toBe(0xfeff);
    expect(text.slice(1).split("\r\n")[0]).toBe("Grupo,Leads,Visitas solicitadas,Cotizaciones,Contratos firmados,Mensualidad firmada,Facturado sin ITBMS,Cobrado");
    expect(text).toMatch(/\r\nTOTAL,\d+,/);
    expect(text.endsWith("\r\n")).toBe(true);
  });
});

function contractSigned(leadId: string, monthly: string) {
  const at = new Date().toISOString();
  return {
    contractId: uuidv7(),
    number: `CT-TEST-${stamp()}`,
    leadId,
    quoteId: uuidv7(),
    account: {
      company: "TEST",
      ruc: "R",
      dv: "1",
      legalRepresentative: "TEST",
      billingEmail: "x@vijor.test",
      whatsapp: "+50760000000",
      contacts: [{ name: "TEST", portalAccess: false }],
      sites: [{ name: "S", address: "A", onsiteCoverage: true }],
    },
    planCode: "negocio",
    planName: "Negocio",
    users: 5,
    visitsIncluded: 1,
    monthlyTotal: { amount: monthly, currency: "USD" as const },
    termMonths: 12 as const,
    startAt: at,
    pdfKey: "k",
    ndaKey: "n",
    signature: { method: "otp_whatsapp" as const, signerName: "TEST", at, pdfSha256: "a".repeat(64) },
  };
}

function invoice(invoiceId: string, accountId: string, subtotal: string, discount: string) {
  const usd = (amount: string) => ({ amount, currency: "USD" as const });
  const now = new Date().toISOString();
  return {
    invoiceId,
    number: "FAC-2026-000001",
    accountId,
    company: "TEST WP6 Funnel",
    kind: "alta" as const,
    lines: [{ ref: "x", description: "TEST", qty: 1, unitPrice: usd(subtotal), amount: usd(subtotal), kind: "plan" }],
    subtotal: usd(subtotal),
    discount: usd(discount),
    itbms: usd("26.25"),
    total: usd("401.25"),
    balance: usd("401.25"),
    issuedAt: now,
    dueAt: now,
    dueDate: now.slice(0, 10),
    cufe: "FE-SIM-TEST",
    pacSimulated: true,
    pdfKey: "k",
    link: { url: "https://vijornetworks.com/f" },
    firstInvoice: true,
    charge: { mode: "manual" },
  } as unknown as Parameters<Booted["rm"]["onInvoiceIssued"]>[1];
}

function payment(invoiceId: string, accountId: string, amount: string, kind: "automatico" | "retencion") {
  const usd = (a: string) => ({ amount: a, currency: "USD" as const });
  return {
    paymentId: uuidv7(),
    invoiceId,
    invoiceNumber: "FAC-2026-000001",
    accountId,
    channel: "tarjeta",
    kind,
    amount: usd(amount),
    feeEstimated: usd("0.00"),
    itbmsWithheld: usd("0.00"),
    balanceAfter: usd("0.00"),
    partial: false,
    paidAt: new Date().toISOString(),
  } as unknown as Parameters<Booted["rm"]["onPaymentRecorded"]>[1];
}
