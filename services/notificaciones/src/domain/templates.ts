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
  /**
   * The body registered in Meta when it must differ from the free text (`src/domain/whatsapp.ts`): its `{{x}}`
   * placeholders, in order, are the positional parameters of the template message. Absent = `body`. Code only (not
   * seeded): the Meta template is what the inventory documents, never an ERP edit.
   */
  waTemplateBody?: string | undefined;
  /** Text version (D34): the boot seed upgrades a stored row only to a higher version and only when nobody edited it. Default 1. */
  version?: number | undefined;
}

/**
 * Meta body of ticket_respuesta (2026-11-10): outside the window the staff reply cannot travel as a parameter (free text,
 * line breaks, up to 4000 characters), so the customer gets a fixed notice with the first 120 characters (`replyExcerpt`).
 */
export const TICKET_REPLY_WA_BODY =
  "Hola, {{name}}: tenemos una respuesta de {{agent}}, de Vijor Networks, a tu ticket {{number}}: «{{excerpt}}». Puedes contestar por este chat.";

/** Meta body of bienvenida_portal (2026-12-13): no access data in a template parameter (Meta rejects it as utility); user and password go by e-mail. */
export const PORTAL_WELCOME_WA_BODY =
  "Hola {{name}}, te damos la bienvenida a Vijor Networks. Ya puedes entrar al portal del cliente en portal.vijornetworks.com para ver tus servicios, facturas y casos de soporte. Los datos de acceso te llegaron a tu correo.";

/**
 * Phase 2. Every business-initiated WhatsApp carries its Meta template name since 2026-11-10 (version bumped so the seed
 * writes the name): outside the 24-hour window the dispatcher sends the template (`src/domain/whatsapp.ts`).
 */
const PHASE2_TEMPLATES: TemplateDef[] = [
  {
    code: "lead_recibido",
    channel: "whatsapp",
    waTemplateName: "vijor_lead_recibido",
    version: 2,
    body: "Hola {{name}}, soy el asistente de Vijor Networks. Recibimos tu solicitud{{what}}. Te contactamos en horario hábil (lunes a viernes de 8:00 a. m. a 6:00 p. m.). Si prefieres, escríbenos por aquí.",
  },
  {
    code: "visita_confirmada",
    channel: "whatsapp",
    waTemplateName: "vijor_visita_confirmada",
    version: 2,
    body: "Listo, {{name}}: tu visita sin costo quedó agendada para el {{day}}, de {{range}}, en {{address}}. Te visitará {{technician}}. Si necesitas cambiarla, respóndenos por aquí.",
  },
  {
    code: "visita_recordatorio",
    channel: "whatsapp",
    waTemplateName: "vijor_visita_recordatorio",
    version: 2,
    body: "Recordatorio de Vijor Networks: mañana {{day}}, de {{range}}, te visitamos en {{address}}. ¿Sigue en pie? Responde SÍ, o escríbenos para cambiarla.",
  },
  {
    code: "cotizacion_enviada",
    channel: "whatsapp",
    waTemplateName: "vijor_cotizacion_enviada",
    version: 2,
    body: "Hola {{name}}, aquí está tu cotización {{number}} de Vijor Networks: {{link}}\nMensualidad: ${{monthlyTotal}} (ITBMS incluido). Válida hasta el {{validUntil}}. Para aceptarla, entra al enlace y completa los datos de tu empresa.",
  },
  {
    code: "cotizacion_enviada",
    channel: "email",
    version: 2,
    subject: "Tu cotización {{number}} de Vijor Networks",
    body: "Hola {{name}},\n\nAquí está tu cotización {{number}}: {{link}}\n\nMensualidad: ${{monthlyTotal}} (ITBMS incluido). Válida hasta el {{validUntil}}.\n\nPara aceptarla, entra al enlace y completa los datos de tu empresa. Si tienes dudas, responde este correo o escríbenos al +507 6569-0050.\n\nVijor Networks",
  },
  {
    code: "contrato_para_firma",
    channel: "whatsapp",
    waTemplateName: "vijor_contrato_para_firma",
    version: 3,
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
    // Meta category AUTHENTICATION: Meta fixes the text ("{{1}} es tu código de verificación…", 10-minute expiry) and the
    // code travels as the body parameter and in the "copy code" button; the adapter never sends this body in real mode.
    code: "firma_otp",
    channel: "whatsapp",
    waTemplateName: "vijor_firma_otp",
    version: 2,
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
    // 2026-12-17: Meta template with the new number +507 6569-0050 (the old one keeps 6112-4242)
    waTemplateName: "vijor_bienvenida_cliente_2",
    version: 5,
    body: "¡Bienvenido a Vijor Networks, {{company}}! Desde hoy somos tu departamento de TI.\n\nEsto es lo que puedes hacer desde ahora:\n• Escribirnos por este WhatsApp para cualquier solicitud o problema: cada mensaje queda registrado con un número de seguimiento.\n• Llamarnos al +507 6569-0050 en horario hábil (lunes a viernes de 8:00 a. m. a 6:00 p. m., sábados de 8:00 a. m. a 12:00 m. solo remoto).\n• Coordinar por aquí la instalación y las visitas en sitio incluidas en tu plan.\n• Recibir tus facturas por correo.\n• Entrar al portal del cliente con tu usuario (te lo enviamos por separado) para ver tus tickets, facturas y equipos a medida que lo vayamos activando.\n\nTe enviamos por separado el enlace para descargar tu contrato firmado. Gracias por confiar en nosotros.",
  },
  {
    code: "bienvenida_cliente",
    channel: "email",
    version: 3,
    subject: "Bienvenido a Vijor Networks",
    body: "¡Bienvenido a Vijor Networks, {{company}}!\n\nDesde hoy somos tu departamento de TI. Esto es lo que puedes hacer desde ahora:\n\n- Escribirnos por WhatsApp al +507 6569-0050 para cualquier solicitud o problema: cada mensaje queda registrado con un número de seguimiento.\n- Llamarnos en horario hábil (lunes a viernes de 8:00 a. m. a 6:00 p. m., sábados de 8:00 a. m. a 12:00 m. solo remoto).\n- Coordinar la instalación y las visitas en sitio incluidas en tu plan.\n- Recibir tus facturas por correo.\n- Entrar al portal del cliente con tu usuario (te lo enviamos por separado).\n\nTe enviamos por separado el enlace para descargar tu contrato firmado.\n\nVijor Networks",
  },
  {
    code: "bienvenida_portal",
    channel: "email",
    subject: "Tu acceso al portal de Vijor Networks",
    body: "Hola {{name}},\n\nEste es tu acceso al portal del cliente de Vijor Networks:\n\nPortal: {{portalUrl}}\nUsuario: {{email}}\nContraseña temporal: {{password}}\n\nAl entrar por primera vez te pediremos cambiarla. No compartas este correo.\n\nVijor Networks",
  },
  {
    // Free text (inside the window) keeps the temporary password; the Meta template sends the access link instead.
    code: "bienvenida_portal",
    channel: "whatsapp",
    waTemplateName: "vijor_portal_cliente",
    waTemplateBody: PORTAL_WELCOME_WA_BODY,
    version: 3,
    body: "Hola {{name}}, tu acceso al portal del cliente de Vijor Networks:\nPortal: {{portalUrl}}\nUsuario: {{email}}\nContraseña temporal: {{password}}\nAl entrar por primera vez te pediremos cambiarla. No compartas este mensaje.",
  },
];

