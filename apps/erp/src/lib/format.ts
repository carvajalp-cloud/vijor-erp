const TZ = "America/Panama";
const dt = new Intl.DateTimeFormat("es-PA", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const d = new Intl.DateTimeFormat("es-PA", { timeZone: TZ, day: "2-digit", month: "short", year: "numeric" });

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

export const STAGES: Record<string, string> = { nuevo: "Nuevo", visita: "Visita", cotizado: "Cotizado", contrato: "Contrato", ganado: "Ganado", perdido: "Perdido" };
export const QUOTE_STATUS: Record<string, string> = { borrador: "Borrador", enviada: "Enviada", aceptada: "Aceptada", vencida: "Vencida", rechazada: "Rechazada" };
export const CONTRACT_STATUS: Record<string, string> = { borrador: "Borrador", enviado: "Enviado para firma", firmado: "Firmado", anulado: "Anulado", activo: "Activo", por_vencer: "Por vencer", renovado: "Renovado", cancelado: "Cancelado" };
export const MSG_STATUS: Record<string, string> = { queued: "En cola", sent: "Enviado", delivered: "Entregado", read: "Leído", failed: "Falló", received: "Recibido" };
