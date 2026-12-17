/**
 * Phase 8 — outbound prospecting rules (manual de los 90 días): the company/contact card, the prospecting funnel
 * inside the open stages, activities with their next step, the CSV import and the weekly scorecard. Pure, no I/O.
 */
import { isValidEmail, normalizePhone } from "./lead.js";

/** Manual "Etapas del negocio" 1–7. `ganado`/`perdido` stay the lead `stage` (event contract unchanged). */
export const FUNNEL_STEPS = ["por_contactar", "en_secuencia", "conversacion", "diagnostico_agendado", "diagnostico_hecho", "escaneo_gratis", "propuesta_enviada", "negociacion"] as const;
export type FunnelStep = (typeof FUNNEL_STEPS)[number];

export const PRIORITIES = [1, 2, 3] as const;
export const PROSPECT_SOURCES = ["linkedin", "google_alertas", "directorio", "referido", "evento", "licitacion", "base_propia", "web", "otro"] as const;
export type ProspectSource = (typeof PROSPECT_SOURCES)[number];

export const ACTIVITY_KINDS = ["llamada", "whatsapp", "correo", "linkedin", "reunion", "visita", "tarea"] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

export const ACTIVITY_OUTCOMES = ["no_contesto", "buzon", "numero_errado", "contesto", "interesado", "no_interesado", "reunion_agendada", "diagnostico_hecho", "propuesta_enviada", "negociacion"] as const;
export type ActivityOutcome = (typeof ACTIVITY_OUTCOMES)[number];

const TOUCHES: ReadonlySet<ActivityKind> = new Set(["llamada", "whatsapp", "correo", "linkedin", "reunion", "visita"]);

/** The funnel only moves forward: a touch puts the prospect "en secuencia", an answer opens a conversation, and so on. */
export function funnelAfter(current: FunnelStep | null | undefined, kind: ActivityKind, outcome: ActivityOutcome | null | undefined): FunnelStep | null {
  let target: FunnelStep | null = null;
  if (TOUCHES.has(kind)) target = "en_secuencia";
  switch (outcome) {
    case "contesto":
    case "interesado":
      target = "conversacion";
      break;
    case "reunion_agendada":
      target = "diagnostico_agendado";
      break;
    case "diagnostico_hecho":
      target = "diagnostico_hecho";
      break;
    case "propuesta_enviada":
      target = "propuesta_enviada";
      break;
    case "negociacion":
      target = "negociacion";
      break;
    default:
      break;
  }
  if (!target) return current ?? null;
  if (!current) return target;
  return FUNNEL_STEPS.indexOf(target) > FUNNEL_STEPS.indexOf(current) ? target : current;
}

/** Manual "Prioridad": 1 = signal in the last 90 days and (>3 sites or >100 employees); 2 = fits without signal; 3 = partial fit. */
export function suggestPriority(p: { signalAt?: Date | null | undefined; sites?: number | null | undefined; employees?: number | null | undefined; fits: boolean }, now: Date): 1 | 2 | 3 {
  if (!p.fits) return 3;
  const recent = !!p.signalAt && now.getTime() - p.signalAt.getTime() <= 90 * DAY_MS && p.signalAt.getTime() <= now.getTime();
  const big = (p.sites ?? 0) > 3 || (p.employees ?? 0) > 100;
  return recent && big ? 1 : 2;
}

// ── time (Panamá is UTC−5 all year, no DST) ────────────────────────────────────
export const DAY_MS = 86_400_000;
const PANAMA_OFFSET_MS = -5 * 3_600_000;

/** Midnight in Panamá of the day `d` falls in, as a UTC instant. */
export function panamaDayStart(d: Date): Date {
  const local = d.getTime() + PANAMA_OFFSET_MS;
  return new Date(Math.floor(local / DAY_MS) * DAY_MS - PANAMA_OFFSET_MS);
}

/** Monday 00:00 Panamá of the week containing `d`, and the next Monday. */
export function weekBounds(d: Date): { from: Date; to: Date } {
  const day = panamaDayStart(d);
  const weekday = new Date(day.getTime() + PANAMA_OFFSET_MS).getUTCDay(); // 0 = Sunday
  const back = (weekday + 6) % 7;
  const from = new Date(day.getTime() - back * DAY_MS);
  return { from, to: new Date(from.getTime() + 7 * DAY_MS) };
}

/** `days` after `from`, at 9:00 Panamá: when automatic follow-up tasks fall due. */
export function dueInDays(from: Date, days: number): Date {
  return new Date(panamaDayStart(from).getTime() + days * DAY_MS + 9 * 3_600_000);
}

export type PendingBucket = "vencida" | "hoy" | "manana" | "proxima";