/**
 * Phase 3 (CONTRACT §8.1): help desk and visits. Customer-facing codes carry a waTemplateName. The link-monitor codes
 * left in Phase 8 (`RETIRED_TEMPLATES`): Vijor NetOps sends link notices from its own WhatsApp (ADR-0016).
 */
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
    // Inside the window the reply itself goes out (body); outside it the fixed Meta notice with a 120-character excerpt.
    code: "ticket_respuesta",
    channel: "whatsapp",
    waTemplateName: "vijor_ticket_respuesta",
    waTemplateBody: TICKET_REPLY_WA_BODY,
    version: 2,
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
    code: "recordatorio_cotizacion",
    channel: "email",
    subject: "Tu cotización {{number}} de Vijor Networks sigue disponible",
    body: "Hola, {{name}}:\n\nTe recordamos que tu cotización {{number}} sigue disponible. Puedes verla y aceptarla aquí:\n{{link}}\n\nSi tienes preguntas, responde este correo o escríbenos por WhatsApp.\n\nVijor Networks",
  },
  {
    code: "recordatorio_contrato",
    channel: "email",
    subject: "Tu contrato {{number}} con Vijor Networks está listo para firmar",
    body: "Hola, {{name}}:\n\nTu contrato {{number}} sigue esperando tu firma digital. Puedes revisarlo y firmarlo aquí:\n{{link}}\n\nSi tienes preguntas, responde este correo o escríbenos por WhatsApp.\n\nVijor Networks",
  },
  {
    code: "encuesta_satisfaccion",
    channel: "whatsapp",
    waTemplateName: "vijor_encuesta_satisfaccion",
    body: "¿Cómo te atendimos en el ticket {{number}}? Responde solo con un número del 1 (mal) al 5 (excelente).",
  },
  {
    code: "encuesta_gracias",
    channel: "whatsapp",
    body: "¡Gracias por tu respuesta! Nos ayuda a mejorar.",
  },
  {
    code: "csat_bajo",
    channel: "whatsapp",
    body: "{{company}} calificó con {{score}}/5 la atención del ticket. Revísalo: {{link}}",
  },
  {
    // Plan B: contract ended → the termination notice attached (TerminationConsumer)
    code: "aviso_operacion",
    channel: "whatsapp",
    body: "{{text}}{{link}}",
  },
  {
    code: "aviso_operacion",
    channel: "email",
    subject: "Aviso de operación de Vijor",
    body: "{{text}}{{link}}\n\nVijor ERP",
  },
  {
    code: "constancia_terminacion",
    channel: "email",
    version: 2,
    subject: "Constancia de terminación de tu servicio {{number}}",
    body: "Hola {{name}},\n\nTe enviamos adjunta la constancia de terminación del contrato {{number}} ({{service}}). La terminación es efectiva el {{day}}.\n\nSi tienes alguna duda, escríbenos por WhatsApp al +507 6569-0050.\n\nVijor Networks",
  },
  {
    code: "respuesta_ventas",
    channel: "whatsapp",
    body: "{{name}} de {{company}} respondió sobre ventas (no se abrió ticket): «{{text}}». Conversación: {{link}}",
  },
  {
    code: "whatsapp_retenidos",
    channel: "whatsapp",
    body: "Tienes {{count}} WhatsApp esperando tu autorización hace más de 2 horas: {{kinds}}.{{suspension}} Revísalos aquí: {{link}}",
  },
  {
    code: "visita_en_camino",
    channel: "whatsapp",
    waTemplateName: "vijor_visita_en_camino",
    body: "Hola, {{name}}: {{technician}} de Vijor Networks va en camino a tu visita en {{address}}. Si necesitas algo, respóndenos por aquí.",
  },
  {
    code: "visita_cancelada",
    channel: "whatsapp",
    waTemplateName: "vijor_visita_cancelada",
    body: "Hola, {{name}}: cancelamos tu visita del {{day}}. Si necesitas una nueva fecha, respóndenos por aquí.",
  },
  {
    code: "visita_preventiva_agendada",
    channel: "whatsapp",
    waTemplateName: "vijor_visita_preventiva",
    body: "Hola, {{name}}: agendamos tu visita de mantenimiento preventivo del mes para el {{day}}, de {{range}}, en {{address}}. Te visitará {{technician}}. Si ese horario no te funciona, respóndenos por aquí y lo cambiamos.",
  },
];

/**
 * Amendment A1 (CONTRACT A1 §5.6): signed copy, renewal notice, extra-visit messages and security notices (the carrier
 * credit request was retired in Phase 8, `RETIRED_TEMPLATES`). Every text that states a legal duty is "pendiente
 * revisión de abogado".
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
    version: 2,
    subject: "No haremos la visita adicional de tu ticket {{ticket}}",
    body: "Hola, {{name}}:\n\nComo no recibimos tu aceptación a tiempo, no haremos la visita adicional de tu ticket {{ticket}} que estaba agendada {{when}}. No tiene ningún costo.\n\nSeguimos atendiendo tu ticket de forma remota. Si todavía necesitas la visita, responde este correo o escríbenos por WhatsApp al +507 6569-0050 y la agendamos de nuevo.\n\nVijor Networks",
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
    version: 2,
    subject: "Tu contrato {{number}} firmado",
    body: "Hola, {{name}}:\n\nTu contrato {{number}} con Vijor Networks quedó firmado {{when}}.\n\nDescarga tu copia firmada aquí: {{link}}\n\nPara comprobar que el archivo no fue modificado, su huella SHA-256 es:\n{{sha256}}\n\nGuarda este correo junto con el contrato. Si tienes dudas, respóndenos por aquí o escríbenos al +507 6569-0050.\n\nVijor Networks",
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
    version: 2,
    subject: "Tu contrato {{number}} se renueva el {{endDate}}",
    body: "Hola, {{name}}:\n\nTu contrato {{number}} con Vijor Networks vence el {{endDate}} y se renueva automáticamente por {{termMonths}} meses más, con las mismas condiciones y precios.\n\nSi no quieres renovarlo, responde este correo o escríbenos por WhatsApp al +507 6569-0050 antes de esa fecha. No renovar no tiene ningún cargo.\n\nGracias por confiar en nosotros.\n\nVijor Networks",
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
];

/**
 * Phase 4 (CONTRACT §9): billing messages. 10 customer codes (WhatsApp + e-mail, except ticket_abierto_suspendida, a
 * reply inside the 24-hour window) and 6 internal codes. Yappy is never offered as an automatic method (§17 B4).
 */
