/**
 * Phase 5 (CONTRACT §3.4, ADR-0013): events produced by services/reportes — the monthly report of an account.
 * Additive only: new subjects; consumed by notificaciones (`notificaciones-on-reportes`).
 */
import { z } from "zod";

import { defineEvent, moneySchema, periodSchema } from "./envelope.js";

const uuid = z.string().uuid();
const dt = z.string().datetime({ offset: true });
const count = z.number().int().nonnegative();
const percent = z.number().min(0).max(100);

export const reportSummarySchema = z.object({
  ticketsOpened: count,
  ticketsResolved: count,
  ticketsOpenAtEnd: count,
  /** Resolved tickets of the period answered within their response time; null = no ticket with a response time. */
  slaMetPercent: percent.nullable(),
  visitsDone: count,
  /** Support visits of the period with an on-site deadline that started on time (mesa visita.checkin onsiteOk); null = none with a deadline. */
  onsiteOnTimePercent: percent.nullable(),
  criticalAlerts: count,
  linkOutages: count,
  /** Days with every monitored backup OK / days with backup data; null = no backup data. */
  backupOkPercent: percent.nullable(),
  devicesManaged: count,
  invoicesIssued: count,
  /** Every open balance at generation (ITBMS included). */
  balanceDue: moneySchema,
  /** Part of balanceDue whose dueDate is before the generation day (PA); the day-1 advance invoice is not overdue (§19 M11). */
  overdueBalance: moneySchema,
  /** null = no Microsoft 365 tenant linked. */
  m365LicensedUsers: count.nullable(),
  vijorAccesses: count,
});
export type ReportSummary = z.infer<typeof reportSummarySchema>;

export const ReporteMensualGenerado = defineEvent({
  type: "reportes.reporte_mensual.generado",
  version: 1,
  description:
    "The monthly report of an account (previous Panamá month) was generated and stored; notificaciones sends reporte_mensual by WhatsApp and e-mail. One per account and period.",
  payload: z.object({
    reportId: uuid,
    accountId: uuid,
    company: z.string().min(1),
    period: periodSchema,
    /** "octubre de 2026" (es-PA, lower case). */
    periodLabel: z.string().min(1).max(40),
    dueAt: dt,
    generatedAt: dt,
    /** Generated after day 1 (catch-up). */
    late: z.boolean(),
    pdfKey: z.string().min(1),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    /** Tokenized download (portal /r/<id>?token=…) and its expiry. */
    link: z.object({ url: z.string().url(), expiresAt: dt }),
    portalUrl: z.string().url(),
    summary: reportSummarySchema,
    /** Generated outside prod: the PDF carries the test banner. */
    testData: z.boolean(),
  }),
});

export const ReporteMensualFallido = defineEvent({
  type: "reportes.reporte_mensual.fallido",
  version: 1,
  description: "The monthly report could not be generated after REPORT_MAX_ATTEMPTS; notificaciones alerts the staff (reporte_mensual_fallido).",
  payload: z.object({
    reportId: uuid,
    accountId: uuid,
    company: z.string().min(1),
    period: periodSchema,
    attempts: z.number().int().positive(),
    error: z.string().min(1).max(500),
    at: dt,
  }),
});

export const reportesEvents = { ReporteMensualGenerado, ReporteMensualFallido } as const;
