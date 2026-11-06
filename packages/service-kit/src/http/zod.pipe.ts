import { BadRequestException, type PipeTransform } from "@nestjs/common";
import type { ZodTypeAny, z } from "zod";

/** `@Body(new ZodValidationPipe(schema)) body: z.infer<typeof schema>` — every input is validated (brief §3). */
export class ZodValidationPipe<T extends ZodTypeAny> implements PipeTransform<unknown, z.infer<T>> {
  constructor(private readonly schema: T) {}

  transform(value: unknown): z.infer<T> {
    const result = this.schema.safeParse(value);
    if (result.success) return result.data as z.infer<T>;
    throw new BadRequestException({
      message: "validation failed",
      errors: result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message, code: i.code })),
    });
  }
}
