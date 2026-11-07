/**
 * Message templates (Spanish of Panamá, "tú", no technical acronyms) and the
 * rendering rule. Seeded into `templates` on boot; the ERP edits them later.
 * Variables: {{name}}. Missing variables render empty (never "undefined"), so
 * handlers always pass the fallbacks of CONTRACT §8.1.
 */
export interface TemplateDef {
  code: string;
  channel: "whatsapp" | "email";
  subject?: string;
  body: string;
  /** Meta-approved template name for messages outside the 24-hour window (seeded into templates.wa_template_name). */
  waTemplateName?: string | undefined;
  /** Text version (D34): the boot seed upgrades a stored row only to a higher version and only when nobody edited it. Default 1. */
  version?: number | undefined;
}

const PHASE2_TEMPLATES: TemplateDef[] = [
  {
    code: "lead_recibido",
    channel: "whatsapp",
    body: "Hola {{name}}, soy el asistente de Vijor Networks. Recibimos tu solicitud{{what}}. Te contactamos en horario hábil (lunes a viernes de 8:00 a. m. a 6:00 p. m.). Si prefieres, escríbenos por aquí.",
  },
  {
    code: "visita_confirmada",
    channel: "whatsapp",
    body: "Listo, {{name}}: tu visita sin costo quedó agendada para el {{day}}, de {{range}}, en {{address}}. Te visitará {{technician}}. Si necesitas cambiarla, respóndenos por aquí.",
  },
  {
    code: "visita_recordatorio",
    channel: "whatsapp",
    body: "Recordatorio de Vijor Networks: mañana {{day}}, de {{range}}, te visitamos en {{address}}. ¿Sigue en pie? Responde SÍ, o escríbenos para cambiarla.",
  },
  {
    code: "cotizacion_enviada",
    channel: "whatsapp",
    body: "Hola {{name}}, aquí está tu cotización {{number}} de Vijor Networks: {{link}}\nMensualidad: ${{monthlyTotal}} (ITBMS incluido). Válida hasta el {{validUntil}}. Para aceptarla, entra al enlace y completa los datos de tu empresa.",
  },
  {
    code: "cotizacion_enviada",
    channel: "email",
    subject: "Tu cotización {{number}} de Vijor Networks",
    body: "Hola {{name}},\n\nAquí está tu cotización {{number}}: {{link}}\n\nMensualidad: ${{monthlyTotal}} (ITBMS incluido). Válida hasta el {{validUntil}}.\n\nPara aceptarla, entra al enlace y completa los datos de tu empresa. Si tienes dudas, responde este correo o escríbenos al +507 6112-4242.\n\nVijor Networks",
  },
  {
    code: "contrato_para_firma",
    channel: "whatsapp",
    version: 2,
    body: "{{name}}, tu contrato {{number}} con Vijor Networks está listo para firmar: {{link}}\nLa firma es con un código que te enviamos por WhatsApp. Toma 2 minutos.",
  },
  {
    code: "contrato_para_firma",
    channel: "email",
    version: 2,
    subject: "Tu contrato {{number}} está listo para firmar",
    body: "Hola {{name}},\n\nTu contrato {{number}} con Vijor Networks está listo para firmar: {{link}}\n\nLa firma es con un código que te enviamos por WhatsApp. Toma 2 minutos.\n\nVijor Networks",
  },
  {
    code: "firma_otp",
    channel: "whatsapp",
    body: "Tu código para firmar el contrato de Vijor Networks es {{code}}. Vence en 10 minutos. Si no lo pediste, ignora este mensaje.",
  },
  {
    code: "firma_otp",
    channel: "email",
    subject: "Código para firmar tu contrato: {{code}}",
    body: "Tu código para firmar el contrato de Vijor Networks es {{code}}. Vence en 10 minutos. Si no lo pediste, ignora este correo.",
  },
  {
    code: "bienvenida_cliente",
    channel: "whatsapp",
    version: 2,
    body: "¡Bienvenido a Vijor Networks, {{company}}! Desde hoy somos tu departamento de TI.\n\nEsto es lo que puedes hacer desde ahora:\n• Escribirnos por este WhatsApp para cualquier solicitud o problema: cada mensaje queda registrado con un número de seguimiento.\n• Llamarnos al +507 6112-4242 en horario hábil (lunes a viernes de 8:00 a. m. a 6:00 p. m., sábados de 8:00 a. m. a 12:00 m. solo remoto).\n• Coordinar por aquí la instalación y las visitas en sitio incluidas en tu plan.\n• Recibir tus facturas por correo.\n• Entrar al portal del cliente con tu usuario (te lo enviamos por separado) para ver tus tickets, facturas y equipos a medida que lo vayamos activando.\n\nTe enviamos por separado el enlace para descargar tu contrato firmado. Gracias por confiar en nosotros.",
  },
  {
    code: "bienvenida_cliente",
    channel: "email",
    version: 2,
    subject: "Bienvenido a Vijor Networks",
    body: "¡Bienvenido a Vijor Networks, {{company}}!\n\nDesde hoy somos tu departamento de TI. Esto es lo que puedes hacer desde ahora:\n\n- Escribirnos por WhatsApp al +507 6112-4242 para cualquier solicitud o problema: cada mensaje queda registrado con un número de seguimiento.\n- Llamarnos en horario hábil (lunes a viernes de 8:00 a. m. a 6:00 p. m., sábados de 8:00 a. m. a 12:00 m. solo remoto).\n- Coordinar la instalación y las visitas en sitio incluidas en tu plan.\n- Recibir tus facturas por correo.\n- Entrar al portal del cliente con tu usuario (te lo enviamos por separado).\n\nTe enviamos por separado el enlace para descargar tu contrato firmado.\n\nVijor Networks",
  },
  {
    code: "bienvenida_portal",
    channel: "email",
    subject: "Tu acceso al portal de Vijor Networks",
    body: "Hola {{name}},\n\nEste es tu acceso al portal del cliente de Vijor Networks:\n\nPortal: {{portalUrl}}\nUsuario: {{email}}\nContraseña temporal: {{password}}\n\nAl entrar por primera vez te pediremos cambiarla. No compartas este correo.\n\nVijor Networks",
  },
  {
    code: "bienvenida_portal",
    channel: "whatsapp",
    body: "Hola {{name}}, tu acceso al portal del cliente de Vijor Networks:\nPortal: {{portalUrl}}\nUsuario: {{email}}\nContraseña temporal: {{password}}\nAl entrar por primera vez te pediremos cambiarla. No compartas este mensaje.",
  },
];