const PHASE4_TEMPLATES: TemplateDef[] = [
  // ── customer (§9.1) ─────────────────────────────────────────────────────────
  {
    code: "medio_pago_solicitud",
    channel: "whatsapp",
    waTemplateName: "vijor_medio_pago",
    body: "Hola, {{company}}: {{reasonText}} Regístralo aquí, en un enlace seguro: {{link}}\nPuedes usar tarjeta o débito a tu cuenta bancaria (ACH). El enlace vence el {{expires}}. Nunca te pediremos los datos de tu tarjeta por WhatsApp ni por correo.",
  },
  {
    code: "medio_pago_solicitud",
    channel: "email",
    subject: "Registra tu medio de pago para Vijor Networks",
    body: "Hola, {{company}}:\n\n{{reasonText}} Regístralo aquí, en un enlace seguro:\n{{link}}\n\nPuedes usar tarjeta o débito a tu cuenta bancaria (ACH). El enlace vence el {{expires}}. Nunca te pediremos los datos de tu tarjeta por WhatsApp ni por correo.\n\nVijor Networks",
  },
  {
    // Meta body (2026-11-10) without {{testNote}}: it never has a value in production (6 parameters).
    code: "factura_emitida",
    channel: "whatsapp",
    waTemplateName: "vijor_factura_emitida",
    waTemplateBody: "Hola, {{company}}: ya está tu factura {{number}}{{periodText}} por ${{total}} (ITBMS incluido). Puedes verla y descargarla aquí: {{link}}\n{{chargeText}}",
    body: "Hola, {{company}}: ya está tu factura {{number}}{{periodText}} por ${{total}} (ITBMS incluido). Puedes verla y descargarla aquí: {{link}}\n{{chargeText}}{{testNote}}",
  },
  {
    code: "factura_emitida",
    channel: "email",
    subject: "Tu factura {{number}} de Vijor Networks",
    body: "Hola, {{company}}:\n\nYa está tu factura {{number}}{{periodText}} por ${{total}} (ITBMS incluido).\n\nPuedes verla y descargarla aquí: {{link}}\n\n{{chargeText}}{{testNote}}\n\nVijor Networks",
  },
  {
    code: "pago_recibido",
    channel: "whatsapp",
    waTemplateName: "vijor_pago_recibido",
    body: "Recibimos tu pago de ${{amount}} de la factura {{number}}{{methodText}}. ¡Gracias, {{company}}! Tu factura pagada está aquí: {{link}}",
  },
  {
    code: "pago_recibido",
    channel: "email",
    subject: "Recibimos tu pago de la factura {{number}}",
    body: "Hola, {{company}}:\n\nRecibimos tu pago de ${{amount}} de la factura {{number}}{{methodText}}. ¡Gracias!\n\nTu factura pagada está aquí: {{link}}\n\nVijor Networks",
  },
  {
    code: "cobro_fallido",
    channel: "whatsapp",
    waTemplateName: "vijor_cobro_fallido",
    body: "Hola, {{company}}: no pudimos cobrar la factura {{number}} (${{amount}}) con tu {{methodLabel}}. {{nextText}} Si prefieres, págala ahora o cambia tu medio de pago aquí: {{link}}",
  },
  {
    code: "cobro_fallido",
    channel: "email",
    subject: "No pudimos cobrar tu factura {{number}}",
    body: "Hola, {{company}}:\n\nNo pudimos cobrar la factura {{number}} (${{amount}}) con tu {{methodLabel}}. {{nextText}}\n\nSi prefieres, págala ahora o cambia tu medio de pago aquí: {{link}}\n\nVijor Networks",
  },
  {
    code: "factura_vencida",
    channel: "whatsapp",
    waTemplateName: "vijor_factura_vencida",
    body: "Hola, {{company}}: tu factura {{number}} venció el {{dueDate}} y tiene un saldo pendiente de ${{balance}}. Puedes pagarla con Yappy o tarjeta aquí: {{link}}\nSi ya pagaste, escríbenos por aquí y lo revisamos.",
  },
  {
    code: "factura_vencida",
    channel: "email",
    subject: "Tu factura {{number}} está vencida",
    body: "Hola, {{company}}:\n\nTu factura {{number}} venció el {{dueDate}} y tiene un saldo pendiente de ${{balance}}.\n\nPuedes pagarla con Yappy o tarjeta aquí: {{link}}\n\nSi ya pagaste, responde este correo y lo revisamos.\n\nVijor Networks",
  },
  {
    code: "aviso_suspension",
    channel: "whatsapp",
    waTemplateName: "vijor_aviso_suspension",
    body: "Aviso de suspensión de Vijor Networks\nHola, {{company}}: tu factura {{number}} tiene {{days}} días de vencida, con un saldo de ${{balance}}. Si no se paga antes del {{suspensionDate}}, ese día suspenderemos el servicio, como indica la cláusula «Suspensión» de tu contrato: no atenderemos solicitudes ni haremos visitas hasta que se regularice el pago. Puedes pagar aquí: {{link}}\nEn cuanto se registre el pago, el servicio se reactiva de inmediato.",
  },
  {
    code: "aviso_suspension",
    channel: "email",
    subject: "Aviso de suspensión del servicio: factura {{number}}",
    body: "Hola, {{company}}:\n\nTu factura {{number}} tiene {{days}} días de vencida, con un saldo de ${{balance}}.\n\nSi no se paga antes del {{suspensionDate}}, ese día suspenderemos el servicio, como indica la cláusula «Suspensión» de tu contrato: no atenderemos solicitudes ni haremos visitas hasta que se regularice el pago.\n\nPuedes pagar aquí: {{link}}\n\nEn cuanto se registre el pago, el servicio se reactiva de inmediato.\n\nVijor Networks",
  },
  {
    code: "cuenta_suspendida",
    channel: "whatsapp",
    waTemplateName: "vijor_cuenta_suspendida",
    body: "Hola, {{company}}: suspendimos tu servicio de Vijor Networks por un saldo vencido de ${{balance}}. Lo reactivamos de inmediato en cuanto se registre el pago: {{link}}\nSi tienes una emergencia de seguridad, escríbenos igual por aquí.",
  },
  {
    code: "cuenta_suspendida",
    channel: "email",
    version: 2,
    subject: "Suspendimos tu servicio de Vijor Networks",
    body: "Hola, {{company}}:\n\nSuspendimos tu servicio por un saldo vencido de ${{balance}}. Lo reactivamos de inmediato en cuanto se registre el pago:\n{{link}}\n\nSi tienes una emergencia de seguridad, escríbenos igual al +507 6569-0050.\n\nVijor Networks",
  },
  {
    code: "cuenta_reactivada",
    channel: "whatsapp",
    waTemplateName: "vijor_cuenta_reactivada",
    body: "¡Listo, {{company}}! Registramos tu pago y tu servicio de Vijor Networks está activo otra vez. Escríbenos por aquí para cualquier solicitud.",
  },
  {
    code: "cuenta_reactivada",
    channel: "email",
    version: 2,
    subject: "Tu servicio de Vijor Networks está activo otra vez",
    body: "Hola, {{company}}:\n\nRegistramos tu pago y tu servicio está activo otra vez. Escríbenos por WhatsApp al +507 6569-0050 para cualquier solicitud.\n\nVijor Networks",
  },
  {
    code: "nota_credito_emitida",
    channel: "whatsapp",
    waTemplateName: "vijor_nota_credito",
    body: "Hola, {{company}}: emitimos la nota de crédito {{number}} por ${{total}} a tu factura {{invoiceNumber}} ({{reasonText}}). {{refundText}}Puedes verla aquí: {{link}}",
  },
  {
    code: "nota_credito_emitida",
    channel: "email",
    subject: "Nota de crédito {{number}} de Vijor Networks",
    body: "Hola, {{company}}:\n\nEmitimos la nota de crédito {{number}} por ${{total}} a tu factura {{invoiceNumber}} ({{reasonText}}).\n\n{{refundText}}Puedes verla aquí: {{link}}\n\nVijor Networks",
  },
  {
    code: "ticket_abierto_suspendida",
    channel: "whatsapp",
    body: "Hola, {{name}}: recibimos tu mensaje y quedó en el ticket {{number}}. Tu servicio está suspendido por un saldo pendiente, así que por ahora no podemos atenderlo; lo retomamos en cuanto se registre el pago (usa el enlace de tu factura pendiente). Si es una emergencia de seguridad, dínoslo por aquí.",
  },
  // ── internal (§9.3) ─────────────────────────────────────────────────────────
  {
    code: "documento_fiscal_rechazado",
    channel: "whatsapp",
    body: "El proveedor de facturación electrónica rechazó la {{docLabel}} {{number}} de {{company}}: {{code}} — {{message}}. {{retryText}} {{link}}",
  },
  {
    code: "documento_fiscal_rechazado",
    channel: "email",
    subject: "{{docLabelCap}} {{number}} rechazada por el proveedor de facturación electrónica",
    body: "El proveedor de facturación electrónica rechazó la {{docLabel}} {{number}} de {{company}}: {{code}} — {{message}}.\n\n{{retryText}}\n\nÁbrela aquí: {{link}}\n\nFacturación de Vijor Networks",
  },
  {
    code: "cuenta_suspendida_interna",
    channel: "whatsapp",
    body: "Se suspendió el servicio de {{company}} por un saldo vencido de ${{balance}} (facturas {{invoices}}). {{link}}",
  },
  {
    code: "cuenta_suspendida_interna",
    channel: "email",
    subject: "Servicio suspendido: {{company}}",
    body: "Se suspendió el servicio de {{company}} por un saldo vencido de ${{balance}} (facturas {{invoices}}).\n\nCuenta: {{link}}\n\nFacturación de Vijor Networks",
  },
  {
    code: "aviso_suspension_fallido",
    channel: "whatsapp",
    body: "No pudimos entregar el aviso de suspensión de la factura {{number}} a {{company}} por {{channelLabel}} ({{to}}): {{error}}. La suspensión automática no se hará hasta que un aviso llegue: avísale por otro medio y deja constancia. {{link}}",
  },
  {
    code: "aviso_suspension_fallido",
    channel: "email",
    subject: "Aviso de suspensión no entregado · factura {{number}}",
    body: "No pudimos entregar el aviso de suspensión de la factura {{number}} a {{company}} por {{channelLabel}} ({{to}}): {{error}}.\n\nLa suspensión automática no se hará hasta que un aviso llegue: avísale por otro medio y deja constancia.\n\n{{link}}\n\nFacturación de Vijor Networks",
  },
  {
    code: "reembolso_manual",
    channel: "whatsapp",
    body: "Hay que devolver ${{amount}} a {{company}} por transferencia (nota de crédito {{number}}): el pago original fue manual. {{link}}",
  },
  {
    code: "reembolso_manual",
    channel: "email",
    subject: "Reembolso manual pendiente: {{company}}",
    body: "Hay que devolver ${{amount}} a {{company}} por transferencia (nota de crédito {{number}}): el pago original fue manual.\n\n{{link}}\n\nFacturación de Vijor Networks",
  },
  {
    code: "cobro_sin_servicio",
    channel: "whatsapp",
    body: "La factura {{number}} de {{company}} tiene 15 días de vencida (saldo ${{balance}}) y la cuenta ya no tiene servicio activo, así que no hay suspensión posible. Gestiona el cobro directamente. {{link}}",
  },
  {
    code: "cobro_sin_servicio",
    channel: "email",
    subject: "Cobro pendiente sin servicio activo: {{company}}",
    body: "La factura {{number}} de {{company}} tiene 15 días de vencida (saldo ${{balance}}) y la cuenta ya no tiene servicio activo, así que no hay suspensión posible.\n\nGestiona el cobro directamente: {{link}}\n\nFacturación de Vijor Networks",
  },
  {
    code: "reembolso_fallido",
    channel: "whatsapp",
    body: "La pasarela rechazó el reembolso de ${{amount}} a {{company}} (nota de crédito {{number}}): {{error}}. Hay que devolverlo por transferencia. {{link}}",
  },
  {
    code: "reembolso_fallido",
    channel: "email",
    subject: "Reembolso rechazado por la pasarela: {{company}}",
    body: "La pasarela rechazó el reembolso de ${{amount}} a {{company}} (nota de crédito {{number}}): {{error}}.\n\nHay que devolverlo por transferencia: {{link}}\n\nFacturación de Vijor Networks",
  },
];

