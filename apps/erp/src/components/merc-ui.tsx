import Link from "next/link";

import { Banner } from "@/components/ui";
import { qs } from "@/lib/params";
import type { MercadeoStatus, NotificacionesStatus, SegmentDef } from "@/lib/types";

/**
 * Phase 6 (§13.3) labels and banners of the Mercadeo section. Audiences, eligibility, windows and attribution are
 * decided by mercadeo; these maps only translate its codes.
 */
export const MERC_TABS = [
  { key: "campanas", label: "Campañas" },
  { key: "secuencias", label: "Secuencias" },
  { key: "atribucion", label: "Atribución" },
  { key: "contactos", label: "Contactos" },
] as const;
export type MercTab = (typeof MERC_TABS)[number]["key"];

export const CAMPAIGN_STATUS: Record<string, string> = {
  borrador: "Borrador",
  aprobada: "Aprobada",
  programada: "Programada",
  enviando: "Enviando",
  terminada: "Terminada",
  cancelada: "Cancelada",
};
/** Pill tone keys of `components/ui.tsx` for each campaign status. */
export const CAMPAIGN_TONE: Record<string, string> = { borrador: "borrador", aprobada: "aceptada", programada: "enviada", enviando: "en_proceso", terminada: "cerrado", cancelada: "cancelada" };
export const SEND_STATUS: Record<string, string> = { solicitado: "Solicitado", enviado: "Enviado", fallido: "Falló", omitido: "Omitido" };
export const CHANNEL: Record<string, string> = { whatsapp: "WhatsApp", email: "Correo", preferido: "El que prefiera el contacto" };
/** Exclusion reasons of a campaign audience (§13.3, verbatim). */
export const EXCLUSION: Record<string, string> = {
  sin_consentimiento: "Sin autorización",
  baja: "Pidió no recibir mensajes",
  sin_direccion: "Sin WhatsApp o correo",
  limite_frecuencia: "Ya recibió mensajes recientes",
  otro_canal: "Lo recibe por otro canal",
  duplicado: "Repetido",
};
/** Why a send was skipped (`sin_plantilla` verbatim; the rest in the same tone). */
export const SKIP_REASON: Record<string, string> = {
  sin_plantilla: "Falta la plantilla de WhatsApp",
  mercadeo_desactivado: "Envíos de mercadeo desactivados",
  campana_cancelada: "Campaña cancelada",
  ...EXCLUSION,
};
/** Why an enrolment stopped (§13.3, verbatim). */
export const STOP_REASON: Record<string, string> = {
  visita_solicitada: "Pidió la visita",
  etapa_avanzada: "Avanzó en el embudo",
  cotizacion_aceptada: "Aceptó la cotización",
  ganado: "Se hizo cliente",
  perdido: "Lead perdido",
  spam: "Marcado como spam",
  respondio: "Respondió",
  baja: "Pidió no recibir mensajes",
  vencida: "Terminó el plazo",
  secuencia_inactiva: "Secuencia desactivada",
  sin_direccion: "Sin WhatsApp o correo",
  manual: "Detenida por el equipo",
};
export const ENROLLMENT_STATUS: Record<string, string> = { activa: "Activa", completada: "Completada", detenida: "Detenida" };
export const CONTACT_STATUS: Record<string, string> = { sin_respuesta: "Sin respuesta", aceptado: "Aceptó", baja: "Baja" };
export const CONSENT_SOURCE: Record<string, string> = { staff: "Registrado por el equipo", whatsapp_palabra: "Respondió BAJA por WhatsApp", enlace_correo: "Enlace del correo" };
export const TRIGGER: Record<string, string> = { lead_nuevo: "Solicitud nueva", cotizacion_enviada: "Cotización enviada" };
/** Attribution channels (mercadeo `CHANNEL_LABELS`, §8.2.1). */
export const ATTR_CHANNEL: Record<string, string> = {
  pagado: "Publicidad pagada",
  redes_sociales: "Redes sociales",
  busqueda_organica: "Buscadores (sin pago)",
  correo: "Correo",
  whatsapp: "WhatsApp",
  referido: "Otros sitios",
  otro: "Otra campaña",
  directo: "Directo",
  manual: "Registrado por el equipo",
};
export const LEAD_SOURCE: Record<string, string> = { web: "Sitio web", whatsapp: "WhatsApp", email: "Correo", manual: "Registrado en el ERP" };
export const NEED: Record<string, string> = { internet: "Internet", soporte: "Seguridad, respaldo o 365", combo: "Varios servicios", otros: "Otro" };
export const LEAD_STAGE: Record<string, string> = { nuevo: "Nuevo", visita: "Visita", cotizado: "Cotizado", contrato: "Contrato", ganado: "Ganado", perdido: "Perdido", spam: "Spam" };
export const ACCOUNT_STATUS: Record<string, string> = { activo: "Activo", suspendido: "Suspendido" };