/** Phase 3 (CONTRACT §8.1): help desk, visits and link monitoring. Customer-facing codes carry a waTemplateName. */
const PHASE3_TEMPLATES: TemplateDef[] = [
  {
    code: "ticket_abierto",
    channel: "whatsapp",
    waTemplateName: "vijor_ticket_abierto",
    body: "Hola, {{name}}: recibimos tu solicitud. Tu número de ticket es {{number}}.{{hoursNote}} Si quieres agregar algo, escríbelo en este mismo chat: todo queda en tu ticket.",
  },
  {
    code: "ticket_mensaje_agregado",
    channel: "whatsapp",
    waTemplateName: "vijor_ticket_mensaje_agregado",
    body: "Agregamos tu mensaje a tu ticket {{number}}.{{hoursNote}}",
  },
  {
    code: "ticket_respuesta",
    channel: "whatsapp",
    waTemplateName: "vijor_ticket_respuesta",
    body: "{{body}}\n\n— {{agent}}, Vijor Networks · ticket {{number}}",
  },
  {
    code: "ticket_resuelto",
    channel: "whatsapp",
    waTemplateName: "vijor_ticket_resuelto",
    body: "Listo, {{name}}: dimos por resuelto tu ticket {{number}}.{{summaryLine}}\nSi algo sigue fallando, escríbenos por aquí y te ayudamos.",
  },
  {
    code: "ticket_escalado",
    channel: "whatsapp",
    body: "Atención: el ticket {{number}} de {{company}} (prioridad {{priority}}) lleva {{elapsed}} minutos hábiles sin respuesta (nivel {{level}}). La respuesta vence {{due}}. Asunto: {{subject}}. Responsable: {{assignee}}. {{link}}",
  },
  {
    code: "ticket_escalado",
    channel: "email",
    subject: "Ticket {{number}} sin respuesta: nivel {{level}}",
    body: "El ticket {{number}} de {{company}} (prioridad {{priority}}) lleva {{elapsed}} minutos hábiles sin respuesta.\n\nLa respuesta vence {{due}}.\nAsunto: {{subject}}\nResponsable: {{assignee}}\n\nÁbrelo aquí: {{link}}\n\nMesa de ayuda de Vijor Networks",
  },
  {
    code: "sla_incumplido",
    channel: "whatsapp",
    body: "El ticket {{number}} de {{company}} superó el tiempo de {{kindLabel}} (vencía {{due}}). Queda registrado para el reporte del mes. {{link}}",
  },
  {
    code: "sla_incumplido",
    channel: "email",
    subject: "Incumplimiento de {{kindLabel}}: ticket {{number}}",
    body: "El ticket {{number}} de {{company}} superó el tiempo de {{kindLabel}} (vencía {{due}}).\n\nQueda registrado para el reporte del mes.\n\nÁbrelo aquí: {{link}}\n\nMesa de ayuda de Vijor Networks",
  },
  {
    code: "visita_sin_checkin",
    channel: "whatsapp",
    body: "Atención: {{technician}} no ha marcado la llegada a la visita de {{company}} en {{address}}, programada {{when}} (tolerancia de {{grace}} minutos). Ticket {{number}}. Llama al técnico y avisa al cliente si hay retraso.",
  },
  {
    code: "visita_sin_checkin",
    channel: "email",
    subject: "Visita sin llegada marcada: {{company}}",
    body: "{{technician}} no ha marcado la llegada a la visita de {{company}} en {{address}}, programada {{when}} (tolerancia de {{grace}} minutos).\n\nTicket: {{number}}\n\nLlama al técnico y avisa al cliente si hay retraso.\n\nMesa de ayuda de Vijor Networks",
  },
  {
    code: "visita_soporte_confirmada",
    channel: "whatsapp",
    waTemplateName: "vijor_visita_soporte",
    body: "Listo, {{name}}: agendamos la visita de soporte de tu ticket {{number}} para el {{day}}, de {{range}}, en {{address}}. Te visitará {{technician}}. Si necesitas cambiarla, respóndenos por aquí.",
  },
  {
    code: "visita_preventiva_agendada",
    channel: "whatsapp",
    waTemplateName: "vijor_visita_preventiva",
    body: "Hola, {{name}}: agendamos tu visita de mantenimiento preventivo del mes para el {{day}}, de {{range}}, en {{address}}. Te visitará {{technician}}. Si ese horario no te funciona, respóndenos por aquí y lo cambiamos.",
  },
  {
    code: "enlace_caido",
    channel: "whatsapp",
    waTemplateName: "vijor_enlace_caido",
    body: "Hola, {{name}}: detectamos que el internet de {{site}} está caído desde {{since}}. Ya estamos trabajando en eso y reportamos la falla al operador. Te avisamos por aquí apenas vuelva.",
  },
  {
    code: "reclamo_operador",
    channel: "email",
    version: 2,
    subject: "{{prefix}}Reclamo por caída del servicio · circuito {{circuit}} · {{company}}",
    body: "Buen día, equipo de soporte de {{carrier}}:\n\nReportamos la caída del servicio de internet de nuestro cliente {{company}}.\n\n- Circuito: {{circuit}}\n- Sede: {{site}}, {{address}}{{accountItem}}\n- Sin servicio desde {{since}} (hora de Panamá)\n- Detectado por el monitoreo de Vijor Networks hacia {{target}}\n\nSolicitamos revisar el enlace y responder a este correo con el número de reclamo y el tiempo estimado de solución. Para coordinar, escríbenos o llámanos al +507 6112-4242.\n\nGracias,\nCentro de soporte de Vijor Networks",
  },
  {
    code: "enlace_recuperado",
    channel: "whatsapp",
    waTemplateName: "vijor_enlace_recuperado",
    body: "Buenas noticias, {{name}}: el internet de {{site}} volvió a funcionar {{at}}. Estuvo caído {{downtime}}. Si notas algo raro, escríbenos por aquí.",
  },
  {
    code: "monitoreo_sin_control",
    channel: "whatsapp",
    body: "Atención: el monitoreo de enlaces no logra verificar su destino de control ({{target}}) desde {{since}}. Mientras tanto no detectamos caídas de internet de los clientes. Revisa la conexión del servidor de monitoreo.",
  },
  {
    code: "monitoreo_sin_control",
    channel: "email",
    subject: "Monitoreo de enlaces sin control",
    body: "El monitoreo de enlaces no logra verificar su destino de control ({{target}}) desde {{since}}.\n\nMientras tanto no detectamos caídas de internet de los clientes. Revisa la conexión del servidor de monitoreo.\n\nMesa de ayuda de Vijor Networks",
  },
  {
    code: "monitoreo_control_restablecido",
    channel: "whatsapp",
    body: "El monitoreo de enlaces volvió a verificar su destino de control {{at}} (estuvo sin control {{downtime}}).",
  },
  {
    code: "monitoreo_control_restablecido",
    channel: "email",
    subject: "Monitoreo de enlaces restablecido",
    body: "El monitoreo de enlaces volvió a verificar su destino de control {{at}} (estuvo sin control {{downtime}}).\n\nMesa de ayuda de Vijor Networks",
  },
];

