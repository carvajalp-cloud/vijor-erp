import { faqItems } from "@/components/home/home-bottom";
import type { HomeCtx } from "@/components/home/home-ui";
import { flagOn } from "@/components/promise";
import { getServices } from "@/lib/catalogo";
import { publicEnv } from "@/lib/env";
import { SERVERS_SLUG } from "@/lib/fichas";
import { CONTRACT_MONTHS, GUARANTEE_DAYS, INSTALLMENTS, NOTICE_DAYS, bonoOpen, homePrices, installment, usd, waLink } from "@/lib/home";
import { t } from "@/lib/t";

const h = t.home2027;
const SITE = "https://vijornetworks.com";

export const dynamic = "force-static";

interface Item {
  code: string;
  title: string;
  text: string;
  unit: string;
  alt?: { title?: string; text?: string };
}

/**
 * /llms.txt (llmstxt.org) for AI assistants and answer engines: the 2027 offer from the same sources as the home page
 * (prices from catalogo `GET /services`, every promise behind its content flag, copy from es-PA.json). Never names a
 * carrier.
 */
export async function GET(): Promise<Response> {
  const [services, bonoFlag, garantia, cuotas, asistente, reporte, fundadores] = await Promise.all([
    getServices(),
    flagOn("bono_primer_mes_2027"),
    flagOn("garantia_30_dias"),
    flagOn("instalacion_3_cuotas"),
    flagOn("asistente_whatsapp_24_7"),
    flagOn("reporte_mensual_automatico"),
    flagOn("instalacion_gratis_fundadores"),
  ]);
  const bono = bonoOpen(bonoFlag);
  const p = homePrices(services);
  const ctx: HomeCtx = { p, f: { bono, garantia, cuotas, asistente, reporte, fundadores }, wa: publicEnv.whatsapp, waGeneral: waLink(publicEnv.whatsapp, h.wa.diagnostico) };
  const priceFor: Record<string, string | null> = { vigilado: p.vigilado, respaldo: p.respaldo, seguridad: p.seguridad, asistente_365: p.asistente, wifi_resenas: p.wifi };

  const lines: string[] = [];
  lines.push("# Vijor Networks", "");
  lines.push(`> ${h.metaDescription}`, "");
  lines.push(
    "- Empresa panameña desde 2009: Vijor Networks, S.A. (RUC 155586305-2-2014 DV26), San Francisco, Ciudad de Panamá.",
    "- Concesión No. 500 de la Autoridad Nacional de los Servicios Públicos para el Servicio de Reventa de Servicios de Telecomunicaciones (Resolución AN No. 20172-Telco del 21 de abril de 2025).",
    "- Para pequeñas y medianas empresas: tiendas, restaurantes, cafés, clínicas, oficinas y comercios con una o varias sedes.",
    "- No es internet nuevo: vigilamos y cuidamos el internet que el negocio ya paga, con cualquier proveedor.",
    `- Contacto: WhatsApp y teléfono +507 6569-0050, ventas@vijornetworks.com, ${SITE}`,
    "",
  );

  lines.push("## Servicios 2027", "");
  for (const it of h.services.items as Item[]) {
    const useAlt = it.code === "asistente_365" && !asistente && it.alt;
    const title = useAlt ? (it.alt?.title ?? it.title) : it.title;
    const text = useAlt ? (it.alt?.text ?? it.text) : it.text;
    const price = priceFor[it.code];
    const cost = it.code === "internet_vijor" ? `precio ${it.unit}, se cotiza` : price ? `${usd(price)} ${it.unit} + ITBMS` : "se cotiza";
    lines.push(`- **${title}** (${cost}): ${text}`);
  }
  if (p.instalacion) {
    const quota = cuotas ? ` o ${INSTALLMENTS} cuotas de ${usd(installment(p.instalacion))} sin recargo` : "";
    lines.push(`- **Instalación** (${usd(p.instalacion)} + ITBMS una sola vez${quota}): visita del técnico y equipo de monitoreo y seguridad, que se presta (comodato) mientras dure el servicio.`);
  }
  {
    const sp = t.fichas.servers.plans
      .map((pl) => services.find((x) => x.code === pl.code && x.active)?.price ?? null)
      .filter((x): x is string => !!x)
      .sort((a, b) => Number(a) - Number(b));
    if (sp[0]) lines.push(`- **${t.fichas.servers.name}** (desde ${usd(sp[0])} por servidor al mes + ITBMS): ${t.fichas.servers.tagline}`);
  }
  lines.push("");

  lines.push("## Fichas de cada servicio", "");
  for (const i of t.fichas.items) lines.push(`- [${i.name}](${SITE}/servicios/${i.slug})`);
  lines.push(`- [${t.fichas.servers.name}](${SITE}/servicios/${SERVERS_SLUG})`, "");

  lines.push("## Condiciones", "");
  lines.push(`- Contrato de ${CONTRACT_MONTHS} meses desde la instalación; después sigue mes a mes y se cancela avisando con ${NOTICE_DAYS} días.`);
  if (garantia) lines.push(`- Garantía de ${GUARANTEE_DAYS} días: si no convence, se cancela sin penalidad devolviendo el equipo.`);
  if (bono) lines.push("- Bono de lanzamiento: el primer mes gratis para contratos firmados hasta el 31 de enero de 2027.");
  lines.push(`- Precios en dólares, más ITBMS. Atención en Panamá, Panamá Oeste y Colón.`, "");

  lines.push("## Preguntas frecuentes", "");
  for (const q of faqItems(ctx)) lines.push(`### ${q.q}`, "", q.link ? `${q.a} ${q.link.text}${q.link.after}` : q.a, "");

  lines.push("## Páginas", "");
  lines.push(
    `- [Inicio: servicios 2027 y precios](${SITE}/)`,
    `- [Servicios, paso a paso y con su precio](${SITE}/nuestros-servicios)`,
    `- [Internet para empresas en Panamá](${SITE}/internet-para-empresas)`,
    `- [Cómo funciona](${SITE}/como-funciona)`,
    `- [Según tu tipo de negocio](${SITE}/tu-negocio)`,
    `- [Contrato: plazo, pagos, garantía y cancelación](${SITE}/contrato)`,
    `- [Preguntas frecuentes](${SITE}/preguntas)`,
    `- [Cotizar por correo](${SITE}/cotizar)`,
    `- [Guías](${SITE}/guias)`,
    `- [Problemas comunes de internet y red](${SITE}/problemas)`,
    "",
  );

  return new Response(lines.join("\n"), { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=300" } });
}

