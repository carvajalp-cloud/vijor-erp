import { and, eq, inArray } from "drizzle-orm";

import { type TerminationCalc, carrierCreditLine, terminationLinkLine } from "../domain/early-termination.js";
import type { LineDraft } from "../domain/recurring.js";
import type { BillingTerms } from "../domain/terms.js";
import * as schema from "../infrastructure/db/index.js";

import type { ComponentRow, SubscriptionRow } from "./subscriptions.service.js";
import type { FactTx } from "./support.js";

/**
 * A2 billing helpers shared by the monthly invoice (InvoicingService) and the closing invoice (TerminationService),
 * kept outside both services so neither injects the other. Every line has a unique business ref, so a repeated run
 * (or both paths in the same sweep) bills nothing twice.
 */

/** Resold links of an internet component, with the index of the site in the component (the line ref uses it). */
export function resoldLinksOf(terms: BillingTerms | null, c: Pick<ComponentRow, "kind" | "sites">): { idx: number; site: string; price: string }[] {
  if (!terms || c.kind !== "internet") return [];
  const sites = Array.isArray(c.sites) ? (c.sites as string[]) : [];
  const out: { idx: number; site: string; price: string }[] = [];
  sites.forEach((site, idx) => {
    const l = (terms.links ?? []).find((x) => x.site === site);
    if (l) out.push({ idx, site, price: l.price });
  });
  return out;
}

async function existingRefs(tx: FactTx, refs: readonly string[]): Promise<Set<string>> {
  if (refs.length === 0) return new Set();
  const rows = await tx.select({ ref: schema.invoiceLines.ref }).from(schema.invoiceLines).where(inArray(schema.invoiceLines.ref, [...refs]));
  return new Set(rows.map((r) => r.ref));
}

/**
 * The link early-termination charges of the internet components whose service already ended (`effectiveEndAt ≤ now`),
 * from the breakdown computed when the cancellation was recorded; refs already invoiced are skipped.
 */
export async function linkTerminationLines(tx: FactTx, s: SubscriptionRow, comps: readonly ComponentRow[], now: Date): Promise<LineDraft[]> {
  const ended = comps.filter((c) => c.subscriptionId === s.id && c.kind === "internet" && c.exit !== null && c.effectiveEndAt !== null && c.effectiveEndAt.getTime() <= now.getTime());
  if (ended.length === 0) return [];
  const rows = await tx
    .select()
    .from(schema.terminationInputs)
    .where(inArray(schema.terminationInputs.contractId, ended.map((c) => c.contractId)));
  const drafts: LineDraft[] = [];
  for (const c of ended) {
    const calc = rows.find((r) => r.contractId === c.contractId)?.computed as TerminationCalc | null | undefined;
    if (!calc) continue;
    for (const line of calc.lines) {
      if (line.kind === "enlace" && line.status === "cobrado" && Number(line.amount) > 0) drafts.push(terminationLinkLine({ subscriptionId: s.id, componentId: c.id, line }));
    }
  }
  const billed = await existingRefs(tx, drafts.map((l) => l.ref));
  return drafts.filter((l) => !billed.has(l.ref));
}

/** Pending carrier credits of a subscription as negative lines (oldest first); the caller decides whether they fit. */
export async function pendingCarrierCredits(tx: FactTx, subscriptionId: string): Promise<{ id: string; line: LineDraft }[]> {
  const rows = await tx
    .select()
    .from(schema.carrierCredits)
    .where(and(eq(schema.carrierCredits.subscriptionId, subscriptionId), eq(schema.carrierCredits.status, "pendiente")))
    .orderBy(schema.carrierCredits.createdAt);
  return rows.map((r) => ({
    id: r.id,
    line: carrierCreditLine({ creditId: r.id, site: r.site, amount: r.amount, reference: r.reference, subscriptionId: r.subscriptionId, componentId: r.componentId }),
  }));
}

/** After the invoice is inserted: the credit is applied (its line id kept). */
export async function markCarrierCreditApplied(tx: FactTx, creditId: string, invoiceLineId: string | undefined): Promise<void> {
  await tx
    .update(schema.carrierCredits)
    .set({ status: "aplicado", invoiceLineId: invoiceLineId ?? null, updatedAt: new Date(), updatedBy: "system" })
    .where(eq(schema.carrierCredits.id, creditId));
}