/**
 * Amendment A1 (CONTRACT A1 §5.6): signed copy, renewal notice, extra-visit messages, security notices and the carrier
 * credit request. Every text that states a legal duty is "pendiente revisión de abogado".
 */
const A1_TEMPLATES: TemplateDef[] = [
  {
    code: "cotizacion_visita_extra",
    channel: "whatsapp",
    waTemplateName: "vijor_cotizacion_visita_extra",
    body: "Hola, {{name}}: la visita en sitio de tu ticket {{ticket}}, agendada {{when}}, es adicional a las {{included}} visita(s) incluida(s) en tu plan este mes. Cuesta ${{price}} más ITBMS (total ${{total}}) y solo la hacemos si la aceptas antes del {{deadline}}. Para aceptarla o decirnos que no la necesitas, entra aquí: {{link}}",
  },
  {
    code: "cotizacion_visita_extra",
    channel: "email",
    subject: "Visita adicional para tu ticket {{ticket}}: cotización {{number}}",
    body: "Hola, {{name}}:\n\nLa visita en sitio de tu ticket {{ticket}}, agendada {{when}}, es adicional a las {{included}} visita(s) incluida(s) en tu plan este mes.\n\nCosto: ${{price}} más ITBMS (total ${{total}}), cotización {{number}}. Es un pago único y solo hacemos la visita si la aceptas antes del {{deadline}}. Si se cancela o no se puede hacer, no se cobra.\n\nPara aceptarla o decirnos que no la necesitas, entra aquí: {{link}}\n\nSi no la necesitas, seguimos atendiendo tu ticket de forma remota.\n\nVijor Networks",
  },
  {
    code: "visita_extra_no_aceptada",
    channel: "whatsapp",
    waTemplateName: "vijor_visita_extra_no_aceptada",
    body: "Hola, {{name}}: como no recibimos tu aceptación a tiempo, no haremos la visita adicional de tu ticket {{ticket}} que estaba agendada {{when}}. No tiene ningún costo y seguimos atendiendo tu ticket de forma remota. Si todavía necesitas la visita, respóndenos por aquí y la agendamos de nuevo.",
  },
  {
    code: "visita_extra_no_aceptada",
    channel: "email",
    subject: "No haremos la visita adicional de tu ticket {{ticket}}",
    body: "Hola, {{name}}:\n\nComo no recibimos tu aceptación a tiempo, no haremos la visita adicional de tu ticket {{ticket}} que estaba agendada {{when}}. No tiene ningún costo.\n\nSeguimos atendiendo tu ticket de forma remota. Si todavía necesitas la visita, responde este correo o escríbenos por WhatsApp al +507 6112-4242 y la agendamos de nuevo.\n\nVijor Networks",
  },
  {
    code: "contrato_firmado",
    channel: "whatsapp",
    waTemplateName: "vijor_contrato_firmado",
    body: "Listo, {{name}}: tu contrato {{number}} con Vijor Networks quedó firmado {{when}}. Descarga tu copia firmada aquí: {{link}}\nHuella SHA-256 del documento: {{sha256}}",
  },
  {
    code: "contrato_firmado",
    channel: "email",
    subject: "Tu contrato {{number}} firmado",
    body: "Hola, {{name}}:\n\nTu contrato {{number}} con Vijor Networks quedó firmado {{when}}.\n\nDescarga tu copia firmada aquí: {{link}}\n\nPara comprobar que el archivo no fue modificado, su huella SHA-256 es:\n{{sha256}}\n\nGuarda este correo junto con el contrato. Si tienes dudas, respóndenos por aquí o escríbenos al +507 6112-4242.\n\nVijor Networks",
  },
  {
    code: "contrato_por_vencer",
    channel: "whatsapp",
    waTemplateName: "vijor_contrato_por_vencer",
    body: "Hola, {{name}}: tu contrato {{number}} con Vijor Networks vence el {{endDate}} y se renueva automáticamente por {{termMonths}} meses más, con las mismas condiciones y precios. Si no quieres renovarlo, respóndenos por aquí antes de esa fecha: no tiene ningún cargo.",
  },
  {
    code: "contrato_por_vencer",
    channel: "email",
    subject: "Tu contrato {{number}} se renueva el {{endDate}}",
    body: "Hola, {{name}}:\n\nTu contrato {{number}} con Vijor Networks vence el {{endDate}} y se renueva automáticamente por {{termMonths}} meses más, con las mismas condiciones y precios.\n\nSi no quieres renovarlo, responde este correo o escríbenos por WhatsApp al +507 6112-4242 antes de esa fecha. No renovar no tiene ningún cargo.\n\nGracias por confiar en nosotros.\n\nVijor Networks",
  },
  {
    code: "incidente_seguridad_aviso",
    channel: "whatsapp",
    waTemplateName: "vijor_incidente_seguridad",
    body: "Hola, {{name}}: te avisamos de inmediato que detectamos un posible incidente de seguridad en los sistemas de {{company}} (ticket {{number}}). Ya estamos trabajando para contenerlo. Si afecta datos personales, tu empresa debe informarlo a la Autoridad Nacional de Transparencia y Acceso a la Información (ANTAI) y a las personas afectadas {{plazo}}. Te enviamos el detalle por correo y te damos la información que necesites para ese aviso.",
  },
  {
    code: "incidente_seguridad_aviso",
    channel: "email",
    subject: "Aviso de incidente de seguridad · ticket {{number}}",
    body: "Hola, {{name}}:\n\nComo custodio de los datos que tratamos para prestarte el servicio, te avisamos de inmediato de un posible incidente de seguridad en los sistemas de {{company}}.\n\n- Ticket: {{number}}\n- Lo conocimos: {{knownAt}}\n- Qué pasó, hasta donde sabemos: {{summary}}\n- Qué estamos haciendo: {{measures}}\n- ¿Hay datos personales afectados?: {{personalData}}\n\nSi el incidente afecta datos personales, la Ley 81 de 2019 y el Decreto Ejecutivo 285 de 2021 piden que tu empresa, como responsable de esos datos, lo informe a la Autoridad Nacional de Transparencia y Acceso a la Información (ANTAI) y a las personas afectadas dentro de las 72 horas siguientes a conocerlo: {{plazo}}.\n\nTe iremos enviando lo que sepamos para ese aviso. Cuando lo hayas informado, o si concluyes que no hubo datos personales afectados, responde este correo o escríbenos por WhatsApp y cerramos el seguimiento.\n\nMesa de ayuda de Vijor Networks",
  },
  {
    code: "incidente_seguridad_recordatorio",
    channel: "whatsapp",
    waTemplateName: "vijor_incidente_seguridad_recordatorio",
    body: "Recordatorio del ticket {{number}}: si el incidente de seguridad afecta datos personales, el plazo para informarlo a la ANTAI y a las personas afectadas vence {{deadline}} (quedan unas {{hoursLeft}} horas). Si ya lo informaste, o si no hubo datos personales afectados, respóndenos por aquí y cerramos el seguimiento.",
  },
  {
    code: "incidente_seguridad_recordatorio",
    channel: "email",
    subject: "Recordatorio: el plazo del incidente del ticket {{number}} vence {{deadline}}",
    body: "Hola, {{name}}:\n\nTe recordamos que, si el incidente de seguridad del ticket {{number}} afecta datos personales, el plazo para informarlo a la Autoridad Nacional de Transparencia y Acceso a la Información (ANTAI) y a las personas afectadas vence {{deadline}} (quedan unas {{hoursLeft}} horas).\n\nSi ya lo informaste, o si concluyes que no hubo datos personales afectados, responde este correo y cerramos el seguimiento. Si necesitas información nuestra para ese aviso, pídela por este medio.\n\nMesa de ayuda de Vijor Networks",
  },
  {
    code: "incidente_seguridad_interno",
    channel: "whatsapp",
    body: "Incidente de seguridad del ticket {{number}} de {{company}}: {{stage}}. Plazo del cliente para informar a la ANTAI: {{deadline}}. Seguimiento: {{link}}",
  },
  {
    code: "incidente_seguridad_interno",
    channel: "email",
    subject: "Incidente de seguridad · ticket {{number}} · {{stage}}",
    body: "Incidente de seguridad del ticket {{number}} de {{company}}: {{stage}}.\n\nPlazo del cliente para informar a la ANTAI y a las personas afectadas: {{deadline}}.\n\nRevisa el seguimiento y registra el cierre cuando el cliente confirme: {{link}}\n\nMesa de ayuda de Vijor Networks",
  },
  {
    code: "incidente_seguridad_posible",
    channel: "whatsapp",
    body: "Posible incidente de seguridad en el ticket {{number}} de {{company}}: el mensaje menciona «{{matched}}». Revísalo ya y, si se confirma, márcalo como incidente de seguridad para avisar al cliente y empezar el plazo de 72 horas: {{link}}",
  },
  {
    code: "incidente_seguridad_posible",
    channel: "email",
    subject: "Posible incidente de seguridad · ticket {{number}}",
    body: "El ticket {{number}} de {{company}} menciona «{{matched}}».\n\nRevísalo ya y, si se confirma, márcalo como incidente de seguridad para avisar al cliente y empezar el plazo de 72 horas: {{link}}\n\nMesa de ayuda de Vijor Networks",
  },
  {
    code: "incidente_seguridad_aviso_fallido",
    channel: "whatsapp",
    body: "No pudimos entregar el aviso de incidente de seguridad del ticket {{number}} a {{company}} por {{channelLabel}} ({{to}}): {{error}}. Avísale por otro medio de inmediato y deja constancia en el ticket: {{link}}",
  },
  {
    code: "incidente_seguridad_aviso_fallido",
    channel: "email",
    subject: "Aviso de incidente no entregado · ticket {{number}}",
    body: "No pudimos entregar el aviso de incidente de seguridad del ticket {{number}} a {{company}} por {{channelLabel}} ({{to}}): {{error}}.\n\nAvísale por otro medio de inmediato y deja constancia en el ticket: {{link}}\n\nMesa de ayuda de Vijor Networks",
  },
  {
    code: "reclamo_operador_credito",
    channel: "email",
    subject: "{{prefix}}Solicitud de crédito por interrupción de {{duration}} · circuito {{circuit}} · {{company}}",
    body: "Buen día, equipo de soporte de {{carrier}}:\n\nEl servicio de internet de nuestro cliente {{company}} (circuito {{circuit}}, sede {{site}}, {{address}}{{accountLine}}) estuvo interrumpido desde {{since}} hasta {{until}} (hora de Panamá): {{duration}} sin servicio, según el monitoreo de Vijor Networks.{{claimLine}}\n\nLa interrupción superó las {{threshold}}. En nombre de nuestro cliente, y conforme al artículo 244 del Decreto Ejecutivo 73 de 1997 (crédito proporcional por interrupciones) y a las condiciones de su contrato, solicitamos la acreditación proporcional del cargo fijo por el tiempo sin servicio en su próxima factura.\n\nAgradecemos confirmar la aplicación del crédito respondiendo a este correo.\n\nGracias,\nCentro de soporte de Vijor Networks",
  },
  {
    code: "enlace_recuperado_credito",
    channel: "whatsapp",
    waTemplateName: "vijor_enlace_recuperado_credito",
    body: "Buenas noticias, {{name}}: el internet de {{site}} volvió a funcionar {{at}}. Estuvo caído {{downtime}}. Como el corte superó las {{threshold}}, pedimos a tu proveedor de internet, en tu nombre, el crédito proporcional por el tiempo sin servicio; la decisión es de tu proveedor y, si lo aprueba, lo verás en su factura. Si notas algo raro, escríbenos por aquí.",
  },
];

