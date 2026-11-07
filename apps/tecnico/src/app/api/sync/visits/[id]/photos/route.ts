import type { NextResponse } from "next/server";

import { accessToken, apiRaw, forward } from "@/lib/api";
import { PHOTO_MAX_BYTES, PHOTO_TYPES, isId, photoQuery } from "@/lib/ops";
import { invalidData, invalidId, problem, sessionExpired } from "@/lib/problem";
import { t } from "@/lib/t";

/**
 * POST /api/sync/visits/[id]/photos?clientEventId&at (CONTRACT §10.3) → mesa `POST /visits/:id/photos?…` with the
 * raw image as the body (`image/jpeg|png|webp`). Over 5 MiB is refused here with 413 before mesa sees it.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function tooLarge(): NextResponse {
  return problem(413, "foto demasiado grande", [{ path: "", code: "payload_too_large", message: t.errors.payload_too_large }]);
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const token = await accessToken();
  if (!token) return sessionExpired();
  const { id } = await ctx.params;
  if (!isId(id)) return invalidId();
  const query = photoQuery.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!query.success) return invalidData(query.error.issues);
  const contentType = (req.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (!PHOTO_TYPES.includes(contentType)) {
    return problem(415, "formato no admitido", [{ path: "", code: "unsupported_media_type", message: t.errors.unsupported_media_type }]);
  }
  if (Number(req.headers.get("content-length") ?? 0) > PHOTO_MAX_BYTES) return tooLarge();
  const body = await req.arrayBuffer();
  if (body.byteLength > PHOTO_MAX_BYTES) return tooLarge();
  if (body.byteLength === 0) return invalidData([]);
  const qs = new URLSearchParams({ clientEventId: query.data.clientEventId });
  if (query.data.at) qs.set("at", query.data.at);
  return forward("photo", () => apiRaw(`/visits/${id}/photos?${qs.toString()}`, { body, contentType, accessToken: token }));
}