/** The 16 Phase-4 codes (CONTRACT §9): 10 customer, 6 internal. */
export const BILLING_CUSTOMER_CODES = [
  "medio_pago_solicitud",
  "factura_emitida",
  "pago_recibido",
  "cobro_fallido",
  "factura_vencida",
  "aviso_suspension",
  "cuenta_suspendida",
  "cuenta_reactivada",
  "nota_credito_emitida",
  "ticket_abierto_suspendida",
] as const;
export const BILLING_INTERNAL_CODES = ["documento_fiscal_rechazado", "cuenta_suspendida_interna", "aviso_suspension_fallido", "reembolso_manual", "cobro_sin_servicio", "reembolso_fallido"] as const;

// ── Phase 5: monthly report (CONTRACT §11) ───────────────────────────────────

const PHASE5_TEMPLATES: TemplateDef[] = [
  // ── customer (§11.1) ────────────────────────────────────────────────────────
  {
    // Meta body (2026-11-10) without {{testNote}}: it never has a value in production (8 parameters). Phase 8 keeps this row
    // at v1 (Meta-approved name) until `vijor_reporte_mensual_v2` is approved (REPORTE_MENSUAL_WA_V2, go-live checklist).
    code: "reporte_mensual",
    channel: "whatsapp",
    waTemplateName: "vijor_reporte_mensual",
    waTemplateBody:
      "Hola, {{company}}: ya está tu reporte de {{periodLabel}} con tus tickets, visitas, alertas, respaldos, equipos y facturas.\nTickets atendidos: {{ticketsResolved}} · Respuesta a tiempo: {{slaText}} · Visitas en sitio: {{visitsDone}}\nDescárgalo aquí: {{link}} (el enlace vence el {{expires}}). También lo encuentras en tu portal: {{portalUrl}}",
    version: 1,
    body: "Hola, {{company}}: ya está tu reporte de {{periodLabel}} con tus tickets, visitas, alertas, respaldos, equipos y facturas.\nTickets atendidos: {{ticketsResolved}} · Respuesta a tiempo: {{slaText}} · Visitas en sitio: {{visitsDone}}\nDescárgalo aquí: {{link}} (el enlace vence el {{expires}}). También lo encuentras en tu portal: {{portalUrl}}{{testNote}}",
  },
  {
    // Phase 8 (CONTRACT §8): the commercial report; the technical part is a link to the NetOps report (`technicalLine`).
    code: "reporte_mensual",
    channel: "email",
    version: 2,
    subject: "Tu reporte de {{periodLabel}} — Vijor Networks",
    body: "Hola, {{company}}:\n\nYa está tu reporte mensual de {{periodLabel}}, con tus tickets, visitas y facturas.\n\n- Tickets atendidos: {{ticketsResolved}}\n- Respuesta a tiempo: {{slaText}}\n- Visitas en sitio: {{visitsDone}}\n- Saldo vencido: ${{overdueBalance}}{{technicalLine}}\n\nDescárgalo aquí: {{link}}\nEl enlace vence el {{expires}}. También lo encuentras en tu portal: {{portalUrl}}{{testNote}}\n\nVijor Networks",
  },
  // ── internal (§11.2) ────────────────────────────────────────────────────────
  {
    code: "reporte_mensual_fallido",
    channel: "whatsapp",
    version: 1,
    body: "No se pudo generar el reporte de {{periodLabel}} de {{company}} después de {{attempts}} intentos: {{error}}. Revísalo en el ERP: {{link}}",
  },
  {
    code: "reporte_mensual_fallido",
    channel: "email",
    version: 1,
    subject: "Reporte mensual no generado: {{company}}",
    body: "No se pudo generar el reporte de {{periodLabel}} de {{company}} después de {{attempts}} intentos.\n\nError: {{error}}\n\nRevísalo en el ERP: {{link}}\n\nVijor Networks",
  },
];