export const TEMPLATES: TemplateDef[] = [...PHASE2_TEMPLATES, ...PHASE3_TEMPLATES, ...A1_TEMPLATES];

export function render(body: string, vars: Record<string, string | number | null | undefined>): string {
  return body.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}(\.?)/g, (_, key: string, dot: string) => {
    const v = vars[key];
    const text = v === null || v === undefined ? "" : String(v);
    // A value that already ends a sentence ("a las 8:00 a. m.", "Cliente Demo, S.A.") keeps a single period.
    return dot && text.endsWith(".") ? text : `${text}${dot}`;
  });
}

/**
 * Phone as WhatsApp expects it (E.164 digits, no +). A Panamá number typed without the
 * country code (7 or 8 digits) gets "507", so outbound and inbound share one conversation (N24).
 */
export function waId(phone: string): string {
  const digits = phone.replace(/[^\d]/g, "");
  return digits.length === 7 || digits.length === 8 ? `507${digits}` : digits;
}

const dayFmt = new Intl.DateTimeFormat("es-PA", { timeZone: "America/Panama", weekday: "long", day: "numeric", month: "long" });
const timeFmt = new Intl.DateTimeFormat("es-PA", { timeZone: "America/Panama", hour: "numeric", minute: "2-digit", hour12: true });
const dateFmt = new Intl.DateTimeFormat("es-PA", { timeZone: "America/Panama", day: "numeric", month: "long", year: "numeric" });

