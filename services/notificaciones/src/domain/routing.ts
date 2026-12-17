/**
 * One WhatsApp number for sales and support (Pablo 16-12). A customer's inbound message goes to sales (the lead's
 * timeline, no ticket) when there is a sales context (an open lead or a sales message sent to that number in the last
 * 14 days) and the text does not read like a support request; otherwise it opens or follows the support ticket.
 */
export type InboundRoute = "ventas" | "soporte";

/** WhatsApp codes that open a sales conversation with a number. */
export const SALES_CODES: readonly string[] = [
  "cotizacion_enviada",
  "propuesta_servicios",
  "contrato_para_firma",
  "firma_otp",
  "medio_pago_solicitud",
  "lead_recibido",
  "autodiagnostico_enlace",
];
export const SALES_CONTEXT_DAYS = 14;

const SUPPORT_TEXT =
  /(no (tengo|hay|me (llega|funciona|sirve|carga|conecta))|sin (internet|servicio|se[ñn]al|conexi[oó]n|red)|ca[ií]d[oa]|falla|no funciona|no sirve|no conecta|no carga|no abre|lent[oa]|intermitente|error|problema|averi|soporte|t[eé]cnico|ticket|reinici|apagad|virus|hacke|bloquead|contrase[ñn]a|clave|impresora|wifi|wi-fi|router|c[aá]mara|correo no|urgente|ayuda)/i;

/** True when the text reads like a support request (Spanish, accents optional). */
export function looksLikeSupport(text: string | null | undefined): boolean {
  return !!text && SUPPORT_TEXT.test(text);
}

export function routeInbound(input: { customer: boolean; salesContext: boolean; openTicket: boolean; text: string | null | undefined }): InboundRoute {
  if (!input.customer) return "ventas";
  if (!input.salesContext) return "soporte";
  if (looksLikeSupport(input.text)) return "soporte";
  // an open support ticket with no sales message in between keeps the thread (salesContext already says there is one)
  return "ventas";
}
