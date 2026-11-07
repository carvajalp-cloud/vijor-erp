import { PayloadTooLargeException } from "@nestjs/common";

/**
 * The request stream of a non-JSON body. Nest registers only the JSON/urlencoded parsers, so an
 * `image/*` body arrives untouched (CONTRACT §4.3). Typed structurally: mesa has no
 * `@types/express` (C15, no new dependency).
 */
export type RawBodySource = AsyncIterable<Buffer | string>;

export async function readRawBody(req: RawBodySource, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const b = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    size += b.length;
    if (size > maxBytes) {
      const limit = `máximo ${Math.max(1, Math.round(maxBytes / 1_048_576))} MB`;
      throw new PayloadTooLargeException({
        message: "foto demasiado grande",
        errors: [{ path: "", code: "payload_too_large", message: limit }],
      });
    }
    chunks.push(b);
  }
  return Buffer.concat(chunks);
}