export const HINT_PLACEHOLDERS = "Puedes usar {{nombre}} y {{empresa}}. El pie con la opción de baja se agrega solo.";
export const HINT_WA_TEMPLATE = "WhatsApp: fuera de desarrollo, los mensajes que inician conversación necesitan una plantilla aprobada por Meta.";
export const HINT_NO_PROMISES = "No prometas en una campaña nada que el sitio todavía no muestra.";
export const ATTRIBUTION_NOTE =
  "Atribución a un solo contacto. «Facturado» no incluye ITBMS; «Cobrado» sí y no incluye retenciones de ITBMS. Lo facturado y cobrado de un cliente cuenta para el lead que lo trajo, aunque firme otro contrato después.";
/** §10.8 CSV headers, also the table headers of the Atribución tab. */
export const ATTRIBUTION_HEADERS = ["Grupo", "Leads", "Visitas solicitadas", "Cotizaciones", "Contratos firmados", "Mensualidad firmada", "Facturado sin ITBMS", "Cobrado"] as const;

export function MercTabs({ active }: { active: MercTab }) {
  return (
    <nav className="flex gap-1 overflow-x-auto border-b border-line" aria-label="Secciones de mercadeo" data-testid="merc-tabs">
      {MERC_TABS.map((t) => (
        <Link
          key={t.key}
          href={`/mercadeo${qs({ tab: t.key })}`}
          {...(t.key === active ? { "aria-current": "page" as const } : {})}
          className={`-mb-px whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium ${t.key === active ? "border-brand text-brand" : "border-transparent text-muted hover:text-ink"}`}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

/** "Modo simulado…" (notificaciones simulated) and "Los envíos de mercadeo están desactivados…" (`marketingEnabled` false). */
export function MercBanners({ notif, merc }: { notif: NotificacionesStatus | null; merc: MercadeoStatus | null }) {
  const simulated = notif !== null && (notif.whatsappMode === "simulated" || notif.emailMode === "simulated");
  return (
    <>
      {simulated ? <Banner testId="merc-simulated">Modo simulado: ningún mensaje sale del servidor.</Banner> : null}
      {merc && !merc.marketingEnabled ? <Banner tone="warning" testId="merc-disabled">Los envíos de mercadeo están desactivados en este ambiente.</Banner> : null}
      {merc?.sendWindow ? <p className="text-xs text-muted">Horario de envío: {merc.sendWindow}.</p> : null}
    </>
  );
}

/** One line describing a segment, for the campaign list and detail. */
export function segmentText(s: SegmentDef): string {
  const parts: string[] = [];
  const names = (xs: string[] | undefined, map: Record<string, string>) => (xs && xs.length ? xs.map((x) => map[x] ?? x).join(", ") : null);
  if (s.kind === "leads") {
    parts.push("Leads");
    const st = names(s.stages, LEAD_STAGE);
    if (st) parts.push(`etapa: ${st}`);
    const ne = names(s.needs, NEED);
    if (ne) parts.push(`necesidad: ${ne}`);
    const so = names(s.sources, LEAD_SOURCE);
    if (so) parts.push(`origen: ${so}`);
    const ch = names(s.firstChannels, ATTR_CHANNEL);
    if (ch) parts.push(`primer contacto: ${ch}`);
    if (s.campaignCodes?.length) parts.push(`campañas: ${s.campaignCodes.join(", ")}`);
    if (s.createdFrom || s.createdTo) parts.push(`creados ${s.createdFrom ?? "…"} a ${s.createdTo ?? "…"}`);
  } else {
    parts.push("Clientes");
    const st = names(s.statuses, ACCOUNT_STATUS);
    if (st) parts.push(`estado: ${st}`);
    if (s.withSupport !== undefined) parts.push(s.withSupport ? "con soporte" : "sin soporte");
    if (s.withConecta !== undefined) parts.push(s.withConecta ? "con Conecta" : "sin Conecta");
    if (s.planCodes?.length) parts.push(`planes: ${s.planCodes.join(", ")}`);
  }
  if (s.companyPrefix) parts.push(`empresa empieza con «${s.companyPrefix}»`);
  return parts.join(" · ");
}