export function fmtDay(iso: string): string {
  return dayFmt.format(new Date(iso));
}
export function fmtRange(iso: string, durationMin: number): string {
  const start = new Date(iso);
  const end = new Date(start.getTime() + durationMin * 60_000);
  return `${timeFmt.format(start)} a ${timeFmt.format(end)}`;
}
export function fmtDate(iso: string): string {
  return dateFmt.format(new Date(iso));
}
/** Panamá clock time: "8:00 a. m.". */
export function fmtTime(iso: string): string {
  return timeFmt.format(new Date(iso));
}
/** "el jueves, 12 de noviembre a las 10:30 a. m." ("a la 1:15 p. m." for one o'clock). */
export function fmtWhen(iso: string): string {
  const time = fmtTime(iso);
  return `el ${fmtDay(iso)} ${time.startsWith("1:") ? "a la" : "a las"} ${time}`;
}
/** "45 min", "1 h 5 min", "2 h". */
export function fmtDuration(min: number): string {
  const total = Math.max(0, Math.round(min));
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  if (hours === 0) return `${rest} min`;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

export const PRIORITY_LABEL: Record<"critica" | "alta" | "media" | "baja", string> = { critica: "crítica", alta: "alta", media: "media", baja: "baja" };
export const SLA_KIND_LABEL: Record<"respuesta" | "sitio", string> = { respuesta: "respuesta remota", sitio: "atención en sitio" };

/** ticket_mensaje_agregado: mesa says whether the customer wrote inside business hours (its calendar, holidays included). */
export const ACK_WITHIN_HOURS_NOTE = " Un técnico lo revisa y te responde por aquí.";
export const ACK_OUTSIDE_HOURS_NOTE =
  " Te respondemos en horario hábil (lunes a viernes de 8:00 a. m. a 6:00 p. m.; sábados de 8:00 a. m. a 12:00 m., solo remoto).";
/** reclamo_operador sent to the internal mailbox because the monitor has no carrier e-mail (N22). */
export const NO_CARRIER_EMAIL_PREFIX = "[Sin correo del operador] ";

/** ticket_abierto: when the SLA clock starts more than a minute after the message, tell the customer when we answer. */
export function openedHoursNote(openedAt: string, slaClockStartsAt: string | undefined): string {
  if (!slaClockStartsAt) return "";
  const gapMs = new Date(slaClockStartsAt).getTime() - new Date(openedAt).getTime();
  return gapMs > 60_000 ? ` Escribiste fuera de nuestro horario: te respondemos desde ${endSentence(fmtWhen(slaClockStartsAt))}` : "";
}

/** Closes a sentence with a period unless the text already ends with one ("a. m."). */
export function endSentence(text: string): string {
  return text.endsWith(".") ? text : `${text}.`;
}

export function ackHoursNote(withinBusinessHours: boolean | undefined): string {
  return withinBusinessHours === true ? ACK_WITHIN_HOURS_NOTE : ACK_OUTSIDE_HOURS_NOTE;
}

/** ticket_resuelto: only the customer summary reaches the customer, never the internal note (N33). */
export function summaryLine(customerSummary: string | undefined): string {
  const text = customerSummary?.trim();
  return text ? `\nResumen: ${text}` : "";
}

/** Link to the ticket in the ERP, for internal messages. */
export function ticketLink(erpUrl: string, ticketId: string): string {
  return `${erpUrl.replace(/\/+$/, "")}/tickets/${ticketId}`;
}

/** First non-blank text, trimmed (name and company fallbacks of §8.1). */
export function firstText(...values: (string | null | undefined)[]): string | undefined {
  for (const v of values) {
    const t = v?.trim();
    if (t) return t;
  }
  return undefined;
}

// ── Amendment A1 helpers (CONTRACT A1 §5.6) ──────────────────────────────────

/** fmtWhen without the article: "viernes, 13 de noviembre a las 6:00 a. m." (for "antes del …"). */
export function deadlineText(iso: string): string {
  const time = fmtTime(iso);
  return `${fmtDay(iso)} ${time.startsWith("1:") ? "a la" : "a las"} ${time}`;
}

/** "a más tardar el lunes, 16 de noviembre a las 5:00 p. m." · "lo antes posible: el plazo de 72 horas venció el …". */
export function securityPlazo(deadlineAt: string, now: string): string {
  return new Date(deadlineAt).getTime() > new Date(now).getTime()
    ? `a más tardar ${fmtWhen(deadlineAt)}`
    : `lo antes posible: el plazo de 72 horas venció ${fmtWhen(deadlineAt)}`;
}

export const SECURITY_INTERNAL_STAGE_LABEL: Record<"confirmado" | "alerta_66h" | "vencido", string> = {
  confirmado: "confirmado; ya avisamos al cliente",
  alerta_66h: "faltan 6 horas para el plazo",
  vencido: "venció el plazo de 72 horas sin que el cliente confirmara su aviso a la ANTAI",
};

export const PERSONAL_DATA_LABEL: Record<"si" | "no" | "por_determinar", string> = {
  si: "Sí",
  no: "No, según lo que sabemos hasta ahora",
  por_determinar: "Aún no lo sabemos; te avisaremos",
};

export const SUMMARY_FALLBACK = "Lo estamos investigando.";
export const MEASURES_FALLBACK = "Estamos conteniendo el incidente y te avisaremos de cada avance.";

/** "" or " Número de reclamo: R-123." */
export function claimLine(claimNumber: string | undefined): string {
  const text = claimNumber?.trim();
  return text ? ` Número de reclamo: ${endSentence(text)}` : "";
}

/** "" or "; cuenta del cliente: 123-456" (inside the parenthesis of reclamo_operador_credito). */
export function accountLine(accountRef: string | undefined): string {
  const text = accountRef?.trim();
  return text ? `; cuenta del cliente: ${text}` : "";
}

/** "" or "\n- Cuenta del cliente con el operador: 123-456" (bullet of reclamo_operador v2). */
export function accountItem(accountRef: string | undefined): string {
  const text = accountRef?.trim();
  return text ? `\n- Cuenta del cliente con el operador: ${text}` : "";
}

/** 360 → "6 horas"; 60 → "1 hora"; 390 → "6 h 30 min" (fmtDuration otherwise). */
export function thresholdText(thresholdMin: number): string {
  const min = Math.max(0, Math.round(thresholdMin));
  if (min > 0 && min % 60 === 0) {
    const hours = min / 60;
    return hours === 1 ? "1 hora" : `${hours} horas`;
  }
  return fmtDuration(min);
}
