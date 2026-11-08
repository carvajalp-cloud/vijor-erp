import { Inject, Injectable } from "@nestjs/common";
import { MedioPagoSolicitado } from "@vijor/events";
import { DB, ENV, OutboxWriter } from "@vijor/service-kit";
import { and, desc, eq, gt, inArray, lt, ne, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import * as schema from "../infrastructure/db/index.js";
import { type GatewayCustomer, type GatewayName, PAYMENT_GATEWAYS, type PaymentGateway, type PullGatewayName, isPullGateway } from "../infrastructure/payments/index.js";

import {
  CONSENT_TEXT,
  CONSENT_VERSION,
  DAY,
  type FactDb,
  type FactTx,
  type FacturacionEnv,
  type Scope,
  fail,
  inScope,
  links,
  newToken,
  tokenMatches,
  unsupportedGateway,
} from "./support.js";

export type MethodRow = typeof schema.paymentMethods.$inferSelect;
export type SetupRow = typeof schema.paymentSetups.$inferSelect;

export interface SessionAnswer {
  sessionId: string;
  mode: "real" | "simulated";
  redirectUrl?: string | undefined;
}

/**
 * Payment methods (F10.1, P14, §17 B4/H1a): only pull gateways (tarjeta, ach) can be a method on file; the customer
 * registers it on the tokenized site page; card data never reaches us (hosted page of the provider).
 */
@Injectable()
export class MethodsService {
  constructor(
    @Inject(DB) private readonly db: FactDb,
    @Inject(ENV) private readonly env: FacturacionEnv,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
    @Inject(PAYMENT_GATEWAYS) private readonly gateways: Map<GatewayName, PaymentGateway>,
  ) {}

  /** Pull gateways this environment offers (`/status.pullGateways`, the setup page). */
  pullGateways(): PullGatewayName[] {
    return [...this.gateways.values()].filter((g) => g.mode === "pull").map((g) => g.name).filter(isPullGateway);
  }

  async customerOf(tx: FactTx | FactDb, accountId: string): Promise<GatewayCustomer> {
    const [a] = await tx.select().from(schema.accountRm).where(eq(schema.accountRm.accountId, accountId));
    if (!a) throw fail.notFound("La cuenta aún no llegó a facturación.");
    return { accountId, company: a.company, email: a.billingEmail, whatsapp: a.whatsapp };
  }

  async defaultMethod(tx: FactTx | FactDb, accountId: string): Promise<MethodRow | undefined> {
    const [mth] = await tx
      .select()
      .from(schema.paymentMethods)
      .where(and(eq(schema.paymentMethods.accountId, accountId), eq(schema.paymentMethods.status, "activo"), eq(schema.paymentMethods.isDefault, true)));
    return mth;
  }

  /**
   * F1.3 / F4.2: a new setup link + `facturacion.medio_pago.solicitado`. For `alta`, nothing happens when the account
   * already has an active method or an open setup.
   */
  async ensureSetup(tx: FactTx, accountId: string, reason: "alta" | "fallo" | "manual", now: Date, correlationId?: string): Promise<SetupRow | null> {
    if (reason !== "manual") {
      if (reason === "alta" && (await this.defaultMethod(tx, accountId))) return null;
      const [open] = await tx
        .select()
        .from(schema.paymentSetups)
        .where(and(eq(schema.paymentSetups.accountId, accountId), eq(schema.paymentSetups.status, "pendiente"), gt(schema.paymentSetups.expiresAt, now)));
      if (open && reason === "alta") return null;
    }
    const id = uuidv7();
    const token = newToken();
    const expiresAt = new Date(now.getTime() + this.env.PAYMENT_LINK_DAYS * DAY);
    const [row] = await tx
      .insert(schema.paymentSetups)
      .values({ id, accountId, publicToken: token, reason, status: "pendiente", expiresAt, createdBy: "system", updatedBy: "system" })
      .returning();
    await this.outbox.enqueue(
      tx,
      MedioPagoSolicitado,
      { accountId, setupId: id, reason, link: links.setup(this.env, id, token), expiresAt: expiresAt.toISOString() },
      { ...(correlationId ? { correlationId } : {}), actor: { kind: "system" } },
    );
    return row ?? null;
  }

  /**
   * Phase 5 F3 (CONTRACT §5.3, D7): the portal's "Registrar o cambiar mi medio de pago". Reuses the newest `pendiente`
   * unexpired setup of the account, or creates one (`reason manual`, `createdBy` = the portal user's `sub`, §19 minor 16).
   * Emits **no** `facturacion.medio_pago.solicitado`: the customer already has the link on screen.
   */
  async portalSetup(tx: FactTx, accountId: string, createdBy: string, now: Date): Promise<{ setup: SetupRow; reused: boolean }> {
    const [open] = await tx
      .select()
      .from(schema.paymentSetups)
      .where(
        and(
          eq(schema.paymentSetups.tenantId, this.env.TENANT_ID),
          eq(schema.paymentSetups.accountId, accountId),
          eq(schema.paymentSetups.status, "pendiente"),
          gt(schema.paymentSetups.expiresAt, now),
        ),
      )
      .orderBy(desc(schema.paymentSetups.createdAt))
      .limit(1);
    if (open) return { setup: open, reused: true };
    const [row] = await tx
      .insert(schema.paymentSetups)
      .values({
        id: uuidv7(),
        tenantId: this.env.TENANT_ID,
        accountId,
        publicToken: newToken(),
        reason: "manual",
        status: "pendiente",
        expiresAt: new Date(now.getTime() + this.env.PAYMENT_LINK_DAYS * DAY),
        createdBy,
        updatedBy: createdBy,
      })
      .returning();
    if (!row) throw new Error("payment setup not created");
    return { setup: row, reused: false };
  }

  async loadPublic(tx: FactTx | FactDb, id: string, token: string | undefined, now: Date): Promise<SetupRow> {
    const [s] = await tx.select().from(schema.paymentSetups).where(eq(schema.paymentSetups.id, id));
    if (!s || !tokenMatches(token, s.publicToken)) throw fail.notFound("No encontramos este enlace.");
    if (s.status === "expirado" || (s.status === "pendiente" && s.expiresAt.getTime() <= now.getTime())) throw fail.gone("enlace_vencido");
    return s;
  }

  /** `GET /public/payment-setups/:id`. */
  async publicView(id: string, token: string | undefined, now = new Date()) {
    const s = await this.loadPublic(this.db, id, token, now);
    const customer = await this.customerOf(this.db, s.accountId);
    return {
      company: customer.company,
      status: s.status,
      gateways: this.pullGateways(),
      expiresAt: s.expiresAt.toISOString(),
      consentText: CONSENT_TEXT,
      consentVersion: CONSENT_VERSION,
    };
  }

  /** `POST /public/payment-setups/:id/start {gateway, consent}`: the provider session (outside any transaction). */
  async start(id: string, token: string | undefined, body: { gateway: string; consent: boolean }, ctx: { ip?: string | undefined; userAgent?: string | undefined }, now = new Date()): Promise<SessionAnswer> {
    const s = await this.loadPublic(this.db, id, token, now);
    if (!body.consent) throw fail.badRequest("consentimiento_requerido");
    const gw = this.gateways.get(body.gateway as GatewayName);
    if (!gw || gw.mode !== "pull") throw fail.badRequest("pasarela_no_disponible");
    const customer = await this.customerOf(this.db, s.accountId);
    const returnUrl = `${links.setup(this.env, s.id, s.publicToken).url}&estado=volver`;
    const session = await gw.startSetup({ setupId: s.id, customer, returnUrl }).catch(unsupportedGateway);
    const consent = { textVersion: CONSENT_VERSION, ip: ctx.ip ?? null, userAgent: ctx.userAgent ?? null, startedAt: now.toISOString(), setupId: s.id };
    await this.db
      .update(schema.paymentSetups)
      .set({ gateway: gw.name, sessionRef: session.sessionRef, consent, updatedAt: new Date(), updatedBy: "cliente" })
      .where(eq(schema.paymentSetups.id, s.id));
    return gw.simulated ? { sessionId: session.sessionRef, mode: "simulated" } : { sessionId: session.sessionRef, mode: "real", redirectUrl: session.redirectUrl };
  }

  async setupBySession(tx: FactTx, sessionRef: string): Promise<SetupRow | undefined> {
    const [s] = await tx.select().from(schema.paymentSetups).where(eq(schema.paymentSetups.sessionRef, sessionRef));
    return s;
  }

  /**
   * F10.1 / F11 (webhook `medio` or the simulator): an approved registration becomes the default method, and every
   * emitted invoice with a balance gets its charge scheduled now (§17 H1a). Idempotent: a completed setup is a no-op.
   */
  async applySetupResult(tx: FactTx, n: { sessionRef: string; status: "aprobado" | "rechazado"; tokenRef?: string | undefined; label?: string | undefined }, at: Date): Promise<MethodRow | null> {
    const s = await this.setupBySession(tx, n.sessionRef);
    if (!s || s.status !== "pendiente" || n.status !== "aprobado" || !n.tokenRef) return null;
    const gateway = s.gateway as GatewayName | null;
    if (!gateway || !isPullGateway(gateway)) return null;
    const gw = this.gateways.get(gateway);
    await tx
      .update(schema.paymentMethods)
      .set({ isDefault: false, updatedAt: new Date() })
      .where(and(eq(schema.paymentMethods.accountId, s.accountId), eq(schema.paymentMethods.isDefault, true)));
    const consent = { ...((s.consent ?? {}) as Record<string, unknown>), textVersion: CONSENT_VERSION, at: at.toISOString(), setupId: s.id };
    const [method] = await tx
      .insert(schema.paymentMethods)
      .values({
        id: uuidv7(),
        accountId: s.accountId,
        gateway,
        tokenRef: n.tokenRef,
        label: n.label ?? (gateway === "tarjeta" ? "Tarjeta" : "Cuenta ACH"),
        status: "activo",
        isDefault: true,
        simulated: gw?.simulated ?? true,
        consent,
        createdBy: "cliente",
        updatedBy: "cliente",
      })
      .returning();
    if (!method) return null;
    await tx
      .update(schema.paymentSetups)
      .set({ status: "completado", completedAt: at, methodId: method.id, updatedAt: new Date() })
      .where(eq(schema.paymentSetups.id, s.id));
    await this.scheduleOpenInvoices(tx, s.accountId, at);
    return method;
  }

  /** §17 H1a: every `emitida` invoice with balance, not paused and with no pending payment is charged at `at` (a fresh cycle for the new method). */
  async scheduleOpenInvoices(tx: FactTx, accountId: string, at: Date): Promise<number> {
    const res = await tx
      .update(schema.invoices)
      .set({ nextChargeAt: at, firstChargeAt: null, updatedAt: new Date() })
      .where(
        and(
          eq(schema.invoices.accountId, accountId),
          eq(schema.invoices.status, "emitida"),
          gt(schema.invoices.balance, "0.00"),
          eq(schema.invoices.dunningPaused, false),
          sql`not exists (select 1 from payments p where p.invoice_id = ${schema.invoices.id} and p.status = 'pendiente')`,
        ),
      )
      .returning({ id: schema.invoices.id });
    return res.length;
  }

  /** `DELETE /payment-methods/:id` (admin): inactive; the newest other active method becomes the default. */
  async deactivate(id: string): Promise<MethodRow> {
    return this.db.transaction(async (tx) => {
      const [mth] = await tx.select().from(schema.paymentMethods).where(eq(schema.paymentMethods.id, id));
      if (!mth) throw fail.notFound("No encontramos ese medio de pago.");
      const [updated] = await tx
        .update(schema.paymentMethods)
        .set({ status: "inactivo", isDefault: false, updatedAt: new Date() })
        .where(eq(schema.paymentMethods.id, id))
        .returning();
      if (mth.isDefault) {
        const [next] = await tx
          .select()
          .from(schema.paymentMethods)
          .where(and(eq(schema.paymentMethods.accountId, mth.accountId), eq(schema.paymentMethods.status, "activo"), ne(schema.paymentMethods.id, id)))
          .orderBy(desc(schema.paymentMethods.createdAt))
          .limit(1);
        if (next) await tx.update(schema.paymentMethods).set({ isDefault: true, updatedAt: new Date() }).where(eq(schema.paymentMethods.id, next.id));
      }
      return updated ?? mth;
    });
  }

  /** F4.2: the final failure of a method the gateway calls invalid. */
  async markFailed(tx: FactTx, methodId: string): Promise<void> {
    await tx.update(schema.paymentMethods).set({ status: "fallido", isDefault: false, updatedAt: new Date() }).where(eq(schema.paymentMethods.id, methodId));
  }

  /** Sweep stage 9: `pendiente` setups past `expires_at` → `expirado`. */
  async expireSetups(now: Date, scope: Scope): Promise<number> {
    const rows = await this.db
      .update(schema.paymentSetups)
      .set({ status: "expirado", updatedAt: new Date() })
      .where(and(eq(schema.paymentSetups.status, "pendiente"), lt(schema.paymentSetups.expiresAt, now), inScope(schema.paymentSetups.accountId, scope)))
      .returning({ id: schema.paymentSetups.id });
    return rows.length;
  }

  async listForAccount(tx: FactDb, accountId: string) {
    const methods = await tx.select().from(schema.paymentMethods).where(eq(schema.paymentMethods.accountId, accountId)).orderBy(desc(schema.paymentMethods.createdAt));
    const setups = await tx
      .select()
      .from(schema.paymentSetups)
      .where(and(eq(schema.paymentSetups.accountId, accountId), inArray(schema.paymentSetups.status, ["pendiente"])))
      .orderBy(desc(schema.paymentSetups.createdAt));
    return { methods, setups };
  }
}