export function pendingBucket(dueAt: Date, now: Date): PendingBucket {
  const today = panamaDayStart(now).getTime();
  const t = dueAt.getTime();
  if (t < today) return "vencida";
  if (t < today + DAY_MS) return "hoy";
  if (t < today + 2 * DAY_MS) return "manana";
  return "proxima";
}

/** Automatic tasks the manual asks for: referral call 30 days after a win (G9), retry 90 days after "perdido – no responde". */
export const FOLLOW_UP_WON_DAYS = 30;
export const RETRY_LOST_DAYS = 90;
export const NO_RESPONSE_REASON = "no_responde";

export const LOST_REASONS = ["precio", "ya_tiene_proveedor", "no_responde", "no_es_el_momento", "spam", "otro"] as const;
/** "perdido – spam": the lead is closed and new e-mail from that address no longer opens a lead. */
export const SPAM_REASON = "spam";

/** Whether a stored lost reason (`code` or `code: detail`) is spam. */
export function isSpamReason(lostReason: string | null | undefined): boolean {
  const r = (lostReason ?? "").trim().toLowerCase();
  return r === SPAM_REASON || r.startsWith(`${SPAM_REASON}:`);
}

// ── CSV import ────────────────────────────────────────────────────────────────

/** RFC 4180 parser; the delimiter is `,` or `;` (Excel in Spanish saves with `;`), picked from the header line. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, "");
  const firstLine = src.split(/\r?\n/, 1)[0] ?? "";
  const delim = (firstLine.match(/;/g) ?? []).length > (firstLine.match(/,/g) ?? []).length ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
      continue;
    }
    if (c === '"' && field === "") quoted = true;
    else if (c === delim) {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  // keep blank rows in the middle so row numbers match the spreadsheet; drop the trailing ones
  while (rows.length > 0 && rows[rows.length - 1]!.every((f) => f.trim() === "")) rows.pop();
  return rows;
}

const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Header aliases (Spanish and English, accents and case ignored) → field. The first match wins. */
const HEADERS: Record<string, string[]> = {
  company: ["empresa", "company", "razon social", "nombre empresa", "cliente"],
  contactName: ["contacto", "nombre", "nombre contacto", "decisor", "name", "contact"],
  contactRole: ["cargo", "puesto", "title", "role", "cargo contacto"],
  phone: ["telefono", "celular", "tel", "phone", "movil", "whatsapp"],
  email: ["correo", "email", "e mail", "correo electronico", "mail"],
  ruc: ["ruc"],
  sector: ["rubro", "sector", "industria", "industry"],
  employees: ["empleados", "colaboradores", "employees", "tamano", "tamano empleados"],
  sites: ["sedes", "sucursales", "sites", "locales"],
  province: ["provincia", "ciudad", "ubicacion", "zona", "city"],
  linkedinUrl: ["linkedin", "perfil linkedin", "linkedin url"],
  website: ["web", "sitio", "sitio web", "website", "pagina"],
  signal: ["senal", "signal", "motivo", "gancho", "razon para llamar"],
  prospectSource: ["fuente", "origen", "source"],
  priority: ["prioridad", "priority"],
  notes: ["notas", "nota", "comentarios", "observaciones", "notes"],
  estimatedValue: ["valor", "valor estimado", "monto", "valor mensual"],
};

export interface ProspectRow {
  line: number;
  company: string | undefined;
  contactName: string;
  contactRole: string | undefined;
  phone: string | undefined;
  email: string | undefined;
  ruc: string | undefined;
  sector: string | undefined;
  employees: number | undefined;
  sites: number | undefined;
  province: string | undefined;
  linkedinUrl: string | undefined;
  website: string | undefined;
  signal: string | undefined;
  prospectSource: ProspectSource;
  priority: 1 | 2 | 3 | undefined;
  notes: string | undefined;
  estimatedValue: string | undefined;
}

export interface ImportIssue {
  line: number;
  message: string;
}

export const MAX_IMPORT_ROWS = 1000;

function sourceOf(raw: string | undefined): ProspectSource {
  if (!raw) return "base_propia";
  const f = fold(raw).replace(/ /g, "_");
  if ((PROSPECT_SOURCES as readonly string[]).includes(f)) return f as ProspectSource;
  if (f.includes("linkedin")) return "linkedin";
  if (f.includes("alerta") || f.includes("google")) return "google_alertas";
  if (f.includes("referid")) return "referido";
  if (f.includes("evento") || f.includes("feria")) return "evento";
  if (f.includes("licitac") || f.includes("panamacompra")) return "licitacion";
  if (f.includes("directorio") || f.includes("camara") || f.includes("apede")) return "directorio";
  return "otro";
}

