import { Inject, Injectable } from "@nestjs/common";
import { type AuthUser, DB, ENV } from "@vijor/service-kit";
import { and, asc, eq } from "drizzle-orm";

import { SEQUENCE_PLACEHOLDERS, UnknownPlaceholderError, assertPlaceholders } from "../domain/render.js";
import type { SequenceStep, StepChannel } from "../domain/sequence.js";
import { promiseWordWarnings } from "../domain/texts.js";
import * as schema from "../infrastructure/db/index.js";

import { EnrollmentsService, type SequenceRow, stepsOf } from "./enrollments.service.js";
import { type MerDb, type MerEnv, NOT_FOUND, fail } from "./support.js";

export interface StepInput {
  delayHours: number;
  channel: StepChannel;
  subject?: string | undefined;
  body: string;
  emailBody?: string | undefined;
  waTemplateName?: string | undefined;
  waTemplateLanguage?: string | undefined;
}

/** Promise-word warnings of a step's texts (§14: shown on step edit, never a block). */
export function stepWarnings(step: Pick<SequenceStep, "subject" | "body" | "emailBody">): string[] {
  return [...new Set(promiseWordWarnings(`${step.subject ?? ""}\n${step.body}\n${step.emailBody ?? ""}`))];
}

/**
 * Sequence administration (CONTRACT §5.2, D19): list with steps and enrolment counts, step edit (admin; placeholders
 * of §8.2.7), activate / deactivate (admin; deactivation stops active enrolments `secuencia_inactiva`).
 */
@Injectable()
export class SequencesService {
  constructor(
    @Inject(DB) private readonly db: MerDb,
    @Inject(ENV) private readonly env: MerEnv,
    @Inject(EnrollmentsService) private readonly enrollments: EnrollmentsService,
  ) {}

  private async load(id: string): Promise<SequenceRow> {
    const [row] = await this.db
      .select()
      .from(schema.sequences)
      .where(and(eq(schema.sequences.id, id), eq(schema.sequences.tenantId, this.env.TENANT_ID)));
    if (!row) throw fail.notFound(NOT_FOUND.sequence);
    return row;
  }

  private view(s: SequenceRow, counts: Record<string, number> | undefined) {
    return {
      id: s.id,
      code: s.code,
      name: s.name,
      trigger: s.trigger,
      active: s.active,
      maxDays: s.maxDays,
      steps: stepsOf(s),
      counts: { activa: counts?.["activa"] ?? 0, completada: counts?.["completada"] ?? 0, detenida: counts?.["detenida"] ?? 0 },
      updatedAt: s.updatedAt.toISOString(),
    };
  }

  async list() {
    const rows = await this.db.select().from(schema.sequences).where(eq(schema.sequences.tenantId, this.env.TENANT_ID)).orderBy(asc(schema.sequences.code));
    const counts = await this.enrollments.counts(rows.map((r) => r.id));
    return rows.map((r) => this.view(r, counts.get(r.id)));
  }

  async get(id: string) {
    const s = await this.load(id);
    const counts = await this.enrollments.counts([id]);
    return this.view(s, counts.get(id));
  }

  /** `PUT /sequences/:id/steps/:ordinal` (admin): replaces an existing step; returns the sequence + warnings. */
  async putStep(id: string, ordinal: number, x: StepInput, actor: AuthUser | undefined) {
    const s = await this.load(id);
    const steps = stepsOf(s);
    if (!steps.some((st) => st.ordinal === ordinal)) throw fail.notFound("No encontramos ese paso de la secuencia.");
    try {
      for (const t of [x.body, x.subject, x.emailBody]) if (t) assertPlaceholders(t, SEQUENCE_PLACEHOLDERS);
    } catch (err) {
      if (err instanceof UnknownPlaceholderError) throw fail.badRequest("marcador_desconocido", "Solo puedes usar {{nombre}}, {{empresa}}, {{cotizacion}}, {{enlace}} y {{vence}} en el texto.");
      throw err;
    }
    const step: SequenceStep = {
      ordinal,
      delayHours: x.delayHours,
      channel: x.channel,
      body: x.body,
      ...(x.subject ? { subject: x.subject } : {}),
      ...(x.emailBody ? { emailBody: x.emailBody } : {}),
      ...(x.waTemplateName ? { waTemplateName: x.waTemplateName, waTemplateLanguage: x.waTemplateLanguage ?? "es" } : {}),
    };
    const next = steps.map((st) => (st.ordinal === ordinal ? step : st));
    await this.db.update(schema.sequences).set({ steps: next, updatedAt: new Date(), updatedBy: actor?.sub ?? null }).where(eq(schema.sequences.id, id));
    return { ...(await this.get(id)), warnings: stepWarnings(step) };
  }

  async setActive(id: string, active: boolean, actor: AuthUser | undefined) {
    await this.load(id);
    await this.db.transaction(async (tx) => {
      await tx.update(schema.sequences).set({ active, updatedAt: new Date(), updatedBy: actor?.sub ?? null }).where(eq(schema.sequences.id, id));
      if (!active) {
        await tx
          .update(schema.enrollments)
          .set({ status: "detenida", stopReason: "secuencia_inactiva", nextAt: null, updatedAt: new Date() })
          .where(and(eq(schema.enrollments.sequenceId, id), eq(schema.enrollments.status, "activa")));
      }
    });
    return this.get(id);
  }
}