/**
 * Phase 8 (CONTRACT §8, critique M5): the WhatsApp reporte_mensual v2 text, **prepared, not shipped** (unused). Sending a
 * template name Meta has not approved fails outside the 24-hour window, so the WhatsApp row stays v1. Enable after Meta
 * approval of `vijor_reporte_mensual_v2`: replace the v1 WhatsApp row of PHASE5_TEMPLATES with this definition (go-live
 * checklist row "WA `vijor_reporte_mensual_v2` + Meta approval").
 */
export const REPORTE_MENSUAL_WA_V2: TemplateDef = {
  code: "reporte_mensual",
  channel: "whatsapp",
  waTemplateName: "vijor_reporte_mensual_v2",
  waTemplateBody:
    "Hola, {{company}}: ya está tu reporte de {{periodLabel}} con tus tickets, visitas y facturas.\nTickets atendidos: {{ticketsResolved}} · Respuesta a tiempo: {{slaText}} · Visitas en sitio: {{visitsDone}}\nDescárgalo aquí: {{link}} (el enlace vence el {{expires}}). También lo encuentras en tu portal: {{portalUrl}}",
  version: 2,
  body: "Hola, {{company}}: ya está tu reporte de {{periodLabel}} con tus tickets, visitas y facturas.\nTickets atendidos: {{ticketsResolved}} · Respuesta a tiempo: {{slaText}} · Visitas en sitio: {{visitsDone}}\nDescárgalo aquí: {{link}} (el enlace vence el {{expires}}). También lo encuentras en tu portal: {{portalUrl}}{{testNote}}",
};

/** Phase-5 codes (CONTRACT §11.3): 1 customer, 1 internal. */
export const REPORT_CUSTOMER_CODES = ["reporte_mensual"] as const;
export const REPORT_INTERNAL_CODES = ["reporte_mensual_fallido"] as const;

// ── Phase 6: mercadeo and contabilidad (CONTRACT §12.2) ──────────────────────

/** The marketing template: mercadeo sends the rendered text (footer included); notificaciones only wraps it. */
export const MARKETING_TEMPLATE_CODE = "mercadeo_mensaje";

const PHASE6_TEMPLATES: TemplateDef[] = [
  { code: MARKETING_TEMPLATE_CODE, channel: "whatsapp", version: 1, body: "{{body}}" },
  { code: MARKETING_TEMPLATE_CODE, channel: "email", version: 1, subject: "{{subject}}", body: "{{body}}" },
  {
    code: "baja_confirmada",
    channel: "whatsapp",
    version: 1,
    body: "Listo, ya no te enviaremos mensajes promocionales ni de seguimiento a este número. Si eres cliente, seguirás recibiendo los avisos de tus servicios. Si necesitas algo, escríbenos por aquí.",
  },
  {
    code: "contabilidad_asiento_pendiente",
    channel: "whatsapp",
    version: 1,
    body: "Contabilidad — {{kindLabel}} {{document}} sin asiento: {{reason}}. Revísalo en el ERP: {{link}}",
  },
  {
    code: "contabilidad_asiento_pendiente",
    channel: "email",
    version: 1,
    subject: "Asiento pendiente: {{kindLabel}} {{document}}",
    body: "{{kindLabel}} {{document}} del {{date}} quedó sin asiento contable.\n\nMotivo: {{reason}}\n\nRevísalo en el ERP: {{link}}\n\nVijor Networks",
  },
  {
    code: "contabilidad_periodo_cerrado",
    channel: "email",
    version: 1,
    subject: "Cierre contable de {{periodLabel}} — Vijor Networks",
    body: "Hola:\n\nCerramos el período contable de {{periodLabel}}: {{entries}} asientos, débitos ${{debit}} y créditos ${{credit}}.\n\nYa puedes descargar el diario, el balance de comprobación, el mayor y el resumen de ITBMS en el ERP: {{link}}\n\nLo que llegue después se registra en el siguiente período abierto.\n\nVijor Networks",
  },
  {
    code: "contabilidad_periodo_reabierto",
    channel: "whatsapp",
    version: 1,
    body: "Contabilidad — {{who}} reabrió el período {{periodLabel}}. Motivo: {{reason}}. {{link}}",
  },
  {
    code: "contabilidad_periodo_reabierto",
    channel: "email",
    version: 1,
    subject: "Período {{periodLabel}} reabierto — Vijor Networks",
    body: "{{who}} reabrió el período contable de {{periodLabel}}.\n\nMotivo: {{reason}}\n\nLos archivos que descargaste de ese mes pueden cambiar cuando se vuelva a cerrar. Revísalo en el ERP: {{link}}\n\nVijor Networks",
  },
];

