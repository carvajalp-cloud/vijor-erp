export const dynamic = "force-dynamic";

/** Phase O3 — round-trip probe of the connection test. */
export function GET() {
  return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
}