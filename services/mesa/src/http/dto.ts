import { z } from "zod";

import { calendarConfigSchema } from "../domain/agenda.js";

export const rangeQuery = z
  .object({
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
  })
  .strict();

export const blockBody = z
  .object({
    from: z.coerce.date(),
    to: z.coerce.date(),
    note: z.string().trim().max(200).optional(),
  })
  .strict()
  .refine((b) => b.to > b.from, { message: "to must be after from", path: ["to"] });
export type BlockBody = z.infer<typeof blockBody>;

export const unblockBody = z.object({ ids: z.array(z.string().uuid()).min(1).max(200) }).strict();

export const calendarBody = calendarConfigSchema.strict();
