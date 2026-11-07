import type { WebhookRequest } from "../payments/types.js";

/**
 * Electronic invoicing port (PAC, DGI Panamá; CONTRACT §6.2 revision 2 and §17.4). Fiscal documents are sent only
 * as positive items: discounts (combo, SLA credit) are already allocated to the items by `fiscalAllocation`.
 */

export type ReceiverKind = "contribuyente" | "consumidor_final" | "gobierno" | "extranjero";

export interface FiscalItem {
  code: string;
  description: string;
  qty: string;
  unitPrice: string;
  amount: string;
  discount: string;
  itemItbms: string;
}

export interface FiscalDocument {
  docKind: "factura" | "nota_credito";
  docId: string;
  number: string;
  issuedAt: string;
  /** §17 DGI: ours, from fiscal_counters (fiscalSeries), assigned on first submission, reused on retries. */
  fiscalNumber: string;
  issuer: { ruc: string; dv: string; name: string; branch: string; pointOfSale: string; address: string };
  /** Phase 4 always sends `contribuyente` (§17.4). */
  receiver: { ruc: string; dv: string; name: string; email: string; kind: ReceiverKind; address?: string | undefined; locationCode?: string | undefined };
  currency: "USD";
  itbmsRate: string;
  items: FiscalItem[];
  /** Negative lines as positive amounts (informational; items already carry them). */
  discounts: { description: string; amount: string }[];
  subtotal: string;
  discount: string;
  taxable: string;
  itbms: string;
  total: string;
  /** Credit note → its invoice. */
  reference?: { cufe: string; number: string; issuedAt: string } | undefined;
  paymentTerm: "contado" | "credito";
  dueAt?: string | undefined;
}

export type PacOutcome =
  | { status: "autorizado"; cufe: string; fiscalNumber: string; fiscalNumberSource: "emisor" | "pac"; protocol: string; qrUrl: string; xml: string; cafePdf?: Buffer | undefined; simulated: boolean }
  | { status: "rechazado"; code: string; message: string }
  | { status: "error"; message: string };

export interface PacWebhookResult {
  externalId: string;
  docId: string;
  outcome: PacOutcome;
}

export interface ElectronicInvoiceProvider {
  readonly name: string;
  readonly simulated: boolean;
  issue(doc: FiscalDocument): Promise<PacOutcome>;
  parseWebhook(req: WebhookRequest): PacWebhookResult;
}

/** DI token for the `ElectronicInvoiceProvider`. */
export const ELECTRONIC_INVOICE_PROVIDER = Symbol("ELECTRONIC_INVOICE_PROVIDER");

/** The real PAC has no provider mapping yet: `PacNotConfiguredError("PAC por definir")`. */
export class PacNotConfiguredError extends Error {
  constructor(message = "PAC por definir") {
    super(message);
    this.name = "PacNotConfiguredError";
  }
}
