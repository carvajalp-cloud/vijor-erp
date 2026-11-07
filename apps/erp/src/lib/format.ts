const TZ = "America/Panama";
const dt = new Intl.DateTimeFormat("es-PA", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const d = new Intl.DateTimeFormat("es-PA", { timeZone: TZ, day: "2-digit", month: "short", year: "numeric" });
const hm = new Intl.DateTimeFormat("es-PA", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
const dayHm = new Intl.DateTimeFormat("es-PA", { timeZone: TZ, weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const dayKey = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });

export function money(amount: string | number | null | undefined): string {
  if (amount === null || amount === undefined || amount === "") return "—";
  return `$${Number(amount).toLocaleString("es-PA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
export function dateTime(iso: string | Date | null | undefined): string {
  return iso ? dt.format(new Date(iso)) : "—";
}
export function date(iso: string | Date | null | undefined): string {
  return iso ? d.format(new Date(iso)) : "—";
}
/** Panamá time of day; with the weekday and date when the instant is not today (Panamá). */
export function shortTime(iso: string | Date | null | undefined, now: Date = new Date()): string {
  if (!iso) return "—";
  const at = new Date(iso);
  return dayKey.format(at) === dayKey.format(now) ? hm.format(at) : dayHm.format(at);
}

export const STAGES: Record<string, string> = { nuevo: "Nuevo", visita: "Visita", cotizado: "Cotizado", contrato: "Contrato", ganado: "Ganado", perdido: "Perdido" };
export const QUOTE_STATUS: Record<string, string> = { borrador: "Borrador", enviada: "Enviada", aceptada: "Aceptada", vencida: "Vencida", rechazada: "Rechazada", anulada: "Anulada" };
/** A1 (§3.4): plan quotes and the automatic one-time quotes of billable extra visits. */
export const QUOTE_KIND: Record<string, string> = { plan: "Plan", visita_extra: "Visita adicional" };
export const CONTRACT_STATUS: Record<string, string> = { borrador: "Borrador", enviado: "Enviado para firma", firmado: "Firmado", anulado: "Anulado", activo: "Activo", por_vencer: "Por vencer", renovado: "Renovado", cancelado: "Cancelado" };
export const MSG_STATUS: Record<string, string> = { queued: "En cola", sent: "Enviado", delivered: "Entregado", read: "Leído", failed: "Falló", received: "Recibido" };

// ── Phase 3: help desk and monitoring (CONTRACT §9.2) ───────────────────────
export const TICKET_STATUS: Record<string, string> = { nuevo: "Nuevo", asignado: "Asignado", en_proceso: "En proceso", esperando_cliente: "Esperando al cliente", en_sitio: "En sitio", resuelto: "Resuelto", cerrado: "Cerrado" };
export const TICKET_KIND: Record<string, string> = { incidente: "Incidente", solicitud: "Solicitud", mantenimiento: "Mantenimiento", alerta_rmm: "Alerta de monitoreo", enlace: "Internet caído", incidente_seguridad: "Incidente de seguridad" };
/** The kinds staff may pick in "Corregir clasificación": a security incident is only set by "Confirmar incidente de seguridad" (A1). */
export const MANUAL_TICKET_KINDS: readonly string[] = Object.keys(TICKET_KIND).filter((k) => k !== "incidente_seguridad");

// ── A1: extra visits, security incidents, signatures (CONTRACT A1 §5.8) ─────
export const EXTRA_QUOTE_STATUS: Record<string, string> = {
  pendiente: "Visita extra: sin cotizar",
  enviada: "Visita extra: cotización enviada",
  aceptada: "Visita extra: aceptada",
  rechazada: "Visita extra: rechazada",
  anulada: "Visita extra: anulada",
};
/** Pill label of a billable extra visit: its quote status, plus the quote number once there is one. */
export function extraQuoteLabel(q: { status: string; number: string | null } | null | undefined): string {
  const label = EXTRA_QUOTE_STATUS[q?.status ?? "pendiente"] ?? EXTRA_QUOTE_STATUS["pendiente"] ?? "";
  return q?.number ? `${label} · ${q.number}` : label;
}
export const DETECTED_BY: Record<string, string> = { cliente: "El cliente", personal: "Nuestro personal", pista: "Mensaje del cliente (pista automática)", monitoreo: "Monitoreo" };
export const PERSONAL_DATA: Record<string, string> = { por_determinar: "Aún no se sabe", si: "Sí", no: "No" };
export const SECURITY_STAGE: Record<string, string> = {
  confirmado: "Aviso inmediato al cliente",
  recordatorio_24h: "Recordatorio de 24 h",
  recordatorio_48h: "Recordatorio de 48 h",
  alerta_66h: "Alerta interna de 66 h",
  vencido: "Aviso de plazo vencido",
};
const hoursText = (h: number | null): string => `quedan ${Math.max(0, Math.floor(h ?? 0))} h`;
/** The 72-hour pill of the ticket detail: "En plazo · quedan N h", "Por vencer · quedan N h", "Plazo vencido", "Cerrado". */
export function securityDisplayLabel(display: string, hoursLeft: number | null): string {
  switch (display) {
    case "en_plazo":
      return `En plazo · ${hoursText(hoursLeft)}`;
    case "por_vencer":
      return `Por vencer · ${hoursText(hoursLeft)}`;
    case "vencido":
      return "Plazo vencido";
    default:
      return "Cerrado";
  }
}
/** The queue's SLA-cell pill: "72 h: quedan N h" or "Plazo vencido" (none once the follow-up is closed). */
export function securityListLabel(display: string, hoursLeft: number | null): string | null {
  if (display === "cerrado") return null;
  return display === "vencido" ? "Plazo vencido" : `72 h: ${hoursText(hoursLeft)}`;
}
export const SIGNER_ID_TYPE: Record<string, string> = { cedula: "Cédula", pasaporte: "Pasaporte", ruc: "RUC" };
export const BREACH_KIND: Record<string, string> = { respuesta: "Respuesta remota", sitio: "Atención en sitio" };
export const ADDON_BILLING: Record<string, string> = { mensual: "Mensual", unico: "Único" };

/** A threshold in minutes as people say it: "6 horas", "1 hora", "90 min". */
export function hoursLabel(min: number): string {
  if (min % 60 !== 0) return minutesLabel(min);
  const h = min / 60;
  return h === 1 ? "1 hora" : `${h} horas`;
}

/** The `datetime-local` value (Panamá wall-clock time, UTC-5 all year) of an instant. */
export function panamaInputValue(iso: string | Date | null | undefined): string {
  if (!iso) return "";
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  return new Date(at.getTime() - 5 * 3_600_000).toISOString().slice(0, 16);
}
export const TICKET_CHANNEL: Record<string, string> = { whatsapp: "WhatsApp", email: "Correo", portal: "Portal", rmm: "Monitoreo de equipos", manual: "Manual", monitor: "Monitoreo de enlace" };
export const PRIORITY: Record<string, string> = { baja: "Baja", media: "Media", alta: "Alta", critica: "Crítica" };
export const SLA_STATE: Record<string, string> = { exento: "Sin SLA", en_curso: "En plazo", en_riesgo: "En riesgo", pausado: "Pausado", cumplido: "Cumplido", incumplido: "Incumplido" };
export const VISIT_STATUS: Record<string, string> = { confirmada: "Confirmada", en_camino: "En camino", en_sitio: "En sitio", hecha: "Hecha", no_show: "Cliente ausente", cancelada: "Cancelada" };
export const VISIT_KIND: Record<string, string> = { preventa: "Visita sin costo", soporte: "Soporte en sitio", preventiva: "Preventiva" };
export const ALERT_SEVERITY: Record<string, string> = { critical: "Crítica", warning: "Advertencia", info: "Informativa" };
export const LINK_STATE: Record<string, string> = { up: "En línea", down: "Caído", unknown: "Sin datos" };
export const EQUIPMENT_TYPE: Record<string, string> = { computadora: "Computadora", laptop: "Laptop", servidor: "Servidor", router: "Router", switch: "Switch", ap: "Punto de acceso", impresora: "Impresora", ups: "UPS", camara: "Cámara", otro: "Otro" };
export const EQUIPMENT_STATUS: Record<string, string> = { activo: "Activo", retirado: "Retirado", desconocido: "Desconocido" };
export const RESOLUTION: Record<string, string> = { resuelto_remoto: "Resuelto de forma remota", resuelto_en_sitio: "Resuelto en sitio", sin_respuesta_cliente: "Sin respuesta del cliente", duplicado: "Duplicado", no_procede: "No procede", alerta_resuelta: "Alerta resuelta", recuperado: "Enlace recuperado", mantenimiento_realizado: "Mantenimiento realizado" };

/** Open ticket = status in this list (CONTRACT §0). */
export const OPEN_TICKET_STATUSES: readonly string[] = ["nuevo", "asignado", "en_proceso", "esperando_cliente", "en_sitio"];

/** Business minutes as computed by mesa: "45 min hábiles", "1 h 05 min hábiles"; "—" when null. */
export function businessMinutes(min: number | null): string {
  if (min === null || !Number.isFinite(min)) return "—";
  const m = Math.max(0, Math.round(min));
  if (m < 60) return `${m} min hábiles`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min hábiles`;
}

/** Plain (calendar) minutes, e.g. a link downtime: "45 min", "2 h 05 min"; "—" when absent. */
export function minutesLabel(min: number | null | undefined): string {
  if (min === null || min === undefined || !Number.isFinite(min)) return "—";
  const m = Math.max(0, Math.round(min));
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
}

// Calendar days and months carry no time zone: format them as UTC so "2027-12-25" never shows as the 24th.
const dayLong = new Intl.DateTimeFormat("es-PA", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" });
const monthLong = new Intl.DateTimeFormat("es-PA", { timeZone: "UTC", month: "long", year: "numeric" });

/** A calendar day `YYYY-MM-DD`: "25 de diciembre de 2027". */
export function dayLabel(day: string | null | undefined): string {
  if (!day) return "—";
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? dayLong.format(new Date(`${day}T12:00:00Z`)) : day;
}

/** A period `YYYY-MM`: "noviembre de 2026". */
export function periodLabel(period: string | null | undefined): string {
  if (!period) return "—";
  return /^\d{4}-\d{2}$/.test(period) ? monthLong.format(new Date(`${period}-15T12:00:00Z`)) : period;
}

const PANAMA_OFFSET_MS = 5 * 3_600_000; // Panamá is UTC-5 all year (CONTRACT §0)

/** Panamá calendar month `YYYY-MM` of an instant, moved `offset` months (-1 = the previous month). */
export function panamaPeriod(at: Date = new Date(), offset = 0): string {
  const local = new Date(at.getTime() - PANAMA_OFFSET_MS);
  const first = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + offset, 1));
  return `${first.getUTCFullYear()}-${String(first.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** First instant (00:00 Panamá) of a period `YYYY-MM`. */
export function panamaPeriodStart(period: string): Date {
  return new Date(`${period}-01T00:00:00-05:00`);
}

/** 00:00 Panamá of the Panamá calendar day of an instant (today by default). */
export function panamaDayStart(at: Date = new Date()): Date {
  return new Date(`${dayKey.format(at)}T00:00:00-05:00`);
}

export const ALERT_KIND: Record<string, string> = { availability: "Sin conexión", check: "Chequeo fallido", task: "Tarea fallida", custom: "Otra" };
export const EQUIPMENT_SOURCE: Record<string, string> = { manual: "Registro manual", rmm: "Monitoreo (RMM)" };
export const MONITORING_TYPE: Record<string, string> = { server: "Servidor", workstation: "Estación de trabajo" };
