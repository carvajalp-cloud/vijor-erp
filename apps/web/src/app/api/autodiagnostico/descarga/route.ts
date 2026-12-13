import { DOWNLOAD_MAX, byteStream, clampBytes } from "@/lib/diag-relay";

export const dynamic = "force-dynamic";

/** Phase O3 — download sample of the connection test: `?bytes=` incompressible bytes (≤ 25 MB), never cached. */
export function GET(req: Request) {
  const total = clampBytes(new URL(req.url).searchParams.get("bytes"), DOWNLOAD_MAX);
  return new Response(byteStream(total), {
    status: 200,
    headers: { "content-type": "application/octet-stream", "content-length": String(total), "cache-control": "no-store", "content-encoding": "identity" },
  });
}