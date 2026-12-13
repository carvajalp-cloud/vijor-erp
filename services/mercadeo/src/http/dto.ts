import { StreamableFile } from "@nestjs/common";
import { z } from "zod";

import { CHANNEL_KEYS } from "../domain/touch.js";

export type { SegmentDef } from "../domain/segment.js";

/** Zod DTOs of mercadeo (CONTRACT §5.2); every object `.strict()`. */
export const orEmpty = <T extends z.ZodTypeAny>(s: T) => z.preprocess((v) => v ?? {}, s);

const day = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, "fecha AAAA-MM-DD");
const datetime = z.string().datetime({ offset: true });
const messageChannel = z.enum(["whatsapp", "email"]);

export const channelKeySchema = z.enum(CHANNEL_KEYS);

const leadSegment = z
  .object({
    kind: z.literal("leads"),
    stages: z.array(z.enum(["nuevo", "visita", "cotizado", "contrato", "ganado", "perdido", "spam"])).max(7).optional(),
    needs: z.array(z.enum(["internet", "soporte", "combo", "otros"])).max(4).optional(),
    sources: z.array(z.enum(["web", "whatsapp", "email", "manual"])).max(4).optional(),
    createdFrom: z.string().date().optional(),
    createdTo: z.string().date().optional(),
    firstChannels: z.array(channelKeySchema).max(9).optional(),
    campaignCodes: z.array(z.string().max(41)).max(20).optional(),
    companyPrefix: z.string().min(2).max(80).optional(),
  })
  .strict();
const accountSegment = z
  .object({
    kind: z.literal("cuentas"),
    statuses: z.array(z.enum(["activo", "suspendido"])).max(2).default(["activo"]),
    withSupport: z.boolean().optional(),
    withConecta: z.boolean().optional(),
    planCodes: z.array(z.string().max(40)).max(10).optional(),
    companyPrefix: z.string().min(2).max(80).optional(),
  })
  .strict();
export const segmentDefSchema = z.discriminatedUnion("kind", [leadSegment, accountSegment]);

export const createCampaignBody = z
  .object({
    code: z.string().regex(/^[a-z0-9][a-z0-9_-]{2,40}$/, "código en minúsculas, números, - o _"),
    name: z.string().trim().min(3).max(120),
    channels: z.array(messageChannel).min(1).max(2),
    segment: segmentDefSchema,
  })
  .strict();
export type CreateCampaignBody = z.infer<typeof createCampaignBody>;

export const patchCampaignBody = z
  .object({
    name: z.string().trim().min(3).max(120).optional(),
    channels: z.array(messageChannel).min(1).max(2).optional(),
    segment: segmentDefSchema.optional(),
  })
  .strict();
export type PatchCampaignBody = z.infer<typeof patchCampaignBody>;

const waTemplateName = z.string().regex(/^[a-z0-9_]{1,512}$/, "nombre de plantilla en minúsculas, números y _");
const waTemplateLanguage = z.string().min(2).max(10);

export const messageBody = z
  .object({
    subject: z.string().max(200).optional(),
    body: z.string().min(1).max(8000),
    waTemplateName: waTemplateName.optional(),
    waTemplateLanguage: waTemplateLanguage.optional(),
  })
  .strict();
export type MessageBody = z.infer<typeof messageBody>;

export const previewBody = z.object({ at: datetime.optional() }).strict();
export type PreviewBody = z.infer<typeof previewBody>;

export const scheduleBody = z.object({ at: datetime }).strict();
export type ScheduleBody = z.infer<typeof scheduleBody>;

export const stepBody = z
  .object({
    delayHours: z.number().int().min(1).max(720),
    channel: z.enum(["whatsapp", "email", "preferido"]),
    subject: z.string().max(200).optional(),
    body: z.string().min(1).max(1000),
    /** the e-mail text of the step when it differs from the WhatsApp one (the seeded steps have both) */
    emailBody: z.string().min(1).max(8000).optional(),
    waTemplateName: waTemplateName.optional(),
    waTemplateLanguage: waTemplateLanguage.optional(),
  })
  .strict();
export type StepBody = z.infer<typeof stepBody>;

export const stopBody = z.object({ reason: z.enum(["manual", "respondio"]).default("manual") }).strict();
export type StopBody = z.infer<typeof stopBody>;

export const contactPointsQuery = z
  .object({
    q: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();
export type ContactPointsQuery = z.infer<typeof contactPointsQuery>;

/** Evidence length is checked by the service (400 evidencia_requerida with the Spanish text). */
export const optInBody = z.object({ evidence: z.string().max(500).optional() }).strict();
export type OptInBody = z.infer<typeof optInBody>;

export const optOutBody = z.object({ evidence: z.string().max(500).optional() }).strict();
export type OptOutBody = z.infer<typeof optOutBody>;

export const attributionQuery = z
  .object({
    model: z.enum(["primer", "ultimo"]).default("primer"),
    by: z.enum(["canal", "fuente", "campana"]).default("canal"),
    from: day.optional(),
    to: day.optional(),
  })
  .strict();
export type AttributionQueryDto = z.infer<typeof attributionQuery>;

export const devRunBody = z.object({ at: datetime.optional() }).strict();
export type DevRunBody = z.infer<typeof devRunBody>;

export const fixtureBody = z.object({ channel: messageChannel, address: z.string().min(3).max(200) }).strict();
export type FixtureBody = z.infer<typeof fixtureBody>;

export const devOutboxQuery = z
  .object({
    subject: z.string().min(1).max(120).optional(),
    since: datetime.optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();
export type DevOutboxQuery = z.infer<typeof devOutboxQuery>;

export const UUID_PARAM = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A CSV download (`content-disposition: attachment`, UTF-8). */
export function csvFile(body: string, filename: string): StreamableFile {
  const buffer = Buffer.from(body, "utf8");
  return new StreamableFile(buffer, { type: "text/csv; charset=utf-8", disposition: `attachment; filename="${filename}"`, length: buffer.length });
}