/** The five Phase-6 codes (CONTRACT §12.2). */
export const PHASE6_CODES = [MARKETING_TEMPLATE_CODE, "baja_confirmada", "contabilidad_asiento_pendiente", "contabilidad_periodo_cerrado", "contabilidad_periodo_reabierto"] as const;

/**
 * A2 (contract «Reclamos y derechos del usuario», owner 2026-11-21): internal alerts of the 10-business-day clock of a
 * customer claim. They carry Meta template names (business-initiated, usually outside the 24-hour window) so they reach
 * the team's and the owner's phones; e-mail is the reliable copy. Never sent to the customer.
 */
export const A2_CLAIM_TEMPLATES: TemplateDef[] = [
  {
    code: "reclamo_por_vencer",
    channel: "whatsapp",
    waTemplateName: "vijor_reclamo_por_vencer",
    body: "Reclamo {{claimNumber}} (ticket {{number}}) de {{company}}: {{stage}}. La respuesta escrita al cliente vence el {{due}}. Regístrala aquí: {{link}}",
  },
  {
    code: "reclamo_por_vencer",
    channel: "email",
    subject: "Reclamo {{claimNumber}} · {{stage}}",
    body: "Reclamo {{claimNumber}} (ticket {{number}}) de {{company}}: {{stage}}.\n\nAsunto: {{subject}}\n\nLa respuesta escrita al cliente vence el {{due}} (10 días hábiles desde que lo recibimos). Envíala y regístrala en el ERP con «Registrar respuesta escrita»: {{link}}\n\nMesa de ayuda de Vijor Networks",
  },
  {
    code: "reclamo_vencido",
    channel: "whatsapp",
    waTemplateName: "vijor_reclamo_vencido",
    body: "Reclamo {{claimNumber}} (ticket {{number}}) de {{company}} vencido sin respuesta escrita: el plazo de 10 días hábiles terminó el {{due}}. El cliente puede acudir a la ASEP. Respóndele y regístralo ya: {{link}}",
  },
  {
    code: "reclamo_vencido",
    channel: "email",
    subject: "Reclamo {{claimNumber}} vencido sin respuesta escrita",
    body: "El reclamo {{claimNumber}} (ticket {{number}}) de {{company}} no tiene respuesta escrita y su plazo de 10 días hábiles terminó el {{due}}.\n\nAsunto: {{subject}}\n\nEl cliente puede acudir a la Autoridad Nacional de los Servicios Públicos (ASEP). Respóndele por escrito cuanto antes y regístralo en el ERP: {{link}}\n\nMesa de ayuda de Vijor Networks",
  },
];

/** {{stage}} of reclamo_por_vencer: the business days actually left (a claim registered late can start with fewer than 3). */
export function claimStageText(stage: "por_vencer" | "ultimo_dia", businessDaysLeft: number): string {
  if (stage === "ultimo_dia" || businessDaysLeft <= 1) return "hoy es el último día hábil para responder";
  return `quedan ${businessDaysLeft} días hábiles para responder`;
}

/** A4 (Phase 9, ADR-0018): templates of the 2027 services proposal (Meta template vijor_propuesta_servicios to register). */
export const A4_SERVICES_TEMPLATES: TemplateDef[] = [
  // A4 (Phase 9): a 2027 services proposal — the two fixed lines (monthly / one-time, each with its period) before the link
  {
    code: "propuesta_servicios",
    channel: "whatsapp",
    waTemplateName: "vijor_propuesta_servicios",
    body: "Hola {{name}}, aquí está tu propuesta {{number}} de Vijor Networks.\nPago mensual (MRC): US${{mrcTotal}} al mes, ITBMS incluido.\nPago único (NRC): US${{nrcTotal}} una sola vez, instalación y equipos.\nVer la propuesta y aceptarla: {{link}}\nVálida hasta el {{validUntil}}. Te atiende {{seller}}.",
  },
  {
    code: "propuesta_servicios",
    channel: "email",
    subject: "Tu propuesta {{number}} de Vijor Networks",
    body: "Hola {{name}},\n\nPago mensual (MRC): US${{mrcTotal}} al mes, ITBMS incluido.\nPago único (NRC): US${{nrcTotal}} una sola vez, instalación y equipos.\n\nAquí está tu propuesta {{number}}: {{link}}\n\nVálida hasta el {{validUntil}}. Para aceptarla, entra al enlace y completa los datos de tu empresa. Si tienes dudas, responde este correo; te atiende {{seller}}.\n\nVijor Networks",
  },
];

/** Phase O3: the self-diagnosis link, sent from the ERP through Vijor's WhatsApp (never the salesperson's phone). */
const O3_TEMPLATES: TemplateDef[] = [
  {
    code: "autodiagnostico_enlace",
    channel: "whatsapp",
    waTemplateName: "vijor_autodiagnostico",
    body: "Hola {{name}}, te compartimos el autodiagnóstico gratis de Vijor Networks: revisa la conexión de tu negocio en 3 minutos desde tu celular. {{link}}",
  },
  {
    code: "acta_instalacion",
    channel: "email",
    subject: "Acta de instalación y recepción de tu servicio · Vijor Networks",
    body: "Hola {{name}},\n\nTe enviamos adjunta el acta de instalación y recepción del servicio del {{day}}, atendida por {{technician}}. Incluye la lista de chequeo, los equipos instalados, la evidencia y tu firma de conformidad.\n\nReferencia: {{number}}\n\nGuárdala: con ella inicia tu servicio. Si tienes alguna duda, responde a este correo.\n\nVijor Networks",
  },
  {
    code: "visita_documento",
    channel: "whatsapp",
    waTemplateName: "vijor_visita_documento",
    body: "Hola, {{name}}: te enviamos a tu correo el {{doc}} de la visita del {{day}} (referencia {{number}}). Si no lo encuentras, revisa la carpeta de spam o respóndenos por aquí.",
  },
  {
    // O4: the signed service form of a finished visit goes attached (PDF); the row's variables.attachment names the file
    code: "visita_formulario",
    channel: "email",
    subject: "Formulario de atención de tu visita · Vijor Networks",
    body: "Hola {{name}},\n\nTe enviamos adjunto el formulario de atención de la visita del {{day}} ({{service}}), atendida por {{technician}}. Incluye el trabajo realizado y la evidencia de la visita.\n\nReferencia: {{number}}\n\nSi tienes alguna duda, responde a este correo.\n\nVijor Networks",
  },
];

