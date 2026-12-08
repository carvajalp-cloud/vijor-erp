import { randomBytes } from "node:crypto";

import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { ContratoEnviado, ContratoFirmado, FirmaOtpGenerado, ITEMS_PLAN_CODE, ITEMS_PLAN_NAME, type PriceTerms, PromocionConsumida, SECURITY_CONTACT_ROLE, SERVICES_PLAN_CODE, SERVICES_PLAN_NAME } from "@vijor/events";
import { type AuthUser, type BaseEnv, DB, type Database, ENV, LOGGER, type Logger, OutboxWriter, PdfService, StorageService } from "@vijor/service-kit";
import { and, desc, eq, isNull } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { OTP_TTL_MS, templateFor, generateOtp, hashOtp, normalizeSignerId, sha256, signingDeclarations, verifyOtp } from "../domain/contract.js";
import { normalizePhone, randomToken } from "../domain/lead.js";
import { type QuoteLine, quoteSplit } from "../domain/quote.js";
import * as schema from "../infrastructure/db/index.js";
import { type AccountDraftView, type ContractView, contractHtml } from "../infrastructure/pdf/contract.html.js";
import { type SignatureEvidenceView, signatureEvidenceHtml } from "../infrastructure/pdf/evidence.html.js";

import type { VentasTx } from "./catalog-rm.service.js";
import type { AllowEmailOtpBody, SignBody } from "./inputs.js";
import { nextNumber } from "./numbering.js";
import { PipelineService } from "./pipeline.service.js";
import { ServiceContractHooks } from "./service-contract-hooks.js";

type Db = Database<typeof schema>;
type Env = BaseEnv & { PUBLIC_SITE_URL: string; SIGN_OTP_CHANNELS: Set<string> };
type ContractRow = typeof schema.contracts.$inferSelect;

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
  /** A3: the quote's first payment (one-time + first month, with ITBMS): the contract prints the one-time part apart */
  total: string;
  promoApplied: string | null;
  request: unknown;
  priceTerms: PriceTerms | null;
  lead: { contactName: string; phone: string | null; email: string | null; company: string | null };
}

