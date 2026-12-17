const TZ = "America/Panama";
const dt = new Intl.DateTimeFormat("es-PA", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const d = new Intl.DateTimeFormat("es-PA", { timeZone: TZ, day: "2-digit", month: "short", year: "numeric" });
const hm = new Intl.DateTimeFormat("es-PA", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
const dayHm = new Intl.DateTimeFormat("es-PA", { timeZone: TZ, weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const dayKey = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });

/** Display only (no arithmetic): a decimal string, a number or an event-style `{ amount, currency }` (Phase 4 §17 B2). */
export function money(amount: string | number | { amount: string } | null | undefined): string {
  const v = typeof amount === "object" && amount !== null ? amount.amount : amount;
  if (v === null || v === undefined || v === "") return "—";
  return `$${Number(v).toLocaleString("es-PA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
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

export const STAGES: Record<string, string> = { nuevo: "Nuevo", visita: "Visita", cotizado: "Cotizado", contrato: "Contrato", ganado: "Ganado", perdido: "Perdido", spam: "Spam" };
export const QUOTE_STATUS: Record<string, string> = { borrador: "Borrador", enviada: "Enviada", aceptada: "Aceptada", vencida: "Vencida", rechazada: "Rechazada", anulada: "Anulada" };
/** A1 (§3.4): regular quotes (2027 services, other products; the old plans only in old ones) and the automatic one-time quotes of billable extra visits. */
export const QUOTE_KIND: Record<string, string> = { plan: "Servicios y productos", visita_extra: "Visita adicional" };
/** What a lead is after (ventas `need` values kept; labels follow the 2027 offer, owner 2026-12-08). */
export const NEED_LABEL: Record<string, string> = {
  internet: "Internet (vigilado o Internet Vijor)",
  soporte: "Seguridad, respaldo o Microsoft 365",
  combo: "Varios servicios",
  otros: "Otro",
};
/** Kind of a clientes contract row; A3: "productos" = the "Otros productos y servicios" lines; A4: "servicios" = 2027. Soporte/Conecta only in old contracts. */
export function contractKindLabel(kind: string): string {
  if (kind === "servicios") return "Servicios";
  if (kind === "productos") return "Otros productos y servicios";
  return kind === "soporte" ? "Soporte (plan anterior)" : "Conecta (plan anterior)";
}

export const CONTRACT_STATUS: Record<string, string> = { borrador: "Borrador", enviado: "Enviado para firma", firmado: "Firmado", anulado: "Anulado", activo: "Activo", por_vencer: "Por vencer", renovado: "Renovado", cancelado: "Cancelado" };
export const MSG_STATUS: Record<string, string> = { queued: "En cola", held: "Por autorizar", sent: "Enviado", delivered: "Entregado", read: "Leído", failed: "Falló", received: "Recibido" };

// ── Phase 3: help desk and monitoring (CONTRACT §9.2) ───────────────────────
export const TICKET_STATUS: Record<string, string> = { nuevo: "Nuevo", asignado: "Asignado", en_proceso: "En proceso", esperando_cliente: "Esperando al cliente", en_sitio: "En sitio", resuelto: "Resuelto", cerrado: "Cerrado" };
export const TICKET_KIND: Record<string, string> = { incidente: "Incidente", solicitud: "Solicitud", mantenimiento: "Mantenimiento", alerta_rmm: "Alerta técnica", enlace: "Internet caído", incidente_seguridad: "Incidente de seguridad" };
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
export const DETECTED_BY: Record<string, string> = { cliente: "El cliente", personal: "Nuestro personal", pista: "Mensaje del cliente (pista automática)", monitoreo: "Monitoreo (Vijor NetOps)" };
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
/** Phase 8: `monitor` = the tickets Vijor NetOps asks for; `rmm` = the retired Phase-3 monitoring (history). */
export const TICKET_CHANNEL: Record<string, string> = { whatsapp: "WhatsApp", email: "Correo", portal: "Portal", rmm: "Monitoreo de equipos (anterior)", manual: "Manual", monitor: "Vijor NetOps" };
export const PRIORITY: Record<string, string> = { baja: "Baja", media: "Media", alta: "Alta", critica: "Crítica" };
export const SLA_STATE: Record<string, string> = { exento: "Sin SLA", en_curso: "En plazo", en_riesgo: "En riesgo", pausado: "Pausado", cumplido: "Cumplido", incumplido: "Incumplido" };
export const VISIT_STATUS: Record<string, string> = { confirmada: "Confirmada", en_camino: "En camino", en_sitio: "En sitio", hecha: "Hecha", no_show: "Cliente ausente", cancelada: "Cancelada" };
export const VISIT_KIND: Record<string, string> = { preventa: "Visita sin costo", soporte: "Soporte en sitio", preventiva: "Preventiva", instalacion: "Instalación nueva" };
export const EQUIPMENT_TYPE: Record<string, string> = { computadora: "Computadora", laptop: "Laptop", servidor: "Servidor", router: "Router", switch: "Switch", ap: "Punto de acceso", impresora: "Impresora", ups: "UPS", camara: "Cámara", otro: "Otro" };
export const EQUIPMENT_STATUS: Record<string, string> = { activo: "Activo", retirado: "Retirado", desconocido: "Desconocido" };
export const RESOLUTION: Record<string, string> = { resuelto_remoto: "Resuelto de forma remota", resuelto_en_sitio: "Resuelto en sitio", sin_respuesta_cliente: "Sin respuesta del cliente", duplicado: "Duplicado", no_procede: "No procede", alerta_resuelta: "Alerta resuelta", recuperado: "Enlace recuperado", mantenimiento_realizado: "Mantenimiento realizado" };
/**
 * Phase 5 (§5.2, §19 minor 4): mesa resolves the Microsoft 365 tickets with `aplicado_automatico`. The label is readable
 * (`RESOLUTION[code]`) but non-enumerable, so the staff "Resolver" select (`Object.entries(RESOLUTION)`) never offers
 * it: mesa's `STAFF_RESOLUTION_CODES` refuses it with 400.
 */
Object.defineProperty(RESOLUTION, "aplicado_automatico", { value: "Aplicado automáticamente", enumerable: false });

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

export const EQUIPMENT_SOURCE: Record<string, string> = { manual: "Registro manual", rmm: "Monitoreo (anterior)" };

// ── Phase 8: Vijor NetOps through integraciones (CONTRACT §3.2, §4.1, §9.1) ──
/** NetOps ticket kinds as integraciones normalizes them (`normalizeKind`). */
export const NETOPS_KIND: Record<string, string> = {
  link_down: "Internet caído",
  device_alert: "Alerta de equipo",
  backup_failed: "Respaldo fallido",
  config_backup_failed: "Respaldo de configuración fallido",
  security_alert: "Alerta de seguridad",
  other: "Otro aviso técnico",
};
export const NETOPS_SEVERITY: Record<string, string> = { critical: "Crítica", high: "Alta", warning: "Advertencia", info: "Informativa" };
/** Pill tone of a NetOps severity (`Pill` tones). */
export const NETOPS_SEVERITY_TONE: Record<string, string> = { critical: "critica", high: "alta", warning: "warning", info: "info" };
export const NETOPS_MODE: Record<string, string> = { real: "Real", simulated: "Simulado" };
export const NETOPS_SOURCE: Record<string, string> = { webhook: "aviso de NetOps", poll: "consulta a NetOps", simulador: "simulador" };
export const DELIVERY_STATUS: Record<string, string> = { pendiente: "Pendiente", procesado: "Procesado", ignorado: "Ignorado", rechazado: "Rechazado", descartado: "Descartado", duplicado: "Duplicado" };
/** Pill tone of a delivery or sync status. */
export const DELIVERY_TONE: Record<string, string> = { pendiente: "pendiente", procesado: "resuelto", ignorado: "info", rechazado: "rechazada", descartado: "cerrado", duplicado: "info", enviado: "resuelto", error: "rechazada" };
export const SYNC_STATUS: Record<string, string> = { pendiente: "Pendiente", enviado: "Enviado", error: "Con error" };
export const NETOPS_CUSTOMER_STATUS: Record<string, string> = { activo: "Activo", suspendido: "Suspendido", cancelado: "Cancelado" };
/** The webhook events of NetOps (CONTRACT §3.2) as the deliveries table names them. */
export const NETOPS_EVENT: Record<string, string> = {
  "ticket.requested": "Aviso técnico",
  "ticket.updated": "Nota de un aviso",
  "incident.resolved": "Aviso resuelto",
  "usage.monthly": "Uso mensual",
  "access.recorded": "Acceso remoto",
  "carrier.claim.updated": "Reclamo al operador",
  "monitoring.status": "Controles",
  "report.published": "Informe técnico",
};

// ── Phase 4: billing (CONTRACT §10.1) ───────────────────────────────────────
/** §17 H8: the due date a person reads = Panamá date of (dueAt − 1 ms); `dueAt` is 00:00 Panamá of the day after. */
export function dueDateOf(dueAt: string | Date | null | undefined): string | null {
  if (!dueAt) return null;
  const at = new Date(dueAt);
  if (Number.isNaN(at.getTime())) return null;
  return dayKey.format(new Date(at.getTime() - 1));
}
/** "Vence" of an invoice: the service's Panamá `dueDate` when present, else derived from `dueAt` (never a day later). */
export function dueLabel(x: { dueDate?: string | null | undefined; dueAt?: string | null | undefined }): string {
  return dayLabel(x.dueDate ?? dueDateOf(x.dueAt));
}
export const INVOICE_STATUS: Record<string, string> = { borrador: "Borrador", rechazada: "Rechazada", emitida: "Emitida", pagada: "Pagada", acreditada: "Acreditada" };
/** Pill tone keys of `components/ui.tsx` for the billing states (the tone table is shared, the labels are ours). */
export const INVOICE_TONE: Record<string, string> = { borrador: "borrador", rechazada: "rechazada", emitida: "enviada", pagada: "aceptada", acreditada: "anulada" };
export const INVOICE_KIND: Record<string, string> = { mensual: "Mensual", alta: "Alta", cierre: "Cierre" };
export const CREDIT_NOTE_REASON: Record<string, string> = { garantia: "Garantía del primer mes", terminacion: "Terminación", ajuste: "Ajuste", credito_sla: "Crédito por tiempo de atención" };
export const CREDIT_NOTE_STATUS: Record<string, string> = { borrador: "Borrador", rechazada: "Rechazada", emitida: "Emitida" };
export const PAC_STATUS: Record<string, string> = { pendiente: "Pendiente", autorizada: "Autorizada", rechazada: "Rechazada" };
export const PAYMENT_CHANNEL: Record<string, string> = { tarjeta: "Tarjeta", ach: "ACH", yappy: "Yappy", manual: "Manual" };
export const PAYMENT_KIND: Record<string, string> = { automatico: "Cobro automático", pagina: "Pago en línea", manual: "Pago manual", retencion: "Retención de ITBMS" };
export const PAYMENT_STATUS: Record<string, string> = { pendiente: "Pendiente", aprobado: "Aprobado", rechazado: "Rechazado" };
export const PAYMENT_TONE: Record<string, string> = { pendiente: "pendiente", aprobado: "aceptada", rechazado: "rechazada" };
export const MANUAL_CHANNEL: Record<string, string> = { transferencia: "Transferencia", efectivo: "Efectivo", otro: "Otro" };
export const DUNNING_STEP: Record<string, string> = { recordatorio_3: "Recordatorio (día 3)", recordatorio_7: "Recordatorio (día 7)", aviso_15: "Aviso de suspensión (día 15)", suspension: "Suspensión" };
export const GATEWAY: Record<string, string> = { tarjeta: "Tarjeta", ach: "ACH", yappy: "Yappy" };
export const METHOD_STATUS: Record<string, string> = { activo: "Activo", inactivo: "Inactivo", fallido: "Falló" };
export const SUBSCRIPTION_STATUS: Record<string, string> = { activa: "Activa", sin_terminos: "Sin términos", terminada: "Terminada" };
export const COMPONENT_STATUS: Record<string, string> = { activo: "Activo", terminado: "Terminado" };
/** §17 M1/M16 texts of the account tab. */
export const SUBSCRIPTION_WARNING: Record<string, string> = {
  terminos_incompletos: "Términos incompletos: este contrato se factura a mano.",
  tasa_itbms_distinta: "Tasa de ITBMS distinta: este contrato se factura a mano.",
};
export const CONTRACT_EXIT: Record<string, string> = {
  garantia: "Garantía del primer mes",
  no_renovacion: "No renovar al vencimiento",
  anticipada: "Terminación anticipada",
  salida_sla: "Salida por incumplimiento del SLA",
  incumplimiento_proveedor: "Incumplimiento de Vijor",
};
/** §10.1: why the termination preview has no charge. */
export const TERMINATION_REASON: Record<string, string> = {
  garantia: "dentro de la garantía del primer mes",
  vencimiento: "vencimiento",
  renovado: "período renovado",
  instalacion_cobrada: "la instalación se cobró",
  salida_sla: "salida por incumplimiento del SLA",
  incumplimiento_proveedor: "incumplimiento de Vijor",
  parcial: "el contrato sigue con otro servicio",
  plantilla: "contrato sin esta cláusula",
};
/** A2: the traffic light of a customer claim (10 business days for the written answer). */
export const CLAIM_DISPLAY: Record<string, string> = {
  en_plazo: "En plazo",
  por_vencer: "Por vencer",
  vencido: "Vencido",
  respondido: "Respondido",
  cerrado: "Cerrado",
  escalado_asep: "En la ASEP",
};
export const CLAIM_CATEGORY: Record<string, string> = { enlace: "Enlace de internet", facturacion: "Facturación", calidad: "Calidad del servicio", atencion: "Atención", otro: "Otro" };
export const CLAIM_STAGE: Record<string, string> = { por_vencer: "Aviso: quedan 3 días hábiles", ultimo_dia: "Aviso: último día hábil", vencido: "Aviso: vencido" };
/** The claim's traffic light in words: "Por vencer · 2 días hábiles". */
export function claimDisplayLabel(display: string, businessDaysLeft: number): string {
  const base = CLAIM_DISPLAY[display] ?? display;
  if (display === "en_plazo" || display === "por_vencer") return `${base} · ${businessDaysLeft} ${businessDaysLeft === 1 ? "día hábil" : "días hábiles"}`;
  return base;
}
/** A2: why a link line of the termination breakdown is zero. */
export const LINK_ZERO_REASON: Record<string, string> = {
  garantia: "garantía del primer mes",
  vencimiento: "plazo mínimo cumplido",
  incumplimiento_proveedor: "incumplimiento de Vijor",
  renovado: "período renovado",
  plantilla: "contrato sin esta cláusula",
  salida_sla: "salida por incumplimiento del SLA",
  fallas_operador: "3 o más fallas del operador",
};
export const BREACH_IGNORED: Record<string, string> = { conecta: "Conecta (sin crédito)", sin_credito: "Contrato sin crédito", suspendida: "Cuenta suspendida", sin_contrato: "Sin contrato" };
/** The status pill of an invoice: "Vencida (N días)" while an emitted invoice is overdue with a balance. */
export function invoiceStatusLabel(x: { status: string; overdueDays?: number | null | undefined; balance?: string | null | undefined }): { tone: string; label: string } {
  const days = x.overdueDays ?? 0;
  if (x.status === "emitida" && days > 0 && Number(x.balance ?? "0") > 0) return { tone: "vencida", label: `Vencida (${days} ${days === 1 ? "día" : "días"})` };
  return { tone: INVOICE_TONE[x.status] ?? x.status, label: INVOICE_STATUS[x.status] ?? x.status };
}

/** A customer created from «Nuevo lead» keeps placeholders until its fiscal data is completed. */
export const fiscalPending = (ruc: string): boolean => ruc.startsWith("PEND-");
export const PENDING_EMAIL = "pendiente@vijornetworks.com";
export const PENDING_WHATSAPP = "pendiente";

// ── Phase 8: prospecting (manual de los 90 días), proposals and renewals ──
export const FUNNEL: Record<string, string> = {
  por_contactar: "1. Por contactar",
  en_secuencia: "2. En secuencia",
  conversacion: "3. Conversación",
  diagnostico_agendado: "4. Diagnóstico agendado",
  diagnostico_hecho: "5. Diagnóstico hecho",
  escaneo_gratis: "6. Escaneo gratis",
  propuesta_enviada: "7. Propuesta enviada",
  negociacion: "8. Negociación",
};
export const PRIORITY_LABEL: Record<string, string> = { "1": "1 · Alta", "2": "2 · Media", "3": "3 · Baja" };
export const PROSPECT_SOURCE: Record<string, string> = {
  linkedin: "LinkedIn",
  google_alertas: "Alertas de Google",
  directorio: "Directorio / cámara",
  referido: "Referido",
  evento: "Evento",
  licitacion: "Licitación",
  base_propia: "Base propia",
  web: "Sitio web",
  otro: "Otro",
};
export const ACTIVITY_KIND: Record<string, string> = { llamada: "Llamada", whatsapp: "WhatsApp", correo: "Correo", linkedin: "LinkedIn", reunion: "Reunión", visita: "Visita", tarea: "Tarea" };
export const ACTIVITY_OUTCOME: Record<string, string> = {
  no_contesto: "No contestó",
  buzon: "Buzón de voz",
  numero_errado: "Número equivocado",
  contesto: "Contestó",
  interesado: "Mostró interés",
  no_interesado: "No le interesa",
  reunion_agendada: "Reunión o diagnóstico agendado",
  diagnostico_hecho: "Diagnóstico hecho",
  propuesta_enviada: "Propuesta enviada",
  negociacion: "Pidió cambios o descuento",
};
export const LOST_REASON: Record<string, string> = { precio: "Precio", ya_tiene_proveedor: "Ya tiene proveedor", no_responde: "No responde (se vuelve a llamar en 90 días)", no_es_el_momento: "No es el momento", spam: "Spam (no vuelve a entrar su correo)", otro: "Otro" };
export const BUCKET: Record<string, string> = { vencida: "Atrasadas", hoy: "Hoy", manana: "Mañana", proxima: "Próximos días" };
export const TEAM_PROFILE: Record<string, string> = { vendedora: "Vendedora", supervisora: "Supervisora", direccion: "Dirección" };
export const SCORE_LABEL: Record<string, string> = {
  llamadas: "Llamadas",
  linkedin: "LinkedIn",
  correos: "Correos",
  whatsapp: "WhatsApp",
  conversaciones: "Conversaciones",
  diagnosticos: "Diagnósticos",
  propuestas: "Propuestas",
  prospectos: "Prospectos nuevos",
  ganados: "Ganados",
};
export const PROPOSAL_STATUS: Record<string, string> = { borrador: "Borrador", por_aprobar: "Por aprobar", aprobada: "Aprobada", enviada: "Enviada", aceptada: "Aceptada", rechazada: "Rechazada", anulada: "Anulada" };
export const LINE_KIND: Record<string, string> = { equipo: "Equipo", licencia: "Licencia", servicio: "Servicio", mano_obra: "Mano de obra", otro: "Otro" };
export const RENEWAL_KIND: Record<string, string> = {
  licencia_microsoft: "Licencia Microsoft",
  licencia_fortinet: "Licencia Fortinet",
  licencia_antivirus: "Antivirus",
  licencia_otra: "Otra licencia",
  garantia_equipo: "Garantía de equipo",
  soporte_fabricante: "Soporte del fabricante",
  dominio: "Dominio",
  certificado_ssl: "Certificado SSL",
  enlace_carrier: "Enlace del carrier",
  otro: "Otro",
};
export const RENEWAL_STATE: Record<string, string> = { al_dia: "Al día", por_vencer: "Por vencer", vencido: "Vencido", cerrado: "Cerrado" };
export const RENEWAL_STATUS: Record<string, string> = { vigente: "Vigente", renovado: "Renovado", no_renovar: "No se renueva", cancelado: "Cancelado" };

/** "2026-12-04" (a Panamá calendar date from the services) → "04/12/2026". */
export function dayOnly(isoDate: string | null | undefined): string {
  if (!isoDate) return "—";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : isoDate;
}
