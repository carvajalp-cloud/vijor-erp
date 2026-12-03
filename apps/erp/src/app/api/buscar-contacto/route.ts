import { tryApi } from "@/lib/api";
import { type AccountRow, type ContactMatch, type LeadRow, searchContacts } from "@/lib/contact-search";

interface AccountDetail { contacts?: { name: string; phone: string | null; email: string | null }[] }

/**
 * "Nuevo lead" autocomplete: `GET /api/buscar-contacto?q=` with the user's session (the middleware sends anyone
 * without one to the login). Reads the customers (clientes) and the latest leads (ventas) with the user's token; a
 * module that is down just gives no suggestions from it.
 */
export async function GET(req: Request): Promise<Response> {
  const q = new URL(req.url).searchParams.get("q")?.slice(0, 80) ?? "";
  if (q.trim().length < 2) return Response.json([]);
  const [accounts, leads] = await Promise.all([
    tryApi<AccountRow[]>("clientes", "/accounts", []),
    tryApi<LeadRow[]>("ventas", "/leads?limit=200", []),
  ]);
  const matches = searchContacts(q, accounts, leads, 8);
  // a customer's main contact (name, phone, email) is on its detail, not on the list: only for the few offered
  const filled: ContactMatch[] = await Promise.all(
    matches.map(async (m) => {
      if (m.kind !== "cliente") return m;
      const d = await tryApi<AccountDetail | null>("clientes", `/accounts/${m.id}`, null);
      const c = d?.contacts?.[0];
      if (!c) return m;
      return { ...m, name: c.name || m.name, phone: c.phone || m.phone, email: c.email || m.email };
    }),
  );
  return Response.json(filled, { headers: { "cache-control": "no-store" } });
}
