/**
 * "Nuevo lead" autocomplete: while the name or the company is typed, the ERP looks the person up among the existing
 * customers (clientes) and leads (ventas) and offers to fill the form with their data. Pure helpers, the HTTP side is
 * `app/api/buscar-contacto/route.ts`.
 */

export interface AccountRow {
  id: string;
  company: string;
  legalRepresentative?: string | null;
  billingEmail: string;
  whatsapp: string;
  status: string;
}

export interface LeadRow {
  id: string;
  company: string | null;
  contactName: string;
  phone: string | null;
  email: string | null;
  need: string;
  stage: string;
  accountId: string | null;
  details?: { users?: unknown } | null;
  createdAt: string;
}

export interface ContactMatch {
  kind: "cliente" | "lead";
  id: string;
  company: string;
  name: string;
  phone: string;
  email: string;
  need?: string;
  users?: number;
  status: string;
}

/** Lower case, no accents, no punctuation: "José Pérez, S.A." and "jose perez sa" match each other. */
export function normalize(s: string | null | undefined): string {
  return (s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9@ ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const digits = (s: string | null | undefined): string => (s ?? "").replace(/\D+/g, "");

/** 0 = no match; higher is better: the start of the name beats the start of a word, which beats anywhere. */
function score(q: string, qDigits: string, fields: (string | null | undefined)[], phones: (string | null | undefined)[]): number {
  let best = 0;
  for (const f of fields) {
    const n = normalize(f);
    if (!n) continue;
    if (n.startsWith(q)) best = Math.max(best, 3);
    else if (n.includes(` ${q}`)) best = Math.max(best, 2);
    else if (n.includes(q)) best = Math.max(best, 1);
  }
  if (qDigits.length >= 4 && phones.some((p) => digits(p).includes(qDigits))) best = Math.max(best, 2);
  return best;
}

/**
 * Customers first (they are who we already serve), then open leads; a lead that already became a customer is not
 * offered twice. The route fills in the main contact of each customer offered.
 */
export function searchContacts(
  query: string,
  accounts: AccountRow[],
  leads: LeadRow[],
  limit = 8,
): ContactMatch[] {
  const q = normalize(query);
  if (q.length < 2) return [];
  const qDigits = digits(query);
  const accountIds = new Set(accounts.map((a) => a.id));

  const fromAccounts = accounts
    .map((a) => ({ a, s: score(q, qDigits, [a.company, a.legalRepresentative, a.billingEmail], [a.whatsapp]) }))
    .filter((x) => x.s > 0)
    .sort((x, y) => y.s - x.s || x.a.company.localeCompare(y.a.company, "es"))
    .map<ContactMatch>(({ a }) => ({
      kind: "cliente",
      id: a.id,
      company: a.company,
      name: a.legalRepresentative ?? "",
      phone: a.whatsapp,
      email: a.billingEmail,
      status: a.status,
    }));

  const seen = new Set<string>();
  const fromLeads = leads
    .filter((l) => !(l.accountId && accountIds.has(l.accountId)))
    .map((l) => ({ l, s: score(q, qDigits, [l.contactName, l.company, l.email], [l.phone]) }))
    .filter((x) => x.s > 0)
    .sort((x, y) => y.s - x.s || y.l.createdAt.localeCompare(x.l.createdAt))
    // the same person may have written several times: offer the newest lead only
    .filter(({ l }) => {
      const key = `${normalize(l.contactName)}|${normalize(l.company)}|${digits(l.phone)}|${normalize(l.email)}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map<ContactMatch>(({ l }) => {
      const users = Number(l.details?.users);
      return {
        kind: "lead",
        id: l.id,
        company: l.company ?? "",
        name: l.contactName,
        phone: l.phone ?? "",
        email: l.email ?? "",
        need: l.need,
        ...(Number.isInteger(users) && users > 0 ? { users } : {}),
        status: l.stage,
      };
    });

  return [...fromAccounts, ...fromLeads].slice(0, limit);
}
