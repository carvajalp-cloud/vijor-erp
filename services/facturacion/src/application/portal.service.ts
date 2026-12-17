import { ConflictException, Inject, Injectable } from "@nestjs/common";
import { DB, ENV } from "@vijor/service-kit";
import { and, desc, eq, gt, inArray, isNull } from "drizzle-orm";

import { dueDateOf, isoDatePa } from "../domain/time.js";
import * as schema from "../infrastructure/db/index.js";

import { MethodsService } from "./methods.service.js";
import { PacService } from "./pac.service.js";
import { type FactDb, type FacturacionEnv, accountLock, fail, isPositive, links, m, sumMoney, usd } from "./support.js";
import { portalCreditNoteView, portalInvoiceStatus, portalInvoiceView } from "./views.js";

/** Invoice statuses a customer may see (never `borrador` / `rechazada`; F3). */
const VISIBLE_INVOICE_STATUSES = ["emitida", "pagada", "acreditada"] as const;
const PORTAL_LIST_LIMIT = 200;

const INVOICE_NOT_FOUND = "No encontramos esta factura.";
const CREDIT_NOTE_NOT_FOUND = "No encontramos esta nota de crédito.";
const ACCOUNT_CANCELLED = "Tu cuenta ya no tiene servicios activos.";

export interface PortalPdf {
  buffer: Buffer;
  number: string;
}

/**
 * Phase 5 portal side of facturacion (CONTRACT §5.3, F3, D3, D7). Every method takes the account **only** from the
 * caller (`@PortalAccount()`, i.e. the token) and filters by `tenant_id = env.TENANT_ID AND account_id = <account>`;
 * an id of another account or tenant answers 404, never 403.
 */
@Injectable()
export class PortalService {
  constructor(
    @Inject(DB) private readonly db: FactDb,
    @Inject(ENV) private readonly env: FacturacionEnv,
    @Inject(MethodsService) private readonly methods: MethodsService,
    @Inject(PacService) private readonly pac: PacService,
  ) {}

  /** `GET /portal/invoices`: the account's visible invoices and emitted credit notes, newest first. */
  async invoices(accountId: string, now = new Date()) {
    const today = isoDatePa(now);
    const rows = await this.db
      .select()
      .from(schema.invoices)
      .where(
        and(
          eq(schema.invoices.tenantId, this.env.TENANT_ID),
          eq(schema.invoices.accountId, accountId),
          inArray(schema.invoices.status, [...VISIBLE_INVOICE_STATUSES]),
        ),
      )
      .orderBy(desc(schema.invoices.issuedAt))
      .limit(PORTAL_LIST_LIMIT);
    const notes = await this.db
      .select()
      .from(schema.creditNotes)
      .where(and(eq(schema.creditNotes.tenantId, this.env.TENANT_ID), eq(schema.creditNotes.accountId, accountId), eq(schema.creditNotes.status, "emitida")))
      .orderBy(desc(schema.creditNotes.issuedAt))
      .limit(PORTAL_LIST_LIMIT);
    const numbers = notes.length
      ? await this.db
          .select({ id: schema.invoices.id, number: schema.invoices.number })
          .from(schema.invoices)
          .where(and(eq(schema.invoices.tenantId, this.env.TENANT_ID), eq(schema.invoices.accountId, accountId), inArray(schema.invoices.id, notes.map((n) => n.invoiceId))))
      : [];
    const numberOf = new Map(numbers.map((r) => [r.id, r.number]));
    return {
      invoices: rows.map((inv) => portalInvoiceView(this.env, inv, today)),
      creditNotes: notes.map((n) => portalCreditNoteView(n, numberOf.get(n.invoiceId) ?? null)),
    };
  }

  /** `GET /portal/invoices/:id/pdf`: the stored PDF of a visible invoice of the account. */
  async invoicePdf(accountId: string, id: string): Promise<PortalPdf> {
    const [inv] = await this.db
      .select({ number: schema.invoices.number, pdfKey: schema.invoices.pdfKey })
      .from(schema.invoices)
      .where(
        and(
          eq(schema.invoices.tenantId, this.env.TENANT_ID),
          eq(schema.invoices.accountId, accountId),
          eq(schema.invoices.id, id),
          inArray(schema.invoices.status, [...VISIBLE_INVOICE_STATUSES]),
        ),
      );
    if (!inv?.pdfKey) throw fail.notFound(INVOICE_NOT_FOUND);
    return { buffer: await this.pac.pdfOf(inv.pdfKey), number: inv.number };
  }

