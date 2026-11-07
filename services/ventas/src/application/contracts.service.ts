import { randomBytes } from "node:crypto";

import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { ContratoEnviado, ContratoFirmado, FirmaOtpGenerado, PromocionConsumida } from "@vijor/events";
import { type AuthUser, type BaseEnv, DB, type Database, ENV, LOGGER, type Logger, OutboxWriter, PdfService, StorageService } from "@vijor/service-kit";
import { and, desc, eq } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { OTP_TTL_MS, generateOtp, hashOtp, sha256, verifyOtp } from "../domain/contract.js";
import { normalizePhone, randomToken } from "../domain/lead.js";
import type { QuoteLine } from "../domain/quote.js";
import * as schema from "../infrastructure/db/index.js";
import { type AccountDraftView, type ContractView, contractHtml } from "../infrastructure/pdf/contract.html.js";

import type { VentasTx } from "./catalog-rm.service.js";
import { nextNumber } from "./numbering.js";
import { PipelineService } from "./pipeline.service.js";

type Db = Database<typeof schema>;
type Env = BaseEnv & { PUBLIC_SITE_URL: string };

export interface AccountDraft extends AccountDraftView {
  contacts: { name: string; role?: string; phone?: string; email?: string; portalAccess: boolean }[];
  sites: { name: string; address: string; onsiteCoverage: boolean }[];
}

interface QuoteForContract {
  id: string;
  number: string;
  leadId: string;
  lines: QuoteLine[];
  monthlyTotal: string;
  promoApplied: string | null;
  request: unknown;
  lead: { contactName: string; phone: string | null; email: string | null; company: string | null };
}

