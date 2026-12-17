/**
 * Phase 6 (CONTRACT §3.2): accounting events produced by services/contabilidad. Entries themselves are not events
 * (no consumer needs them in Phase 6); these three drive internal and accountant messages.
 */
import { z } from "zod";

import { avisoOperacionSchema, defineEvent, moneySchema, periodSchema } from "./envelope.js";

const uuid = z.string().uuid();
const dt = z.string().datetime({ offset: true });
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** A2 widening: "costo_operador" (facturacion.costo_operador.absorbido) — consumer-first (notificaciones before contabilidad). */
export const accountingSourceKindSchema = z.enum(["factura", "pago", "nota_credito", "reembolso", "costo_operador"]);
export const pendingEntryCodeSchema = z.enum(["rol_sin_cuenta", "datos_invalidos", "descuadre", "documento_simulado", "factura_desconocida"]);
export const accountingActorSchema = z.object({ sub: z.string().min(1).max(120), name: z.string().min(1).max(120).optional() });

export const AsientoPendiente = defineEvent({
  type: "contabilidad.asiento.pendiente",
  version: 1,
  description:
    "A billing document could not be posted (unmapped role, inconsistent totals, unbalanced draft, a simulated document in prod, or its invoice still unknown after the alert delay). Emitted once per document; notificaciones alerts the staff and the accountant.",
  payload: z.object({
    sourceDocumentId: uuid,
    businessKey: z.string().min(1).max(120),
    kind: accountingSourceKindSchema,
    documentNumber: z.string().min(1).max(40).optional(),
    documentDate: date,
    code: pendingEntryCodeSchema,
    /** Role keys without an active account (code rol_sin_cuenta). */
    missingRoles: z.array(z.string().min(1).max(60)).max(30).optional(),
    detail: z.string().min(1).max(300),
    at: dt,
  }),
});

export const PeriodoCerrado = defineEvent({
  type: "contabilidad.periodo.cerrado",
  version: 1,
  description: "An accounting month was closed (locked). notificaciones e-mails the accountant that the files can be downloaded.",
  payload: z.object({
    period: periodSchema,
    closedAt: dt,
    closedBy: accountingActorSchema,
    entries: z.number().int().nonnegative(),
    debit: moneySchema,
    credit: moneySchema,
    closeCount: z.number().int().positive(),
  }),
});

export const PeriodoReabierto = defineEvent({
  type: "contabilidad.periodo.reabierto",
  version: 1,
  description: "An administrator reopened a closed month (exception, with a reason). notificaciones alerts the staff and the accountant.",
  payload: z.object({
    period: periodSchema,
    reopenedAt: dt,
    reopenedBy: accountingActorSchema,
    reason: z.string().min(10).max(500),
  }),
});

export const ContabilidadAvisoOperacion = defineEvent({
  type: "contabilidad.aviso.operacion",
  version: 1,
  description: "Plan B: staff notice from contabilidad (last month still open).",
  payload: avisoOperacionSchema,
});

export const contabilidadEvents = { AsientoPendiente, PeriodoCerrado, PeriodoReabierto, ContabilidadAvisoOperacion } as const;

export type AccountingSourceKind = z.infer<typeof accountingSourceKindSchema>;
export type PendingEntryCode = z.infer<typeof pendingEntryCodeSchema>;
