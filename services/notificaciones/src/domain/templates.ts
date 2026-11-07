/**
 * Message templates (Spanish of Panamá, "tú", no technical acronyms) and the
 * rendering rule. Seeded into `templates` on boot; the ERP edits them later.
 * Variables: {{name}}. Missing variables render empty (never "undefined").
 */
export interface TemplateDef {
  code: string;
  channel: "whatsapp" | "email";
  subject?: string;
  body: string;
}

export const TEMPLATES: TemplateDef[] = [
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
    body: "{{name}}, tu contrato {{number}} con Vijor Networks está listo para firmar: {{link}}\nLa firma es con un código que te enviamos por WhatsApp o correo. Toma 2 minutos.",
  },
  {
    code: "contrato_para_firma",
    channel: "email",
    subject: "Tu contrato {{number}} está listo para firmar",
    body: "Hola {{name}},\n\nTu contrato {{number}} con Vijor Networks está listo para firmar: {{link}}\n\nLa firma es con un código que te enviamos por WhatsApp o correo. Toma 2 minutos.\n\nVijor Networks",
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
    body: "¡Bienvenido a Vijor Networks, {{company}}! Desde hoy somos tu proveedor de internet y tu departamento de TI.\n\nEsto es lo que puedes hacer desde ahora:\n• Escribirnos por este WhatsApp para cualquier solicitud o problema: cada mensaje queda registrado con un número de seguimiento.\n• Llamarnos al +507 6112-4242 en horario hábil (lunes a viernes de 8:00 a. m. a 6:00 p. m., sábados de 8:00 a. m. a 12:00 m. solo remoto).\n• Coordinar por aquí la instalación y las visitas en sitio incluidas en tu plan.\n• Recibir tus facturas por correo, con cobro automático.\n• Entrar al portal del cliente con tu usuario (te lo enviamos por separado) para ver tus tickets, facturas y equipos a medida que lo vayamos activando.\n\nTu contrato firmado quedó guardado; puedes pedirlo por aquí cuando quieras. Gracias por confiar en nosotros.",
  },
  {
    code: "bienvenida_cliente",
    channel: "email",
    subject: "Bienvenido a Vijor Networks",
    body: "¡Bienvenido a Vijor Networks, {{company}}!\n\nDesde hoy somos tu proveedor de internet y tu departamento de TI. Esto es lo que puedes hacer desde ahora:\n\n- Escribirnos por WhatsApp al +507 6112-4242 para cualquier solicitud o problema: cada mensaje queda registrado con un número de seguimiento.\n- Llamarnos en horario hábil (lunes a viernes de 8:00 a. m. a 6:00 p. m., sábados de 8:00 a. m. a 12:00 m. solo remoto).\n- Coordinar la instalación y las visitas en sitio incluidas en tu plan.\n- Recibir tus facturas por correo, con cobro automático.\n- Entrar al portal del cliente con tu usuario (te lo enviamos por separado).\n\nTu contrato firmado quedó guardado; puedes pedirlo cuando quieras.\n\nVijor Networks",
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

export function render(body: string, vars: Record<string, string | number | null | undefined>): string {
  return body.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key: string) => {
    const v = vars[key];
    return v === null || v === undefined ? "" : String(v);
  });
}

/** Phone as WhatsApp expects it (E.164 digits, no +). */
export function waId(phone: string): string {
  return phone.replace(/[^\d]/g, "");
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