/** Contracts: created automatically from an accepted quote, sent for the OTP signature, signed with evidence. */
@Injectable()
export class ContractsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(ENV) private readonly env: Env,
    @Inject(PdfService) private readonly pdf: PdfService,
    @Inject(StorageService) private readonly storage: StorageService,
    @Inject(PipelineService) private readonly pipeline: PipelineService,
  ) {}

  publicLink(id: string, token: string): string {
    return `${this.env.PUBLIC_SITE_URL}/firma/${id}?token=${token}`;
  }

  private view(c: typeof schema.contracts.$inferSelect, quoteNumber: string): ContractView {
    const account = c.accountDraft as AccountDraft;
    const internet = c.internet as { planCode: string; sites: string[] } | null;
    const lines = c.quoteLines as QuoteLine[];
    return {
      number: c.number,
      quoteNumber,
      createdAt: c.createdAt,
      termMonths: c.termMonths,
      planName: c.planName,
      users: c.users,
      visitsIncluded: c.visitsIncluded,
      lines,
      monthlyTotal: c.monthlyTotal,
      oneTime: lines.filter((l) => !l.recurring).reduce((a, l) => a + Number(l.lineTotal), 0).toFixed(2),
      promoCode: c.promoCode,
      internetSites: internet?.sites ?? [],
      account,
    };
  }

  /** Inside the acceptance transaction: numbering, snapshots, PDF, storage, `ventas.contrato.enviado`, lead → `contrato`. */
  async createFromQuote(tx: VentasTx, q: QuoteForContract, account: AccountDraft, now = new Date()) {
    const request = q.request as { supportPlanCode?: string; users?: number; internetSites?: string[] };
    const supportLine = q.lines.find((l) => l.code === request.supportPlanCode);
    const planRm = request.supportPlanCode ? await tx.query.planRm.findFirst({ where: eq(schema.planRm.code, request.supportPlanCode) }) : undefined;
    const internetSites = request.internetSites ?? [];
    const number = await nextNumber(tx, "CON", now);
    const id = uuidv7();
    const token = randomToken(randomBytes(24));
    const base = {
      id,
      quoteId: q.id,
      leadId: q.leadId,
      number,
      status: "borrador" as const,
      termMonths: 12,
      planCode: request.supportPlanCode ?? "conecta",
      planName: planRm?.name ?? supportLine?.description ?? "Conecta",
      users: request.users ?? planRm?.maxUsers ?? 0,
      visitsIncluded: planRm?.visitsIncluded ?? 0,
      monthlyTotal: q.monthlyTotal,
      promoCode: q.promoApplied,
      internet: internetSites.length > 0 ? { planCode: "conecta", sites: internetSites } : null,
      accountDraft: account,
      quoteLines: q.lines,
      token,
      createdBy: "web",
      updatedBy: "web",
    };
    const [row] = await tx.insert(schema.contracts).values(base).returning();
    const html = contractHtml(this.view(row!, q.number));
    const pdf = await this.pdf.fromHtml(html);
    const key = `contracts/${id}/${number}.pdf`;
    const ndaKey = `contracts/${id}/${number}-anexo-confidencialidad.pdf`;
    await this.storage.put("contratos", key, pdf, "application/pdf");
    await this.storage.put("contratos", ndaKey, pdf, "application/pdf"); // the NDA is an annex inside the same document; kept under its own key for the event contract
    const [sent] = await tx.update(schema.contracts).set({ status: "enviado", pdfKey: key, ndaKey, sentAt: now, updatedAt: now }).where(eq(schema.contracts.id, id)).returning();
    await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId: q.leadId, kind: "contrato_enviado", data: { contractId: id, number } });
    await this.pipeline.moveStage(tx, q.leadId, "contrato", { contractId: id });
    await this.outbox.enqueue(tx, ContratoEnviado, {
      contractId: id,
      number,
      leadId: q.leadId,
      quoteId: q.id,
      contact: { name: account.contacts[0]?.name ?? q.lead.contactName, ...(account.whatsapp ? { phone: normalizePhone(account.whatsapp) ?? account.whatsapp } : {}), email: account.billingEmail },
      company: account.company,
      pdfKey: key,
      link: { url: this.publicLink(id, token) },
    });
    this.log.info({ contractId: id, number }, "contract created and sent for signature");
    return sent!;
  }

  get(id: string) {
    return this.db.query.contracts.findFirst({ where: eq(schema.contracts.id, id), with: { lead: true, quote: { columns: { id: true, number: true } }, signatures: true } });
  }

  list(limit = 50) {
    return this.db.query.contracts.findMany({ orderBy: [desc(schema.contracts.createdAt)], limit, with: { lead: { columns: { id: true, contactName: true, company: true } } } });
  }

  /** Re-emits `ventas.contrato.enviado` so notificaciones resends the signing link. */
  async resend(id: string, actor: AuthUser | undefined) {
    const c = await this.db.query.contracts.findFirst({ where: eq(schema.contracts.id, id), with: { lead: true, quote: { columns: { number: true } } } });
    if (!c) throw new NotFoundException(`contract ${id} not found`);
    if (c.status !== "enviado") throw new ConflictException(`contract is ${c.status}`);
    const account = c.accountDraft as AccountDraft;
    await this.db.transaction(async (tx) => {
      await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId: c.leadId, kind: "contrato_reenviado", data: { contractId: id, by: actor?.sub ?? "system" } });
      await this.outbox.enqueue(tx, ContratoEnviado, {
        contractId: id,
        number: c.number,
        leadId: c.leadId,
        quoteId: c.quoteId,
        contact: { name: account.contacts[0]?.name ?? c.lead.contactName, ...(account.whatsapp ? { phone: normalizePhone(account.whatsapp) ?? account.whatsapp } : {}), email: account.billingEmail },
        company: account.company,
        pdfKey: c.pdfKey ?? "",
        link: { url: this.publicLink(id, c.token) },
      });
    });
    return { ok: true };
  }

  // ── public (token) ─────────────────────────────────────────────────────────

  async getPublic(id: string, token: string) {
    const c = await this.db.query.contracts.findFirst({ where: and(eq(schema.contracts.id, id), eq(schema.contracts.token, token)), with: { quote: { columns: { number: true } } } });
    if (!c || c.status === "borrador") throw new NotFoundException("contract not found");
    const account = c.accountDraft as AccountDraft;
    return {
      id: c.id,
      number: c.number,
      status: c.status,
      company: account.company,
      ruc: `${account.ruc} DV ${account.dv}`,
      legalRepresentative: account.legalRepresentative,
      planName: c.planName,
      users: c.users,
      monthlyTotal: c.monthlyTotal,
      termMonths: c.termMonths,
      internetSites: (c.internet as { sites: string[] } | null)?.sites ?? [],
      quoteNumber: c.quote.number,
      signedAt: c.signedAt?.toISOString() ?? null,
      channels: { whatsapp: !!normalizePhone(account.whatsapp), email: !!account.billingEmail },
      maskedWhatsapp: account.whatsapp ? `•••• ${account.whatsapp.slice(-4)}` : null,
      maskedEmail: account.billingEmail ? account.billingEmail.replace(/^(.).*(@.*)$/, "$1•••$2") : null,
    };
  }

  async publicPdf(id: string, token: string): Promise<{ buffer: Buffer; filename: string }> {
    const c = await this.db.query.contracts.findFirst({ where: and(eq(schema.contracts.id, id), eq(schema.contracts.token, token)), columns: { pdfKey: true, signedPdfKey: true, number: true } });
    const key = c?.signedPdfKey ?? c?.pdfKey;
    if (!key) throw new NotFoundException("contract pdf not found");
    return { buffer: await this.storage.get("contratos", key), filename: `${c!.number}${c!.signedPdfKey ? "-firmado" : ""}.pdf` };
  }

  /** Generates the one-time code and asks notificaciones to deliver it (`ventas.firma.otp_generado`). */
  async requestOtp(id: string, token: string, channel: "whatsapp" | "email", now = new Date()) {
    const c = await this.db.query.contracts.findFirst({ where: and(eq(schema.contracts.id, id), eq(schema.contracts.token, token)) });
    if (!c || c.status === "borrador") throw new NotFoundException("contract not found");
    if (c.status !== "enviado") throw new ConflictException(`contract is ${c.status}`);
    const account = c.accountDraft as AccountDraft;
    const to = channel === "whatsapp" ? normalizePhone(account.whatsapp) : account.billingEmail;
    if (!to) throw new BadRequestException({ message: "validation failed", errors: [{ path: "channel", message: "ese canal no está disponible para este contrato" }] });
    const recent = await this.db.query.otpCodes.findFirst({ where: eq(schema.otpCodes.contractId, id), orderBy: [desc(schema.otpCodes.createdAt)] });
    if (recent && now.getTime() - recent.createdAt.getTime() < 60_000) throw new ConflictException("wait a minute before requesting another code");
    const code = generateOtp();
    const expiresAt = new Date(now.getTime() + OTP_TTL_MS);
    await this.db.transaction(async (tx) => {
      await tx.insert(schema.otpCodes).values({ id: uuidv7(), contractId: id, channel, to, codeHash: hashOtp(code, id), expiresAt });
      await this.outbox.enqueue(tx, FirmaOtpGenerado, { contractId: id, leadId: c.leadId, channel, to, code, expiresAt: expiresAt.toISOString() });
    });
    return { channel, to: channel === "whatsapp" ? `•••• ${to.slice(-4)}` : to.replace(/^(.).*(@.*)$/, "$1•••$2"), expiresAt: expiresAt.toISOString() };
  }

  /** Verifies the code, appends the evidence page to the PDF, stores it, and publishes `ventas.contrato.firmado` (+ promotion consumed). */
  async sign(id: string, token: string, body: { code: string; signerName: string }, ctx: { ip?: string | undefined; userAgent?: string | undefined }, now = new Date()) {
    const c = await this.db.query.contracts.findFirst({ where: and(eq(schema.contracts.id, id), eq(schema.contracts.token, token)), with: { quote: { columns: { number: true, id: true } }, lead: true } });
    if (!c || c.status === "borrador") throw new NotFoundException("contract not found");
    if (c.status === "firmado") return { status: "firmado" as const, signedAt: c.signedAt?.toISOString() ?? null };
    if (c.status !== "enviado") throw new ConflictException(`contract is ${c.status}`);
    const otp = await this.db.query.otpCodes.findFirst({ where: eq(schema.otpCodes.contractId, id), orderBy: [desc(schema.otpCodes.createdAt)] });
    if (!otp) throw new BadRequestException({ message: "validation failed", errors: [{ path: "code", message: "pide un código primero" }] });
    const verdict = verifyOtp(otp, body.code, id, now);
    if (!verdict.ok) {
      await this.db.update(schema.otpCodes).set({ attempts: otp.attempts + 1 }).where(eq(schema.otpCodes.id, otp.id));
      const message = { expired: "el código venció; pide uno nuevo", consumed: "ese código ya se usó", too_many_attempts: "demasiados intentos; pide un código nuevo", mismatch: "código incorrecto" }[verdict.reason];
      throw new BadRequestException({ message: "validation failed", errors: [{ path: "code", message }] });
    }
    const account = c.accountDraft as AccountDraft;
    const method = otp.channel === "whatsapp" ? ("otp_whatsapp" as const) : ("otp_email" as const);
    // the evidence page is part of the signed document: hash first, then render with the hash
    const base = await this.storage.get("contratos", c.pdfKey!);
    const pdfSha256 = sha256(base);
    const signedHtml = contractHtml(this.view(c, c.quote.number), { signerName: body.signerName, method, signerContact: otp.to, at: now, ip: ctx.ip ?? null, pdfSha256 });
    const signedPdf = await this.pdf.fromHtml(signedHtml);
    const signedKey = `contracts/${id}/${c.number}-firmado.pdf`;
    await this.storage.put("contratos", signedKey, signedPdf, "application/pdf");
    const startAt = now;
    await this.db.transaction(async (tx) => {
      await tx.update(schema.otpCodes).set({ consumedAt: now }).where(eq(schema.otpCodes.id, otp.id));
      await tx.insert(schema.signatureEvents).values({ id: uuidv7(), contractId: id, method, signerName: body.signerName, signerContact: otp.to, ip: ctx.ip ?? null, userAgent: ctx.userAgent?.slice(0, 300) ?? null, at: now, pdfSha256, evidence: { signedPdfKey: signedKey, otpId: otp.id } });
      await tx.update(schema.contracts).set({ status: "firmado", signedAt: now, startAt, signedPdfKey: signedKey, updatedAt: now, updatedBy: "web" }).where(eq(schema.contracts.id, id));
      await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId: c.leadId, kind: "contrato_firmado", data: { contractId: id, number: c.number, signerName: body.signerName } });
      await this.outbox.enqueue(tx, ContratoFirmado, {
        contractId: id,
        number: c.number,
        leadId: c.leadId,
        quoteId: c.quoteId,
        account,
        planCode: c.planCode,
        planName: c.planName,
        users: Math.max(1, c.users),
        visitsIncluded: c.visitsIncluded,
        monthlyTotal: { amount: Number(c.monthlyTotal).toFixed(2), currency: "USD" },
        termMonths: 12,
        startAt: startAt.toISOString(),
        ...(c.promoCode ? { promoCode: c.promoCode } : {}),
        ...(c.internet ? { internet: c.internet as { planCode: string; sites: string[] } } : {}),
        pdfKey: signedKey,
        ndaKey: c.ndaKey ?? signedKey,
        signature: { method, signerName: body.signerName, at: now.toISOString(), ...(ctx.ip ? { ip: ctx.ip } : {}), pdfSha256 },
      });
      if (c.promoCode) await this.outbox.enqueue(tx, PromocionConsumida, { promoCode: c.promoCode, contractId: id });
    });
    this.log.info({ contractId: id, number: c.number, method }, "contract signed");
    return { status: "firmado" as const, signedAt: now.toISOString() };
  }
}