export const TEMPLATES: TemplateDef[] = [...PHASE2_TEMPLATES, ...PHASE3_TEMPLATES, ...A1_TEMPLATES, ...PHASE4_TEMPLATES, ...PHASE5_TEMPLATES, ...PHASE6_TEMPLATES, ...A2_CLAIM_TEMPLATES, ...A4_SERVICES_TEMPLATES, ...O3_TEMPLATES];

/** A template row retired by the boot seed: `active = false` at `version` (the last shipped version + 1). */
export interface RetiredTemplate {
  code: string;
  channel: "whatsapp" | "email";
  version: number;
}

/**
 * Phase 8 (CONTRACT §8, D6, ADR-0016): link notices, carrier claims and probe-control alerts are Vijor NetOps's (its own
 * WhatsApp number). The seed sets these 9 rows `active = false` at the bumped version, whoever edited them; rows, bodies,
 * `wa_template_name` and every sent message stay. The Meta names `vijor_enlace_caido`, `vijor_enlace_recuperado` and
 * `vijor_enlace_recuperado_credito` move to NetOps's WhatsApp account (go-live checklist).
 */
export const RETIRED_TEMPLATES: readonly RetiredTemplate[] = [
  { code: "enlace_caido", channel: "whatsapp", version: 2 },
  { code: "enlace_recuperado", channel: "whatsapp", version: 2 },
  { code: "enlace_recuperado_credito", channel: "whatsapp", version: 2 },
  { code: "reclamo_operador", channel: "email", version: 3 },
  { code: "reclamo_operador_credito", channel: "email", version: 2 },
  { code: "monitoreo_sin_control", channel: "whatsapp", version: 2 },
  { code: "monitoreo_sin_control", channel: "email", version: 2 },
  { code: "monitoreo_control_restablecido", channel: "whatsapp", version: 2 },
  { code: "monitoreo_control_restablecido", channel: "email", version: 2 },
];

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