const intOf = (raw: string | undefined): number | undefined => {
  if (!raw) return undefined;
  const m = /\d[\d.,]*/.exec(raw.replace(/\s/g, ""));
  if (!m) return undefined;
  const n = Number(m[0].replace(/[.,]/g, ""));
  return Number.isFinite(n) && n >= 0 && n < 10_000_000 ? n : undefined;
};

function moneyOf(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/[^\d.,-]/g, "");
  if (!cleaned) return undefined;
  // "1.250,50" (es) or "1,250.50" (en): the last separator is the decimal one when followed by 1–2 digits
  const m = /^(.*?)[.,](\d{1,2})$/.exec(cleaned);
  const whole = (m ? m[1]! : cleaned).replace(/[.,]/g, "");
  const value = m ? `${whole}.${m[2]}` : whole;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && n < 10_000_000_000 ? n.toFixed(2) : undefined;
}

function urlOf(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const t = raw.trim();
  if (!/^[\w.-]+\.[a-z]{2,}(\/.*)?$/i.test(t.replace(/^https?:\/\//i, ""))) return undefined;
  return /^https?:\/\//i.test(t) ? t : `https://${t}`;
}

/** Turns the parsed CSV into prospect rows. A row needs a name (contact or company) and one way to reach someone. */
export function mapProspectRows(rows: string[][]): { rows: ProspectRow[]; issues: ImportIssue[] } {
  const issues: ImportIssue[] = [];
  if (rows.length === 0) return { rows: [], issues: [{ line: 1, message: "El archivo está vacío." }] };
  const header = rows[0]!.map(fold);
  const col: Record<string, number> = {};
  for (const [field, aliases] of Object.entries(HEADERS)) {
    const idx = header.findIndex((h) => aliases.includes(h));
    if (idx >= 0) col[field] = idx;
  }
  if (col["company"] === undefined && col["contactName"] === undefined) {
    return { rows: [], issues: [{ line: 1, message: "Falta la columna «Empresa» o «Contacto» en la primera fila." }] };
  }
  const data = rows.slice(1);
  if (data.length > MAX_IMPORT_ROWS) issues.push({ line: MAX_IMPORT_ROWS + 2, message: `Se importan como máximo ${MAX_IMPORT_ROWS} filas por archivo; el resto se ignoró.` });
  const out: ProspectRow[] = [];
  data.slice(0, MAX_IMPORT_ROWS).forEach((r, i) => {
    const line = i + 2;
    if (r.every((f) => f.trim() === "")) return;
    const get = (f: string): string | undefined => {
      const idx = col[f];
      const v = idx === undefined ? undefined : r[idx]?.trim();
      return v ? v.slice(0, 500) : undefined;
    };
    const company = get("company")?.slice(0, 160);
    const contactName = (get("contactName") ?? company)?.slice(0, 120);
    if (!contactName || contactName.length < 2) {
      issues.push({ line, message: "Sin nombre de contacto ni de empresa." });
      return;
    }
    const rawPhone = get("phone");
    const phone = normalizePhone(rawPhone);
    const rawEmail = get("email")?.toLowerCase();
    const email = isValidEmail(rawEmail) ? rawEmail : undefined;
    const linkedinUrl = urlOf(get("linkedinUrl"));
    if (rawPhone && !phone) issues.push({ line, message: `Teléfono no válido («${rawPhone}»): se importó sin teléfono.` });
    if (rawEmail && !email) issues.push({ line, message: `Correo no válido («${rawEmail}»): se importó sin correo.` });
    if (!phone && !email && !linkedinUrl && !company) {
      issues.push({ line, message: "Sin teléfono, correo, LinkedIn ni empresa: no hay cómo contactarlo." });
      return;
    }
    const p = intOf(get("priority"));
    out.push({
      line,
      company,
      contactName,
      contactRole: get("contactRole")?.slice(0, 120),
      phone,
      email,
      ruc: get("ruc")?.slice(0, 40),
      sector: get("sector")?.slice(0, 80),
      employees: intOf(get("employees")),
      sites: intOf(get("sites")),
      province: get("province")?.slice(0, 80),
      linkedinUrl,
      website: urlOf(get("website")),
      signal: get("signal")?.slice(0, 300),
      prospectSource: sourceOf(get("prospectSource")),
      priority: p === 1 || p === 2 || p === 3 ? p : undefined,
      notes: get("notes")?.slice(0, 2000),
      estimatedValue: moneyOf(get("estimatedValue")),
    });
  });
  return { rows: out, issues };
}

/** Keys that identify the same prospect: phone, email, RUC and the folded company name. */
export function dedupeKeys(p: { phone?: string | null | undefined; email?: string | null | undefined; ruc?: string | null | undefined; company?: string | null | undefined }): string[] {
  const keys: string[] = [];
  if (p.phone) keys.push(`t:${p.phone}`);
  if (p.email) keys.push(`e:${p.email.toLowerCase()}`);
  if (p.ruc) keys.push(`r:${p.ruc.replace(/\s/g, "").toUpperCase()}`);
  if (p.company) {
    const c = fold(p.company).replace(/\b(s a|sa|inc|corp|corporacion|panama|de|del|la|el|y)\b/g, "").replace(/\s+/g, " ").trim();
    if (c.length >= 3) keys.push(`c:${c}`);
  }
  return keys;
}

// ── weekly scorecard ──────────────────────────────────────────────────────────

export const SCORE_METRICS = ["llamadas", "linkedin", "correos", "whatsapp", "conversaciones", "diagnosticos", "propuestas", "prospectos", "ganados"] as const;
export type ScoreMetric = (typeof SCORE_METRICS)[number];
export type Scores = Record<ScoreMetric, number>;

/**
 * Manual "El día fijo de cada persona", per week of 5 days: vendedora 30 llamadas + 20 LinkedIn + 15 correos a day;
 * supervisora 10 empresas nuevas a day; Pablo 6 contactos de alto nivel a day. Only what is set is compared.
 */
export const DEFAULT_WEEKLY_TARGETS: Record<string, Partial<Scores>> = {
  vendedora: { llamadas: 150, linkedin: 100, correos: 75, conversaciones: 15, diagnosticos: 3, propuestas: 2 },
  supervisora: { prospectos: 50 },
  direccion: { llamadas: 30 },
};

export interface ActivityFact {
  ownerId: string;
  ownerName: string | null;
  kind: ActivityKind;
  outcome: ActivityOutcome | null;
  doneAt: Date | null;
}

export interface LeadFact {
  createdBy?: string | null | undefined;
  createdByName?: string | null | undefined;
  wonAt?: Date | null | undefined;
  ownerId?: string | null | undefined;
}

export interface ScoreRow {
  ownerId: string;
  ownerName: string;
  scores: Scores;
}

const empty = (): Scores => Object.fromEntries(SCORE_METRICS.map((m) => [m, 0])) as Scores;

/** Counts the week per person: done activities by kind and outcome, prospects they created, leads won that they own. */
export function weeklyScores(activities: ActivityFact[], created: LeadFact[], won: LeadFact[], names: Record<string, string> = {}): ScoreRow[] {
  const rows = new Map<string, ScoreRow>();
  const row = (id: string, name?: string | null) => {
    let r = rows.get(id);
    if (!r) {
      r = { ownerId: id, ownerName: name ?? names[id] ?? id, scores: empty() };
      rows.set(id, r);
    } else if (name && r.ownerName === id) r.ownerName = name;
    return r;
  };
  for (const a of activities) {
    if (!a.doneAt) continue;
    const s = row(a.ownerId, a.ownerName).scores;
    if (a.kind === "llamada") s.llamadas++;
    else if (a.kind === "linkedin") s.linkedin++;
    else if (a.kind === "correo") s.correos++;
    else if (a.kind === "whatsapp") s.whatsapp++;
    if (a.outcome === "contesto" || a.outcome === "interesado") s.conversaciones++;
    if (a.outcome === "diagnostico_hecho") s.diagnosticos++;
    if (a.outcome === "propuesta_enviada") s.propuestas++;
  }
  for (const l of created) if (l.createdBy) row(l.createdBy, l.createdByName).scores.prospectos++;
  for (const l of won) if (l.ownerId) row(l.ownerId).scores.ganados++;
  return [...rows.values()].sort((a, b) => a.ownerName.localeCompare(b.ownerName, "es"));
}

/** Percent of the target reached (0–100+), or null when the target is not set for that metric. */
export function progress(scores: Scores, targets: Partial<Scores> | undefined): Partial<Record<ScoreMetric, number>> {
  const out: Partial<Record<ScoreMetric, number>> = {};
  if (!targets) return out;
  for (const m of SCORE_METRICS) {
    const t = targets[m];
    if (t && t > 0) out[m] = Math.round((scores[m] / t) * 100);
  }
  return out;
}

/** Phase 14: a scan report moves an open lead to «escaneo_gratis», never backwards. */
export function stepAfterScan(current: FunnelStep | null | undefined): FunnelStep {
  if (!current) return "escaneo_gratis";
  return FUNNEL_STEPS.indexOf(current) < FUNNEL_STEPS.indexOf("escaneo_gratis") ? "escaneo_gratis" : current;
}
