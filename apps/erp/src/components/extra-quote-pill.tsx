import { Pill } from "@/components/ui";
import { extraQuoteLabel } from "@/lib/format";
import type { VisitView } from "@/lib/types";

/**
 * The pill of a billable extra visit (A1 §5.8): the status of its quote as mesa tracks it from ventas' events
 * ("Visita extra: sin cotizar" until ventas sends one), plus the quote number. Nothing for an included visit.
 */
export function ExtraQuotePill({ v }: { v: Pick<VisitView, "billableExtra" | "extraQuote"> }) {
  if (!v.billableExtra) return null;
  const status = v.extraQuote?.status ?? "pendiente";
  return <Pill value={status === "pendiente" ? "extra" : status} label={extraQuoteLabel(v.extraQuote)} />;
}