// ── Phase 4 helpers (CONTRACT §9.2, §9.3) ────────────────────────────────────

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** Event money `.amount` ("1234.56", "-12.00") with thousands separators: "1,234.56" (§17 B2, as in A1). */
export function fmtAmount(amount: string): string {
  const negative = amount.startsWith("-");
  const [int = "0", dec] = (negative ? amount.slice(1) : amount).split(".");
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}${grouped}${dec === undefined ? "" : `.${dec}`}`;
}

/** "2026-11" → "noviembre de 2026". */
export function periodLabel(period: string): string {
  const [year = "", month = ""] = period.split("-");
  return `${MONTHS[Number(month) - 1] ?? month} de ${year}`;
}

/** A Panamá calendar date "YYYY-MM-DD" (the event's `dueDate`, §17 H8) → "6 de enero de 2027"; never shifted by a time zone. */
export function dayLabel(ymd: string): string {
  const [year = "", month = "", day = ""] = ymd.split("-");
  return `${Number(day)} de ${MONTHS[Number(month) - 1] ?? month} de ${year}`;
}

/** `periodText` of factura_emitida. */
export function periodText(kind: "mensual" | "alta" | "cierre", period: string | undefined): string {
  if (kind === "alta") return " de inicio de servicio";
  if (kind === "cierre") return " de cierre de tu contrato";
  return period ? ` de ${periodLabel(period)}` : "";
}

/** `chargeText`: automatic (card/ACH on file) or pay on the invoice page; there is no Yappy "solicitud" mode (§17 B4). */
export function chargeText(mode: "automatico" | "manual", methodLabel: string, dueDateLabel: string): string {
  return mode === "automatico" ? `Se cobrará de forma automática con tu ${methodLabel}.` : `Puedes pagarla con Yappy o tarjeta en el mismo enlace hasta el ${dueDateLabel}.`;
}

export const TEST_DOCUMENT_NOTE = "\n(Documento de prueba sin validez fiscal.)";

export function testNote(pacSimulated: boolean): string {
  return pacSimulated ? TEST_DOCUMENT_NOTE : "";
}

/** `methodText` of pago_recibido: " con tu {{methodLabel}}" or empty (manual payment). */
export function methodText(methodLabel: string | undefined): string {
  const text = methodLabel?.trim();
  return text ? ` con tu ${text}` : "";
}

/** `nextText` of cobro_fallido; `nextAttempt` = dateLabel + " a las 9:00 a. m.". */
export function nextText(final: boolean, nextAttemptAt: string | undefined): string {
  if (final) return "Ya no haremos más intentos automáticos con ese medio de pago.";
  return nextAttemptAt ? render("Lo intentaremos de nuevo el {{nextAttempt}}.", { nextAttempt: `${fmtDate(nextAttemptAt)} a las 9:00 a. m.` }) : "";
}

export const SETUP_REASON_TEXT: Record<"alta" | "fallo" | "manual", string> = {
  alta: "para que tus facturas se cobren solas cada mes, necesitamos tu medio de pago.",
  fallo: "no pudimos cobrar con tu medio de pago actual y necesitamos uno nuevo para tus próximas facturas.",
  manual: "aquí tienes el enlace que pediste para registrar o cambiar tu medio de pago.",
};

/** Credit-note reason for the customer; never names an SLA credit (A1 rule). */
export const CREDIT_NOTE_REASON_TEXT: Record<"garantia" | "terminacion" | "ajuste" | "credito_sla", string> = {
  garantia: "garantía del primer mes",
  terminacion: "días no prestados por la terminación del contrato",
  ajuste: "ajuste de tu facturación",
  credito_sla: "ajuste de tu facturación al cierre del contrato",
};

/** Fallback method label when the event carries none (`methodLabel` is optional on every billing event). */
export const PAYMENT_CHANNEL_LABEL: Record<"tarjeta" | "ach" | "yappy" | "manual", string> = {
  tarjeta: "tarjeta",
  ach: "cuenta bancaria (ACH)",
  yappy: "cuenta de Yappy",
  manual: "medio de pago",
};

/** True for "0.00", "-0.00", "0". */
export function isZeroAmount(amount: string): boolean {
  return /^-?0+(\.0+)?$/.test(amount);
}

/** `refundText` of nota_credito_emitida ([LEGAL L5]); none or a zero refund → empty. */
export function refundText(refund: { amount: string; status: "pendiente" | "aprobado" | "manual"; methodLabel: string } | undefined): string {
  if (!refund || isZeroAmount(refund.amount)) return "";
  const amount = fmtAmount(refund.amount);
  return refund.status === "manual"
    ? `Te devolveremos $${amount} por transferencia; te escribimos para coordinarlo. `
    : `Devolvimos $${amount} a tu ${refund.methodLabel}; puede tardar unos días en reflejarse. `;
}

export const DOC_LABEL: Record<"factura" | "nota_credito", string> = { factura: "factura", nota_credito: "nota de crédito" };

export function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function retryText(retryable: boolean): string {
  return retryable ? "Seguimos reintentando; revisa la conexión con el proveedor." : "Corrige los datos y reenvíala desde el ERP.";
}

/** ERP invoice page for internal billing messages. */
export function invoiceLink(erpUrl: string, invoiceId: string): string {
  return `${erpUrl.replace(/\/+$/, "")}/facturacion/${invoiceId}`;
}

/** ERP account page, billing tab (suspensions, credit notes, refunds). */
export function accountBillingLink(erpUrl: string, accountId: string): string {
  return `${erpUrl.replace(/\/+$/, "")}/clientes/${accountId}?tab=facturacion`;
}

// ── Phase 5 helpers (CONTRACT §11.1, §11.2) ──────────────────────────────────

/** es-PA percent as the report PDF prints it: 66.7 → "66.7 %", 100 → "100 %" (one decimal at most). */
export function fmtPercent(p: number): string {
  return `${String(Math.round(p * 10) / 10)} %`;
}

export const SLA_NONE_TEXT = "sin tickets con tiempo de respuesta";

/** `slaText` of reporte_mensual: the percent, or the no-data text (null = no ticket with a response time). */
export function slaText(slaMetPercent: number | null): string {
  return slaMetPercent === null ? SLA_NONE_TEXT : fmtPercent(slaMetPercent);
}

/**
 * `technicalLine` of the reporte_mensual e-mail v2 (Phase 8): the link to the NetOps technical report of the month when
 * the generated event carries one (`technicalReport.url`), else nothing.
 */
export function technicalLine(url: string | undefined): string {
  const text = url?.trim();
  return text ? `\n- Informe técnico del mes (equipos, respaldos y enlaces): ${text}` : "";
}

export const REPORT_TEST_NOTE = "\n(Reporte de prueba: puede contener datos simulados.)";

/** `testNote` of reporte_mensual: only when the report was generated outside prod (`testData`). */
export function reportTestNote(testData: boolean): string {
  return testData ? REPORT_TEST_NOTE : "";
}

/** The portal's report list (`${PORTAL_URL}/reportes`). */
export function portalReportsLink(portalUrl: string): string {
  return `${portalUrl.replace(/\/+$/, "")}/reportes`;
}

/** ERP account page, reports tab (internal reporte_mensual_fallido). */
export function accountReportsLink(erpUrl: string, accountId: string): string {
  return `${erpUrl.replace(/\/+$/, "")}/clientes/${accountId}?tab=reportes`;
}

// ── Phase 6 helpers (CONTRACT §12.2, §9) ─────────────────────────────────────

export type AccountingKind = "factura" | "pago" | "nota_credito" | "reembolso" | "costo_operador";
export type PendingCode = "rol_sin_cuenta" | "datos_invalidos" | "descuadre" | "documento_simulado" | "factura_desconocida";

/** `kindLabel` of contabilidad_asiento_pendiente: payments and refunds are followed by their invoice / credit note number. */
export const ACCOUNTING_KIND_LABEL: Record<AccountingKind, string> = {
  factura: "Factura",
  pago: "Pago de",
  nota_credito: "Nota de crédito",
  reembolso: "Reembolso de",
  // A2: the document number is the site whose carrier penalty Vijor absorbed
  costo_operador: "Penalidad del operador absorbida en",
};

/** "Concepto" of each role of the default chart (§9), shown when a role has no account. */
export const ACCOUNTING_ROLE_LABEL: Record<string, string> = {
  banco_principal: "Cobros registrados a mano",
  por_liquidar_tarjeta: "Cobros con tarjeta por liquidar",
  por_liquidar_ach: "Cobros por ACH por liquidar",
  por_liquidar_yappy: "Cobros por Yappy por liquidar",
  cxc_clientes: "Cuentas por cobrar de clientes",
  itbms_retenido_tarjeta: "ITBMS retenido en cobros con tarjeta",
  itbms_retenido_clientes: "ITBMS retenido por clientes",
  itbms_por_pagar: "ITBMS de ventas",
  reembolsos_por_pagar: "Reembolsos pendientes de pago manual",
  ingreso_soporte: "Ingresos de soporte (plan y usuarios)",
  ingreso_conecta: "Ingresos de Conecta",
  ingreso_instalacion: "Ingresos de instalación",
  ingreso_visitas: "Ingresos de visitas adicionales",
  ingreso_terminacion: "Cargos por terminación",
  descuento_combo: "Descuento combo",
  credito_sla: "Créditos por SLA en factura",
  descuento_otros: "Otros descuentos",
  nc_garantia: "Notas de crédito por garantía",
  nc_terminacion: "Notas de crédito por terminación",
  nc_ajuste: "Notas de crédito por ajuste",
  nc_credito_sla: "Notas de crédito por SLA",
  comisiones_cobro: "Comisiones de cobro",
  gasto_penalidad_operador: "Penalidades de operadores absorbidas (garantía del primer mes)",
  cxp_operadores: "Cuentas por pagar a operadores de telecomunicaciones",
  // A3 (ADR-0017)
  ingreso_productos: "Ingresos por venta de equipos, licencias y proyectos",
};

export const PENDING_REASON_TEXT: Record<Exclude<PendingCode, "rol_sin_cuenta">, string> = {
  datos_invalidos: "los montos del documento no coinciden entre sí",
  descuadre: "el asiento no cuadra",
  documento_simulado: "es un documento de prueba y este ambiente es producción",
  factura_desconocida: "no encontramos la factura de este documento",
};

/** `reason` of contabilidad_asiento_pendiente; an unknown role key is shown as is. */
export function pendingReasonText(code: PendingCode, missingRoles: readonly string[] | undefined): string {
  if (code !== "rol_sin_cuenta") return PENDING_REASON_TEXT[code];
  const labels = (missingRoles ?? []).map((r) => ACCOUNTING_ROLE_LABEL[r] ?? r);
  return `falta asignar una cuenta a: ${labels.join(", ")}`;
}

/** ERP accounting page on a tab (`pendientes`, `periodos`, `exportar&periodo=…`). */
export function accountingLink(erpUrl: string, tab: string): string {
  return `${erpUrl.replace(/\/+$/, "")}/contabilidad?tab=${tab}`;
}