  /** `GET /portal/credit-notes/:id/pdf`: the stored PDF of an emitted credit note of the account. */
  async creditNotePdf(accountId: string, id: string): Promise<PortalPdf> {
    const [cn] = await this.db
      .select({ number: schema.creditNotes.number, pdfKey: schema.creditNotes.pdfKey })
      .from(schema.creditNotes)
      .where(
        and(
          eq(schema.creditNotes.tenantId, this.env.TENANT_ID),
          eq(schema.creditNotes.accountId, accountId),
          eq(schema.creditNotes.id, id),
          eq(schema.creditNotes.status, "emitida"),
        ),
      );
    if (!cn?.pdfKey) throw fail.notFound(CREDIT_NOTE_NOT_FOUND);
    return { buffer: await this.pac.pdfOf(cn.pdfKey), number: cn.number };
  }

  /**
   * `GET /portal/billing` (F3): default method, balance due (ITBMS included, stored balances only), overdue flag,
   * suspension and the open setup link, if any.
   */
  async billing(accountId: string, now = new Date()) {
    const today = isoDatePa(now);
    const tenant = this.env.TENANT_ID;
    const open = await this.db
      .select({ status: schema.invoices.status, balance: schema.invoices.balance, dueAt: schema.invoices.dueAt })
      .from(schema.invoices)
      .where(and(eq(schema.invoices.tenantId, tenant), eq(schema.invoices.accountId, accountId), eq(schema.invoices.status, "emitida"), gt(schema.invoices.balance, "0.00")));
    const balances = open.map((o) => m(o.balance));
    const overdue = open.some((o) => portalInvoiceStatus(o.status, m(o.balance), isoDatePa(dueDateOf(o.dueAt)), today) === "vencida");
    const [method] = await this.db
      .select({ gateway: schema.paymentMethods.gateway, label: schema.paymentMethods.label })
      .from(schema.paymentMethods)
      .where(
        and(
          eq(schema.paymentMethods.tenantId, tenant),
          eq(schema.paymentMethods.accountId, accountId),
          eq(schema.paymentMethods.status, "activo"),
          eq(schema.paymentMethods.isDefault, true),
        ),
      )
      .limit(1);
    const [suspension] = await this.db
      .select({ id: schema.suspensions.id })
      .from(schema.suspensions)
      .where(and(eq(schema.suspensions.tenantId, tenant), eq(schema.suspensions.accountId, accountId), isNull(schema.suspensions.liftedAt)))
      .limit(1);
    const [setup] = await this.db
      .select()
      .from(schema.paymentSetups)
      .where(
        and(
          eq(schema.paymentSetups.tenantId, tenant),
          eq(schema.paymentSetups.accountId, accountId),
          eq(schema.paymentSetups.status, "pendiente"),
          gt(schema.paymentSetups.expiresAt, now),
        ),
      )
      .orderBy(desc(schema.paymentSetups.createdAt))
      .limit(1);
    const balanceDue = sumMoney(balances);
    return {
      method: method ? { gateway: method.gateway, label: method.label } : null,
      autopay: !!method,
      balanceDue: usd(balanceDue),
      overdue: overdue && isPositive(balanceDue),
      suspended: !!suspension,
      pendingSetup: setup ? { url: links.setup(this.env, setup.id, setup.publicToken).url, expiresAt: setup.expiresAt.toISOString() } : null,
    };
  }

  /**
   * `POST /portal/payment-setups` (F3, D7): reuses or creates a `manual` setup (no `medio_pago.solicitado`;
   * `createdBy` = the portal user's `sub`). 409 `cuenta_cancelada` when no subscription of the account is in force.
   */
  async paymentSetup(accountId: string, userSub: string, now = new Date()) {
    const { setup, reused } = await this.db.transaction(async (tx) => {
      await accountLock(tx, accountId);
      const [inForce] = await tx
        .select({ id: schema.subscriptions.id })
        .from(schema.subscriptions)
        .where(
          and(
            eq(schema.subscriptions.tenantId, this.env.TENANT_ID),
            eq(schema.subscriptions.accountId, accountId),
            inArray(schema.subscriptions.status, ["activa", "sin_terminos", "por_instalar"]),
          ),
        )
        .limit(1);
      if (!inForce) {
        throw new ConflictException({ message: ACCOUNT_CANCELLED, errors: [{ path: "", code: "cuenta_cancelada", message: ACCOUNT_CANCELLED }] });
      }
      await this.methods.customerOf(tx, accountId);
      return this.methods.portalSetup(tx, accountId, userSub, now);
    });
    return { url: links.setup(this.env, setup.id, setup.publicToken).url, expiresAt: setup.expiresAt.toISOString(), reused };
  }
}