const CHANNEL_REFUSED = "Para firmar te enviamos el código por WhatsApp. Si no lo recibes, escríbenos y te ayudamos.";
const invalid = (path: string, message: string) => new BadRequestException({ message: "validation failed", errors: [{ path, message }] });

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
    @Inject(ServiceContractHooks) private readonly serviceHooks: ServiceContractHooks,
  ) {}

  publicLink(id: string, token: string): string {
    return `${this.env.PUBLIC_SITE_URL}/firma/${id}?token=${token}`;
  }

  private view(c: ContractRow, quoteNumber: string, quoteTotal: string): ContractView {
    const account = c.accountDraft as AccountDraft;
    const internet = c.internet as { planCode: string; sites: string[] } | null;
    const lines = c.quoteLines as QuoteLine[];
    const split = quoteSplit({ lines, discount: "0.00", total: quoteTotal, monthlyTotal: c.monthlyTotal });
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
      oneTimeTotal: split.oneTime.total,
      promoCode: c.promoCode,
      internetSites: internet?.sites ?? [],
      account,
      priceTerms: c.priceTerms ?? null,
      templateVersion: c.templateVersion,
      // A3: an items-only contract has planCode "productos" (neither support nor Conecta); A4: "servicios"
      hasSupport: c.planCode !== "conecta" && c.planCode !== ITEMS_PLAN_CODE && c.planCode !== SERVICES_PLAN_CODE,
      securityEmail: account.contacts.find((x) => x.role === SECURITY_CONTACT_ROLE)?.email ?? null,
    };
  }

  /** Inside the acceptance transaction: numbering, snapshots, PDF + its SHA-256, storage, `ventas.contrato.enviado`, lead → `contrato`. */
  async createFromQuote(tx: VentasTx, q: QuoteForContract, account: AccountDraft, now = new Date()) {
    const request = q.request as { supportPlanCode?: string; users?: number; internetSites?: string[]; items?: unknown[] };
    const terms = q.priceTerms;
    // A1 (D2): plan name and visits come from the quote's snapshot; the read model is only read for a quote without one (never accepted after A1)
    const planRm = !terms && request.supportPlanCode ? await tx.query.planRm.findFirst({ where: eq(schema.planRm.code, request.supportPlanCode) }) : undefined;
    const supportLine = q.lines.find((l) => l.code === request.supportPlanCode);
    const internetSites = request.internetSites ?? [];
    const itemsOnly = !request.supportPlanCode && internetSites.length === 0 && (terms?.items?.length ?? 0) > 0;
    // A4 (Phase 9): a 2027 services contract (template 2027-01-A4, planCode "servicios")
    const svc = terms?.services;
    const templateVersion = templateFor(terms);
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
      // A3 (ADR-0017): a contract with only product lines has planCode "productos"; clientes creates no support row for it
      planCode: svc ? SERVICES_PLAN_CODE : (request.supportPlanCode ?? (itemsOnly ? ITEMS_PLAN_CODE : "conecta")),
      planName: svc ? SERVICES_PLAN_NAME : terms ? (terms.supportPlan?.name ?? terms.internetPlan?.name ?? (itemsOnly ? ITEMS_PLAN_NAME : "Conecta")) : (planRm?.name ?? supportLine?.description ?? "Conecta"),
      users: svc ? svc.users : (request.users ?? (terms ? (terms.supportPlan?.maxUsers ?? 0) : (planRm?.maxUsers ?? 0))),
      visitsIncluded: svc ? 0 : terms ? (terms.supportPlan?.visitsIncluded ?? 0) : (planRm?.visitsIncluded ?? 0),
      monthlyTotal: q.monthlyTotal,
      promoCode: q.promoApplied,
      internet: internetSites.length > 0 ? { planCode: "conecta", sites: internetSites } : null,
      accountDraft: account,
      quoteLines: q.lines,
      templateVersion,
      priceTerms: terms,
      token,
      createdBy: "web",
      updatedBy: "web",
    };
    const [row] = await tx.insert(schema.contracts).values(base).returning();
    const pdf = await this.pdf.fromHtml(contractHtml(this.view(row!, q.number, q.total)));
    const pdfSha256 = sha256(pdf);
    const key = `contracts/${id}/${number}.pdf`;
    const ndaKey = `contracts/${id}/${number}-anexo-confidencialidad.pdf`;
    await this.storage.put("contratos", key, pdf, "application/pdf");
    await this.storage.put("contratos", ndaKey, pdf, "application/pdf"); // the NDA is an annex inside the same document; kept under its own key for the event contract
    const [sent] = await tx.update(schema.contracts).set({ status: "enviado", pdfKey: key, ndaKey, pdfSha256, sentAt: now, updatedAt: now }).where(eq(schema.contracts.id, id)).returning();
    await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId: q.leadId, kind: "contrato_enviado", data: { contractId: id, number, templateVersion } });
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
    this.log.info({ contractId: id, number, templateVersion }, "contract created and sent for signature");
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

  /** A1 (D19, G12): an admin allows the e-mail code for this one contract, with a written reason (audited). */
  async allowEmailOtp(id: string, body: AllowEmailOtpBody, actor: AuthUser | undefined, now = new Date()) {
    const c = await this.db.query.contracts.findFirst({ where: eq(schema.contracts.id, id), columns: { id: true, status: true, leadId: true } });
    if (!c) throw new NotFoundException(`contract ${id} not found`);
    if (c.status !== "enviado") throw new ConflictException(`contract is ${c.status}`);
    const by = actor?.name ?? actor?.sub ?? "system";
    await this.db.transaction(async (tx) => {
      await tx.update(schema.contracts).set({ allowEmailOtp: true, emailOtpAllowedBy: by, emailOtpAllowedAt: now, emailOtpReason: body.reason, updatedAt: now, updatedBy: actor?.sub ?? "system" }).where(eq(schema.contracts.id, id));
      await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId: c.leadId, kind: "firma_correo_habilitada", data: { contractId: id, by, reason: body.reason } });
    });
    this.log.info({ contractId: id, by }, "e-mail signing code allowed for one contract");
    return { ok: true };
  }

  private channelsOf(c: ContractRow, account: AccountDraft) {
    return {
      whatsapp: this.env.SIGN_OTP_CHANNELS.has("whatsapp") && !!normalizePhone(account.whatsapp),
      email: (this.env.SIGN_OTP_CHANNELS.has("email") || c.allowEmailOtp) && !!account.billingEmail,
    };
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
      // A3: the lines of the contract (the signing page lists the products and services)
      lines: ((c.quoteLines as QuoteLine[] | null) ?? []).map((l) => ({ description: l.description, qty: l.qty, lineTotal: l.lineTotal, recurring: l.recurring })),
      planCode: c.planCode,
      quoteNumber: c.quote.number,
      signedAt: c.signedAt?.toISOString() ?? null,
      channels: this.channelsOf(c, account),
      maskedWhatsapp: account.whatsapp ? `•••• ${account.whatsapp.slice(-4)}` : null,
      maskedEmail: account.billingEmail ? account.billingEmail.replace(/^(.).*(@.*)$/, "$1•••$2") : null,
      templateVersion: c.templateVersion,
      documentSha256: c.pdfSha256,
      declarations: signingDeclarations({ company: account.company, number: c.number, templateVersion: c.templateVersion }),
    };
  }

  async publicPdf(id: string, token: string): Promise<{ buffer: Buffer; filename: string }> {
    const c = await this.db.query.contracts.findFirst({ where: and(eq(schema.contracts.id, id), eq(schema.contracts.token, token)), columns: { pdfKey: true, signedPdfKey: true, number: true } });
    const key = c?.signedPdfKey ?? c?.pdfKey;
    if (!key) throw new NotFoundException("contract pdf not found");
    return { buffer: await this.storage.get("contratos", key), filename: `${c!.number}${c!.signedPdfKey ? "-firmado" : ""}.pdf` };
  }

  /** Generates the one-time code and asks notificaciones to deliver it (`ventas.firma.otp_generado`). A1: only the allowed channels (D19). */
  async requestOtp(id: string, token: string, channel: "whatsapp" | "email", now = new Date()) {
    const c = await this.db.query.contracts.findFirst({ where: and(eq(schema.contracts.id, id), eq(schema.contracts.token, token)) });
    if (!c || c.status === "borrador") throw new NotFoundException("contract not found");
    if (c.status !== "enviado") throw new ConflictException(`contract is ${c.status}`);
    const allowed = channel === "whatsapp" ? this.env.SIGN_OTP_CHANNELS.has("whatsapp") : this.env.SIGN_OTP_CHANNELS.has("email") || c.allowEmailOtp;
    if (!allowed) throw invalid("channel", CHANNEL_REFUSED);
    const account = c.accountDraft as AccountDraft;
    const to = channel === "whatsapp" ? normalizePhone(account.whatsapp) : account.billingEmail;
    if (!to) throw invalid("channel", "ese canal no está disponible para este contrato");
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

  /**
   * A1 (§3.9): verify → claim the code atomically → re-hash the presented document → evidence page + merge → one final
   * transaction under `FOR UPDATE` (signature row, contract signed, `ventas.contrato.firmado`, promotion consumed exactly once).
   */
  async sign(id: string, token: string, body: SignBody, ctx: { ip?: string | undefined; userAgent?: string | undefined }, now = new Date()) {
    // 1. the contract
    const c = await this.db.query.contracts.findFirst({ where: and(eq(schema.contracts.id, id), eq(schema.contracts.token, token)), with: { quote: { columns: { number: true, id: true } } } });
    if (!c || c.status === "borrador") throw new NotFoundException("contract not found");
    if (c.status === "firmado") return { status: "firmado" as const, signedAt: c.signedAt?.toISOString() ?? null };
    if (c.status !== "enviado") throw new ConflictException(`contract is ${c.status}`);

    // 2. the latest code
    const otp = await this.db.query.otpCodes.findFirst({ where: eq(schema.otpCodes.contractId, id), orderBy: [desc(schema.otpCodes.createdAt)] });
    if (!otp) throw invalid("code", "pide un código primero");
    const verdict = verifyOtp(otp, body.code, id, now);
    if (!verdict.ok) {
      await this.db.update(schema.otpCodes).set({ attempts: otp.attempts + 1 }).where(eq(schema.otpCodes.id, otp.id));
      const message = { expired: "el código venció; pide uno nuevo", consumed: "ese código ya se usó", too_many_attempts: "demasiados intentos; pide un código nuevo", mismatch: "código incorrecto" }[verdict.reason];
      throw invalid("code", message);
    }

    // 3. the signer's document number (not counted as an attempt)
    const signerIdNumber = normalizeSignerId(body.signerIdType, body.signerIdNumber);
    if (!signerIdNumber) throw invalid("signerIdNumber", "Revisa el número de documento: por ejemplo 8-123-4567.");

    // 4. claim the code atomically, before any rendering (D20)
    const [claimed] = await this.db
      .update(schema.otpCodes)
      .set({ consumedAt: now })
      .where(and(eq(schema.otpCodes.id, otp.id), isNull(schema.otpCodes.consumedAt)))
      .returning({ id: schema.otpCodes.id });
    if (!claimed) {
      const again = await this.db.query.contracts.findFirst({ where: eq(schema.contracts.id, id), columns: { status: true, signedAt: true } });
      if (again?.status === "firmado") return { status: "firmado" as const, signedAt: again.signedAt?.toISOString() ?? null };
      throw invalid("code", "Ese código ya se usó. Si acabas de firmar, recarga la página en unos segundos; si no, pide un código nuevo.");
    }

    // 5. integrity of the presented document
    const account = c.accountDraft as AccountDraft;
    let presented: Buffer;
    try {
      presented = await this.storage.get("contratos", c.pdfKey!);
    } catch (err) {
      this.log.error({ err, contractId: id }, "presented contract could not be read");
      throw new ServiceUnavailableException({ message: "signing failed", errors: [{ path: "code", message: "No pudimos completar la firma. Pide un código nuevo e inténtalo otra vez." }] });
    }
    const pdfSha256 = sha256(presented);
    if (c.pdfSha256 && c.pdfSha256 !== pdfSha256) {
      this.log.error({ contractId: id, stored: c.pdfSha256, actual: pdfSha256 }, "presented contract does not match its issue hash");
      throw new ConflictException({ message: "document altered", errors: [{ path: "contract", message: "No pudimos verificar el documento. Escríbenos antes de firmar." }] });
    }

    // 6. evidence page + merge (D21)
    const declarations = signingDeclarations({ company: account.company, number: c.number, templateVersion: c.templateVersion });
    const method = otp.channel === "whatsapp" ? ("otp_whatsapp" as const) : ("otp_email" as const);
    const verifiedPhone = otp.channel === "whatsapp" ? otp.to : null;
    const emailFallback =
      otp.channel === "email"
        ? c.allowEmailOtp
          ? { allowedBy: c.emailOtpAllowedBy ?? "administrador", allowedAt: c.emailOtpAllowedAt ?? now, reason: c.emailOtpReason ?? "" }
          : { byConfig: true as const }
        : null;
    const userAgent = ctx.userAgent?.slice(0, 300) || null;
    const evidenceView: SignatureEvidenceView = {
      number: c.number,
      templateVersion: c.templateVersion,
      createdAt: c.createdAt,
      company: account.company,
      ruc: account.ruc,
      dv: account.dv,
      pdfSha256,
      signerName: body.signerName,
      signerIdType: body.signerIdType,
      signerIdNumber,
      signerRole: body.signerRole,
      declarations: declarations.items,
      channel: otp.channel,
      verifiedPhone,
      signerContact: otp.to,
      emailFallback,
      otpCode: body.code,
      otpSentAt: otp.createdAt,
      otpExpiresAt: otp.expiresAt,
      attempts: otp.attempts,
      at: now,
      ip: ctx.ip ?? null,
      userAgent,
      envName: this.env.ENV_NAME,
    };
    const signedKey = `contracts/${id}/${c.number}-firmado.pdf`;
    let signedPdfSha256: string;
    try {
      const evidencePdf = await this.pdf.fromHtml(signatureEvidenceHtml(evidenceView));
      const signedPdf = await this.pdf.merge([presented, evidencePdf]);
      signedPdfSha256 = sha256(signedPdf);
      await this.storage.put("contratos", signedKey, signedPdf, "application/pdf");
    } catch (err) {
      this.log.error({ err, contractId: id }, "signed contract could not be produced");
      throw new ServiceUnavailableException({ message: "signing failed", errors: [{ path: "code", message: "No pudimos completar la firma. Pide un código nuevo e inténtalo otra vez." }] });
    }

    // 7. the final transaction
    const startAt = now;
    const link = this.publicLink(id, c.token);
    await this.db.transaction(async (tx) => {
      const [locked] = await tx.select({ status: schema.contracts.status }).from(schema.contracts).where(eq(schema.contracts.id, id)).for("update");
      if (locked?.status !== "enviado") throw new ConflictException(`contract is ${locked?.status ?? "missing"}`);
      await tx.insert(schema.signatureEvents).values({
        id: uuidv7(),
        contractId: id,
        method,
        signerName: body.signerName,
        signerContact: otp.to,
        ip: ctx.ip ?? null,
        userAgent,
        at: now,
        pdfSha256,
        signerIdType: body.signerIdType,
        signerIdNumber,
        signerRole: body.signerRole,
        authorityDeclared: true,
        remoteAccessAuthorized: true,
        verifiedPhone,
        otpCode: body.code,
        signedPdfSha256,
        declarations: declarations.items,
        evidence: {
          signedPdfKey: signedKey,
          otpId: otp.id,
          otpSentAt: otp.createdAt.toISOString(),
          otpExpiresAt: otp.expiresAt.toISOString(),
          otpConsumedAt: now.toISOString(),
          attempts: otp.attempts,
          environment: this.env.ENV_NAME,
          declarationsVersion: declarations.version,
          ...(emailFallback
            ? { emailFallback: "byConfig" in emailFallback ? { byConfig: true } : { allowedBy: emailFallback.allowedBy, allowedAt: emailFallback.allowedAt.toISOString(), reason: emailFallback.reason } }
            : {}),
        },
      });
      await tx.update(schema.contracts).set({ status: "firmado", signedAt: now, startAt, signedPdfKey: signedKey, updatedAt: now, updatedBy: "web" }).where(eq(schema.contracts.id, id));
      await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId: c.leadId, kind: "contrato_firmado", data: { contractId: id, number: c.number, signerName: body.signerName, signerRole: body.signerRole } });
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
        signature: {
          method,
          signerName: body.signerName,
          at: now.toISOString(),
          ...(ctx.ip ? { ip: ctx.ip } : {}),
          pdfSha256,
          signerRole: body.signerRole,
          authorityDeclared: true,
          remoteAccessAuthorized: true,
          phoneVerified: verifiedPhone !== null,
          ...(userAgent ? { userAgent } : {}),
          signedPdfSha256,
        },
        link: { url: link },
        ...(c.templateVersion ? { templateVersion: c.templateVersion } : {}),
        ...(c.priceTerms ? { priceTerms: c.priceTerms } : {}),
      });
      if (c.promoCode) await this.outbox.enqueue(tx, PromocionConsumida, { promoCode: c.promoCode, contractId: id });
      // A4 (Phase 9): purchase and installation tasks for the admin, and the salesperson's commission (held)
      if (c.priceTerms?.services) await this.serviceHooks.onSigned(tx, { id, number: c.number, leadId: c.leadId, quoteId: c.quoteId, priceTerms: c.priceTerms }, now);
    });
    this.log.info({ contractId: id, number: c.number, method, signedPdfSha256 }, "contract signed");
    return { status: "firmado" as const, signedAt: now.toISOString() };
  }
}
