import { UPLOAD_MAX } from "@/lib/diag-relay";

export const dynamic = "force-dynamic";

/** Phase O3 — upload sample of the connection test: reads and discards the body (≤ 10 MB), answers how much arrived. */
export async function POST(req: Request) {
  if (Number(req.headers.get("content-length") ?? "0") > UPLOAD_MAX) return new Response(null, { status: 413 });
  let bytes = 0;
  const reader = req.body?.getReader();
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > UPLOAD_MAX) {
        await reader.cancel();
        return new Response(null, { status: 413 });
      }
    }
  }
  return Response.json({ bytes }, { headers: { "cache-control": "no-store" } });
}