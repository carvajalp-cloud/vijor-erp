import { ITEM_KIND_LABEL, type PriceTerms, type ServicesTerms, isResoldInternet } from "@vijor/events";

import { CONTRACT_TEMPLATE_VERSION, hasServerPlans } from "../../domain/contract.js";
import { SUBPROCESSORS, SUBPROCESSORS_VERSION, SUBPROCESSOR_COUNTRY_PENDING, SUBPROCESSOR_PROVIDER_PENDING } from "../../domain/legal.js";
import { type QuoteLine, itemsOf } from "../../domain/quote.js";
import { installmentAmount } from "../../domain/serviceProposal.js";

import { dateLong, esc, money, page, pctOf, usdMoney } from "./layout.js";

export { CONTRACT_TEMPLATE_VERSION };

export type Review = "pendiente revisión de abogado" | "aprobada por abogado";
export interface Clause {
  key: string;
  heading: string;
  /** HTML (data escaped). */
  text: string;
  review: Review;
}

/** Printed in the header line and in the document footer while any clause is pending (D12). */
export const LEGAL_FOOTER = `Texto pendiente de revisión de abogado (plantilla ${CONTRACT_TEMPLATE_VERSION})`;

const PENDING: Review = "pendiente revisión de abogado";

export interface AccountDraftView {
  company: string;
  ruc: string;
  dv: string;
  legalRepresentative: string;
  billingEmail: string;
  whatsapp: string;
  sites: { name: string; address: string }[];
}

export interface ContractView {
  number: string;
  quoteNumber: string;
  createdAt: Date;
  termMonths: number;
  planName: string;
  users: number;
  visitsIncluded: number;
  lines: QuoteLine[];
  monthlyTotal: string;
  oneTime: string;
  /** A3: the one-time part of the first payment, ITBMS included (quote total − monthly total) */
  oneTimeTotal: string;
  promoCode: string | null;
  internetSites: string[];
  account: AccountDraftView;
  /** A1 */
  priceTerms: PriceTerms | null;
  templateVersion: string | null;
  /** planCode is neither "conecta" nor "productos" (A3) */
  hasSupport: boolean;
  /** The contact with role SECURITY_CONTACT_ROLE, if the customer gave one (D29). */
  securityEmail: string | null;
}

const clause = (key: string, heading: string, text: string): Clause => ({ key, heading, text, review: PENDING });

/** A2: the concession under which Vijor resells the link (Resolución AN No. 20172-Telco of 21 April 2025). */
export const CONCESSION_TEXT =
  "concesión No. 500 para el Servicio de Reventa de Servicios de Telecomunicaciones, otorgada por la Autoridad Nacional de los Servicios Públicos (ASEP) mediante la Resolución AN No. 20172-Telco de 21 de abril de 2025";

/** A2: the Conecta sites split by link modality: (a) link resold by Vijor, (b) the customer's own link managed by Vijor. */
export function linkModalities(sites: readonly string[], t: PriceTerms | null): { resold: NonNullable<PriceTerms["internetLinks"]>; own: string[] } {
  const links = (t?.internetLinks ?? []).filter((l) => sites.includes(l.site));
  const resoldSites = new Set(links.map((l) => l.site));
  return { resold: links, own: sites.filter((s) => !resoldSites.has(s)) };
}

/** A2: response time of Vijor to a customer's claim about the resold link, in business days. */
export const LINK_CLAIM_RESPONSE_BUSINESS_DAYS = 10;
/** A2: cap of Vijor's liability for the resold link of one site, in monthly fees of that link. */
export const LINK_LIABILITY_CAP_MONTHS = 3;

/**
 * A2: market-standard clauses of a B2B resale of a telecommunications link (owner, 2026-11-21: "cláusulas estándares del
 * mercado"), printed only when at least one site has a link resold by Vijor. All pending the lawyer's review.
 */
function resoldLinkClauses(c: ContractView, S: boolean): Clause[] {
  const exitBySla = S
    ? "en los mismos términos y plazos de la cláusula «Salida por incumplimiento reiterado de los niveles de servicio», aplicados a los niveles de servicio que ofrece el operador"
    : "avisando por WhatsApp o por correo dentro de los 30 días siguientes a la última de esas fallas";
  return [
    clause(
      "enlace_plazo",
      "Plazo mínimo y terminación anticipada del enlace",
      `El plazo mínimo de cada enlace provisto por EL PROVEEDOR coincide con el período inicial de ${c.termMonths} meses de este contrato. Si, fuera de la garantía del primer mes y durante ese período inicial, EL CLIENTE termina el contrato o el servicio del enlace de una sede, pagará por ese enlace, como única compensación, la menor de estas dos sumas: (i) las mensualidades del enlace de esa sede que falten para cumplir el plazo mínimo; o (ii) la penalidad que el operador efectivamente cobre a EL PROVEEDOR por la terminación anticipada del enlace de esa sede, debidamente documentada; en ambos casos, más la parte no amortizada de los costos de instalación del enlace que el operador haya cobrado a EL PROVEEDOR por esa sede, calculada en proporción a los meses que falten. Este cargo es proporcional al perjuicio efectivamente sufrido, conforme al principio del artículo 77 de la Ley 45 de 2007, y EL PROVEEDOR entregará a EL CLIENTE el detalle y los documentos que lo sustentan. No hay cargo alguno por la terminación del enlace cuando se debe a un incumplimiento de EL PROVEEDOR, ni cuando el enlace de esa sede presenta 3 o más fallas atribuibles al operador, registradas en tickets de EL CLIENTE, en un período de 90 días; en este último caso EL CLIENTE puede terminar el servicio del enlace ${exitBySla}. Durante un período renovado no aplica cargo por terminación del enlace.`,
    ),
    clause(
      "enlace_creditos",
      "Créditos del operador",
      `Los créditos, bonificaciones o compensaciones por fallas del enlace que el operador efectivamente reconozca a EL PROVEEDOR se trasladan a EL CLIENTE en la factura siguiente a la fecha en que el operador los reconozca, en la proporción que corresponda a la sede afectada. EL PROVEEDOR no otorga créditos propios por fallas, interrupciones o lentitud del enlace${S ? "; los créditos por los tiempos de atención del soporte se rigen únicamente por la cláusula «Niveles de servicio»" : ""}.`,
    ),
    clause(
      "enlace_equipos",
      "Equipos del operador",
      "Los equipos que el operador instale para prestar el enlace, como la ONT, el módem o la antena, son propiedad del operador. EL CLIENTE los custodia en sus instalaciones, no los manipula, traslada ni conecta a otros servicios sin autorización, permite el acceso del operador o de EL PROVEEDOR para su instalación, revisión y retiro, y los devuelve o permite su retiro al terminar el servicio del enlace. EL CLIENTE responde por su pérdida o daño, salvo el desgaste normal por el uso; si el operador cobra a EL PROVEEDOR esa pérdida o ese daño, EL PROVEEDOR podrá facturar a EL CLIENTE el monto cobrado, debidamente documentado.",
    ),
    clause(
      "enlace_uso",
      "Uso del enlace",
      "EL CLIENTE usa el enlace solo para su propia actividad y de forma lícita, y no lo revende ni lo cede a terceros. Está prohibido usarlo para actividades ilícitas, para el envío masivo de mensajes no solicitados (spam), para ataques o accesos no autorizados a redes o sistemas, o de forma que afecte la red del operador o de terceros. EL PROVEEDOR podrá suspender el enlace de la sede afectada ante un uso indebido comprobado o por orden de autoridad competente, avisando a EL CLIENTE por WhatsApp y por correo, con el motivo, antes de la suspensión o, si la urgencia o la orden no lo permiten, en cuanto ocurra; el enlace se restablece cuando cesa la causa. La suspensión por uso indebido no genera créditos a favor de EL CLIENTE ni lo libera del pago del enlace.",
    ),
    clause(
      "enlace_responsabilidad",
      "Limitación de responsabilidad por el enlace",
      `EL PROVEEDOR no responde por el lucro cesante, la pérdida de ingresos, de datos o de oportunidades de negocio, ni por otros daños indirectos o consecuenciales que se deriven de fallas, interrupciones o lentitud del enlace atribuibles al operador. La responsabilidad total de EL PROVEEDOR por el enlace de una sede, por cualquier causa, no excederá un monto igual a ${LINK_LIABILITY_CAP_MONTHS} mensualidades del enlace de esa sede. Estas limitaciones no se aplican en caso de dolo o culpa grave de EL PROVEEDOR, ni en los demás casos en que la ley no las permita.`,
    ),
    clause(
      "enlace_fuerza_mayor",
      "Caso fortuito y fuerza mayor",
      "Ninguna de las partes responde por el incumplimiento de sus obligaciones respecto del enlace cuando se deba a caso fortuito o fuerza mayor, entre ellos desastres naturales, cortes generales de energía, actos de autoridad y los daños a la planta o a la red del operador causados por terceros, como cortes de cable, robo o vandalismo. La parte afectada avisará a la otra en cuanto pueda y, mientras dure el hecho, EL PROVEEDOR gestionará ante el operador el restablecimiento del enlace. El caso fortuito o la fuerza mayor no libera a EL CLIENTE del pago de los servicios efectivamente prestados.",
    ),
    clause(
      "enlace_reclamos",
      "Reclamos y derechos del usuario",
      `EL CLIENTE puede presentar a EL PROVEEDOR reclamos sobre el enlace, su calidad o su facturación por WhatsApp o por correo. EL PROVEEDOR registrará cada reclamo con un número y le dará respuesta por escrito en un plazo máximo de ${LINK_CLAIM_RESPONSE_BUSINESS_DAYS} días hábiles desde su recepción. Si EL CLIENTE no queda conforme con la respuesta, o no la recibe en ese plazo, puede acudir a la Autoridad Nacional de los Servicios Públicos (ASEP) conforme a la normativa vigente de protección de los usuarios de los servicios de telecomunicaciones.`,
    ),
    clause(
      "enlace_datos",
      "Datos compartidos con el operador",
      "Para instalar, operar y dar soporte al enlace, EL PROVEEDOR comparte con el operador de cada sede solo los datos necesarios, como la razón social de EL CLIENTE, la dirección de la sede y el nombre y el teléfono del contacto en sitio. EL CLIENTE autoriza ese uso a los efectos del literal (d) del Anexo B; el tratamiento de esos datos se rige por el Anexo B (Tratamiento de datos personales) y por la Ley 81 de 2019 y el Decreto Ejecutivo 285 de 2021.",
    ),
  ];
}

/** A3: business days EL CLIENTE has to report a defect or a missing item after a delivery. */
export const DELIVERY_REVIEW_BUSINESS_DAYS = 5;
/** A3: workmanship warranty of installation work, in calendar days from its acceptance. */
export const WORKMANSHIP_WARRANTY_DAYS = 30;

/**
 * A3 (owner 2026-11-21: "cláusulas estándares del mercado" for a sale): printed only when the contract has product and
 * service lines. All pending the lawyer's review.
 */
function itemClauses(c: ContractView, t: PriceTerms | null): Clause[] {
  const { all, oneTime, monthly } = itemsOf(t);
  const detail = all
    .map((i) => `${esc(ITEM_KIND_LABEL[i.kind])}: ${esc(i.description)} (${i.qty} × ${esc(money(i.unitPrice))} más ITBMS, ${i.billing === "mensual" ? "cada mes" : "pago único"})`)
    .join("; ");
  const billing = [
    oneTime.length > 0 ? "Los de pago único se facturan una sola vez, con la primera factura después de la firma, junto con la instalación si la hay." : "",
    monthly.length > 0 ? "Los mensuales se facturan cada mes por adelantado junto con la mensualidad, en proporción a los días del primer mes, y siguen la vigencia y la renovación de este contrato." : "",
  ]
    .filter(Boolean)
    .join(" ");
  const out: Clause[] = [
    clause(
      "productos",
      "Otros productos y servicios",
      `EL PROVEEDOR vende o presta a EL CLIENTE los siguientes productos y servicios, al precio unitario indicado: ${detail}. Estos precios son los de la cotización ${esc(c.quoteNumber)}, no llevan el descuento combo y la garantía del primer mes no los comprende. ${billing}`,
    ),
    clause(
      "entrega",
      "Entrega y aceptación",
      `EL PROVEEDOR entrega los equipos y materiales en la sede de EL CLIENTE que acuerden las partes y hace los trabajos en las fechas que coordinen. En cada entrega o al terminar cada trabajo, EL CLIENTE recibe un detalle de lo entregado o realizado. EL CLIENTE tiene ${DELIVERY_REVIEW_BUSINESS_DAYS} días hábiles desde la entrega para revisar y avisar por WhatsApp o por correo cualquier faltante, daño visible o defecto; si no avisa en ese plazo, la entrega o el trabajo se tiene por aceptado, sin perjuicio de las garantías de las cláusulas siguientes. Un faltante o un defecto avisado a tiempo se repone o se corrige sin costo para EL CLIENTE.`,
    ),
    clause(
      "propiedad_riesgo",
      "Propiedad y riesgo",
      "La propiedad de los equipos y materiales vendidos y el riesgo de su pérdida o daño pasan a EL CLIENTE con su entrega en la sede acordada; hasta la entrega, el riesgo es de EL PROVEEDOR. Los equipos que EL PROVEEDOR entrega en comodato para Conecta no se venden y siguen siendo de su propiedad.",
    ),
    clause(
      "garantia_fabricante",
      "Garantía de los equipos",
      "Los equipos y materiales vendidos tienen la garantía de su fabricante, en sus términos y por su plazo, que EL PROVEEDOR traslada a EL CLIENTE. Durante ese plazo, EL PROVEEDOR recibe los reportes de falla de EL CLIENTE, presenta y da seguimiento al reclamo ante el fabricante o su distribuidor y coordina la reparación o el reemplazo. EL PROVEEDOR no da sobre los equipos una garantía propia distinta de la del fabricante. La garantía no cubre daños por mal uso, golpes, líquidos o variaciones eléctricas, ni los causados por reparaciones o modificaciones hechas por terceros.",
    ),
    clause(
      "garantia_trabajos",
      "Garantía de los trabajos de instalación",
      `Los trabajos de instalación, configuración y cableado que haga EL PROVEEDOR tienen una garantía de ${WORKMANSHIP_WARRANTY_DAYS} días calendario desde su aceptación: si en ese plazo aparece una falla causada por la forma en que se hizo el trabajo, EL PROVEEDOR la corrige sin costo. Esta garantía no cubre las fallas de los equipos, que se rigen por la cláusula «Garantía de los equipos», ni las causadas por cambios, traslados o intervenciones de EL CLIENTE o de terceros.`,
    ),
    clause(
      "devoluciones",
      "Devoluciones",
      "Los productos solo se devuelven por un defecto o un faltante avisado conforme a la cláusula «Entrega y aceptación», o por una falla cubierta por la garantía del fabricante; en esos casos EL PROVEEDOR los repone o, si no puede reponerlos, acredita lo pagado por ellos mediante una nota de crédito. No se aceptan devoluciones por cambio de opinión. Las licencias ya activadas y los trabajos ya realizados no se devuelven.",
    ),
    clause(
      "pago_productos",
      "Pago de los productos y servicios",
      `${oneTime.length > 0 ? "Los productos y servicios de pago único se pagan con la primera factura después de la firma del contrato. " : ""}${
        monthly.length > 0 ? "Los productos y servicios mensuales se pagan con cada mensualidad. " : ""
      }Se pagan por el medio de pago que EL CLIENTE acuerde con EL PROVEEDOR (tarjeta, ACH o Yappy), con factura electrónica. Si EL CLIENTE termina el contrato, se le acredita la parte no usada de lo que pagó por adelantado por un producto o servicio mensual; lo de pago único no se reembolsa, salvo lo previsto en la cláusula «Devoluciones».`,
    ),
  ];
  if (all.some((i) => i.kind === "licencias")) {
    out.push(
      clause(
        "licencias",
        "Licencias de software",
        "Las licencias de software, como las de Microsoft 365, se rigen además por los términos de uso de su fabricante, que EL CLIENTE acepta al activarlas. El precio, la cantidad y las condiciones de renovación o de cancelación de cada licencia pueden estar sujetos a las reglas del fabricante; EL PROVEEDOR avisará a EL CLIENTE cualquier cambio que el fabricante aplique antes de que tenga efecto en su factura. EL CLIENTE usa las licencias solo para su propia actividad y no las cede a terceros.",
      ),
    );
  }
  return out;
}

/**
 * A4 (Phase 9, ADR-0018), template 2027-01-A4: the 2027 services. Pending lawyer review. The carriers of the Internet
 * Vijor links are named here (and only here); no speed, no SLA credit, no time promise.
 */
function servicesClauses(c: ContractView, s: ServicesTerms): Clause[] {
  const links = s.lines.filter((l) => isResoldInternet(l.code) && l.link);
  const services = s.lines.filter((l) => l.chargeType === "mrc" && !isResoldInternet(l.code));
  const has = (code: string) => s.lines.some((l) => l.code === code);
  // A5 (Phase 10, template 2027-01-A5): the conditions of the 2027 page
  const k = s.conditions;
  const out: Clause[] = [];
  out.push(
    clause(
      "objeto",
      "Objeto",
      `EL PROVEEDOR prestará a EL CLIENTE, en ${s.sites} sede(s), los servicios mensuales ${esc(services.map((l) => l.description).join("; "))}${links.length > 0 ? ", y el servicio Internet Vijor de la cláusula «Internet Vijor»" : ""}, e instalará en cada sede el equipo incluido, conforme a la cotización ${esc(c.quoteNumber)}, que forma parte de este contrato.`,
    ),
  );
  out.push(
    clause(
      "servicios",
      "Qué incluye cada servicio",
      [
        "Internet vigilado: EL PROVEEDOR vigila la disponibilidad del internet de cada sede, presenta y da seguimiento a los reclamos ante el proveedor del enlace y avisa a EL CLIENTE por WhatsApp.",
        has("respaldo") ? "Siempre en línea: EL PROVEEDOR configura y gestiona el segundo enlace de cada sede para que el servicio pase a él cuando falla el enlace principal." : "",
        has("seguridad") ? "Seguridad administrada: EL PROVEEDOR administra la protección de la red de cada sede contra amenazas y accesos no autorizados y revisa sus alertas." : "",
        has("asistente_365") ? `Asistente por WhatsApp + Microsoft 365 administrado: EL PROVEEDOR administra las cuentas de Microsoft 365 de hasta ${s.users} usuario(s) y atiende sus consultas por WhatsApp. Las licencias de Microsoft no están incluidas salvo que aparezcan como línea aparte.` : "",
        has("wifi_resenas") ? "Wifi de clientes con reseñas: EL PROVEEDOR configura y administra una red wifi para los clientes de EL CLIENTE que les invita a dejar una reseña; los puntos de acceso se cotizan aparte." : "",
        s.usesOwnInternet ? "En las sedes que usan su internet actual, EL CLIENTE contrata y paga ese internet a su proveedor; EL PROVEEDOR no lo factura ni garantiza su velocidad o disponibilidad." : "",
      ]
        .filter(Boolean)
        .join(" "),
    ),
  );
  if (links.length > 0) {
    const detail = links.map((l) => `sede ${l.site}${l.code === "internet_empresarial" ? " (enlace dedicado, Internet empresarial)" : ""}${l.link?.role === "segundo" ? " (segundo enlace)" : ""}, operador ${esc(l.link?.carrier ?? "")}, ${esc(usdMoney(l.unitPrice))} mensuales más ITBMS`).join("; ");
    out.push(
      clause(
        "internet_vijor",
        "Internet Vijor",
        `EL PROVEEDOR es titular de la ${CONCESSION_TEXT}, y bajo esa concesión, y con el convenio de reventa vigente con cada operador, revende a EL CLIENTE el servicio de internet siguiente: ${detail}. Cada enlace lo presta el operador indicado, del que EL PROVEEDOR lo adquiere; sus niveles de servicio son los que ese operador ofrece, y EL PROVEEDOR no promete una velocidad ni niveles de servicio propios sobre el enlace. EL PROVEEDOR recibe los reportes de falla y presenta y da seguimiento a los reclamos ante el operador. El precio de cada enlace se mantiene sin cambios durante la vigencia, aunque el operador modifique el precio que cobra a EL PROVEEDOR.`,
      ),
    );
  }
  out.push(
    clause(
      "comodato",
      "Equipo en comodato",
      `El gateway y demás equipos que EL PROVEEDOR instala en cada sede quedan en comodato: siguen siendo propiedad de EL PROVEEDOR, EL CLIENTE los cuida, no los traslada sin avisar y los devuelve al terminar el contrato. Responde por su pérdida o daño, salvo el desgaste normal por el uso${k ? `; el gateway que no se devuelva se cobra a ${esc(usdMoney(k.equipmentReplacementFee))} más ITBMS` : ""}. Los equipos de la línea «equipo» de la cotización se venden a EL CLIENTE y son suyos desde que los paga.`,
    ),
  );
  if (k) {
    out.push(...a5Clauses(s, k));
  } else {
    out.push(
      clause(
        "precio",
        "Precio y forma de pago",
        `EL CLIENTE pagará: (a) el pago mensual (MRC), que se cobra cada mes durante el contrato, de ${esc(usdMoney(s.mrc.total))} al mes (ITBMS incluido); y (b) el pago único (NRC), que se paga una sola vez por la instalación y los equipos, de ${esc(usdMoney(s.nrc.total))} una sola vez (ITBMS incluido), con la primera factura. La primera factura lleva el pago único y el primer mes (${esc(usdMoney(s.nrc.total))} + ${esc(usdMoney(s.mrc.total))} = ${esc(usdMoney(s.firstPayment))}); las siguientes, solo el pago mensual. Los precios de este contrato no cambian durante los ${s.termMonths} meses de vigencia; solo pueden ajustarse para un período de renovación, con aviso escrito de al menos 60 días antes del vencimiento, y si EL CLIENTE no acepta el ajuste puede no renovar sin cargo.`,
      ),
    );
    out.push(
      clause(
        "vigencia",
        "Plazo y renovación",
        `El contrato tiene un plazo de ${s.termMonths} meses desde la firma y se renueva por períodos iguales. EL PROVEEDOR avisa por WhatsApp y por correo al menos 60 días antes de cada vencimiento; EL CLIENTE puede comunicar en cualquier momento antes del vencimiento que no desea renovar, sin cargo.`,
      ),
    );
    out.push(
      clause(
        "terminacion",
        "Terminación anticipada",
        `EL CLIENTE puede terminar el contrato antes de los ${s.termMonths} meses avisando por WhatsApp o por correo; el servicio termina en la fecha que indique, que no puede ser anterior al aviso. En ese caso paga los servicios prestados hasta esa fecha, un cargo único por cancelación anticipada de ${esc(usdMoney(s.earlyCancellationFee))} más ITBMS y devuelve el equipo en comodato. El cargo no se cobra cuando la terminación se debe a un incumplimiento de EL PROVEEDOR, ni durante un período renovado.`,
      ),
    );
  }
  out.push(
    clause(
      "obligaciones",
      "Obligaciones de EL CLIENTE",
      `Permitir la instalación del gateway y de los agentes de los servicios, designar un contacto responsable, facilitar el acceso a sus instalaciones y mantener al día los pagos${s.usesOwnInternet ? "; y, en las sedes con su internet actual, mantenerlo vigente con su proveedor" : ""}.`,
    ),
  );
  out.push(
    clause(
      "suspension",
      "Suspensión",
      `Ante mora superior a 15 días, EL PROVEEDOR podrá suspender el servicio previo aviso por WhatsApp y correo con al menos 48 horas de anticipación, y reactivarlo al regularizarse el pago${links.length > 0 ? " (el internet, sujeto a los tiempos del operador)" : ""}. La suspensión no libera a EL CLIENTE de las sumas vencidas.`,
    ),
  );
  if (hasServerPlans(s.lines)) {
    out.push(clause("servidores", "Servidores", "La vigilancia y la administración de los servidores contratados se rigen por el Anexo C (Servidores), que forma parte integral de este contrato."));
  }
  out.push(...tailClauses(true, false));
  return out;
}

/**
 * A5 (Phase 10): price, term, guarantee, early termination and relocation as the 2027 page states them (texts approved
 * by the owner 2026-12-08). Pending lawyer review, like every legal text.
 */
function a5Clauses(s: ServicesTerms, k: NonNullable<ServicesTerms["conditions"]>): Clause[] {
  const n = k.nrcInstallments;
  const quota = usdMoney(installmentAmount(s.nrc.total, n));
  const once =
    n > 1
      ? `el pago único (NRC) por la instalación y los equipos, de ${esc(usdMoney(s.nrc.total))} (ITBMS incluido), en ${n} cuotas mensuales de ${esc(quota)} sin recargo, una con cada una de las primeras ${n} facturas`
      : `el pago único (NRC) por la instalación y los equipos, de ${esc(usdMoney(s.nrc.total))} (ITBMS incluido), una sola vez con la primera factura`;
  const bono = k.firstMonthFree ? " Bono de lanzamiento: el primer mes del pago mensual va sin costo; si el servicio empieza a mitad de mes, la parte del mes que falta se descuenta de la factura siguiente." : "";
  return [
    clause(
      "precio",
      "Precio y forma de pago",
      `EL CLIENTE pagará: (a) el pago mensual (MRC), que se cobra cada mes por adelantado durante el contrato, de ${esc(usdMoney(s.mrc.total))} al mes (ITBMS incluido); y (b) ${once}.${bono} Los precios de este contrato no cambian durante los primeros ${s.termMonths} meses; después solo pueden ajustarse con aviso escrito de al menos ${k.noticeDays} días, y si EL CLIENTE no acepta el ajuste puede terminar sin cargo.`,
    ),
    clause(
      "vigencia",
      "Plazo",
      `El contrato tiene un plazo de ${s.termMonths} meses desde el inicio del servicio (la instalación). Al terminar ese plazo sigue mes a mes, y cualquiera de las partes puede terminarlo avisando por WhatsApp o por correo con ${k.noticeDays} días de anticipación, sin cargo.`,
    ),
    clause(
      "garantia",
      `Garantía de ${k.guaranteeDays} días`,
      `Si en los primeros ${k.guaranteeDays} días desde la instalación EL CLIENTE no queda conforme, puede terminar el contrato sin penalidad: devuelve el equipo en comodato y EL PROVEEDOR no le cobra nada más.`,
    ),
    clause(
      "terminacion",
      "Terminación anticipada",
      `Pasada la garantía, EL CLIENTE puede terminar el contrato antes de los ${s.termMonths} meses avisando por WhatsApp o por correo; el servicio termina en la fecha que indique, que no puede ser anterior al aviso. En ese caso paga los servicios prestados hasta esa fecha, las mensualidades que falten para completar los ${s.termMonths} meses${n > 1 ? ", las cuotas de instalación pendientes" : ""}${k.firstMonthFree ? " y el mes regalado con el bono de lanzamiento" : ""}, más ITBMS, y devuelve el equipo en comodato. Nada de esto se cobra cuando la terminación se debe a un incumplimiento de EL PROVEEDOR, ni después de los ${s.termMonths} meses.`,
    ),
    clause(
      "traslado",
      "Mudanza",
      `Si EL CLIENTE se muda y en la nueva dirección hay cobertura, EL PROVEEDOR traslada el servicio con una nueva instalación de ${esc(usdMoney(k.relocationFee))} más ITBMS por sede, y el contrato sigue en sus mismos términos. Si no hay cobertura, o si EL CLIENTE cierra el negocio, aplica la terminación anticipada.`,
    ),
  ];
}

/** The clauses of template 2026-11-A3 (A2 + «Otros productos y servicios»), in order, skipping the conditional ones (contract A1 §3.6). Cross-references use headings, never numbers. */
export function clauses(c: ContractView): Clause[] {
  const t = c.priceTerms;
  if (t?.services) return servicesClauses(c, t.services);
  const S = c.hasSupport;
  const C = c.internetSites.length > 0;
  const { resold, own } = linkModalities(c.internetSites, t);
  const R = C && resold.length > 0;
  const O = C && own.length > 0;
  // A3: product and service lines; the clauses about a service (renewal, SLA, suspension, monitoring agent) print only
  // when the contract has a service: support, Conecta or a monthly line
  const items = itemsOf(t);
  const P = items.all.length > 0;
  const SVC = S || C || items.monthly.length > 0;
  const out: Clause[] = [];

  const servicios = [
    S ? `el servicio de soporte de tecnología administrado bajo el plan ${esc(c.planName)} para hasta ${c.users} usuarios` : "",
    C
      ? `el servicio Conecta de internet gestionado en ${c.internetSites.length} sede(s): ${esc(c.internetSites.join("; "))}${R ? `, con el enlace de internet provisto por EL PROVEEDOR en ${esc(resold.map((l) => l.site).join("; "))}` : ""}`
      : "",
    P ? "los productos y servicios de la cláusula «Otros productos y servicios»" : "",
  ]
    .filter(Boolean)
    .join(", y ");
  out.push(clause("objeto", "Objeto", `EL PROVEEDOR ${S || C ? "prestará" : "venderá o prestará"} a EL CLIENTE ${servicios}, conforme a la cotización ${esc(c.quoteNumber)}, que forma parte de este contrato.`));

  if (S) {
    const tail = t?.extraVisitPrice
      ? `EL PROVEEDOR la cotiza antes a ${esc(money(t.extraVisitPrice))} más ITBMS y solo la hace si EL CLIENTE la acepta dentro del plazo que indica la cotización.`
      : "EL PROVEEDOR la cotiza antes de hacerla y solo la hace si EL CLIENTE la acepta dentro del plazo que indica la cotización.";
    const visits =
      c.visitsIncluded > 0
        ? `Incluye ${c.visitsIncluded} visita(s) en sitio al mes en Ciudad de Panamá y alrededores; la visita de mantenimiento preventivo del mes cuenta como una de ellas y las visitas no usadas no se acumulan. Cualquier otra visita en sitio, incluida la que se necesite para atender una falla, es una visita adicional: ${tail}`
        : `No incluye visitas en sitio; cada visita en sitio es una visita adicional: ${tail}`;
    out.push(
      clause(
        "alcance_soporte",
        "Alcance del soporte",
        `Atención remota en horario hábil (lunes a viernes de 8:00 a. m. a 6:00 p. m. y sábados de 8:00 a. m. a 12:00 m., solo remoto) para las computadoras, el correo, la red y los respaldos de EL CLIENTE. ${visits} No incluye la compra de equipos, licencias ni cableado${P ? ", salvo los de la cláusula «Otros productos y servicios»" : ""}.`,
      ),
    );
  }

  if (C) {
    // A2: the modality of each site's link is stated; the own-link text applies only to the sites without a resold link
    const where = (sites: string[]) => (sites.length > 1 && sites.length === c.internetSites.length ? "todas las sedes" : `${sites.length === 1 ? "la sede" : "las sedes"} ${esc(sites.join("; "))}`);
    const modality = [
      R ? `En ${where(resold.map((l) => l.site))}, el enlace de internet lo provee EL PROVEEDOR conforme a la cláusula «Enlace de internet provisto por EL PROVEEDOR».` : "",
      O
        ? `En ${where(own)}, el enlace de internet es propio de EL CLIENTE: EL CLIENTE lo contrata y lo paga directamente a su proveedor de internet, y EL PROVEEDOR lo gestiona; para ese enlace EL PROVEEDOR no factura el servicio de internet y no garantiza su velocidad ni su disponibilidad, que dependen de ese proveedor. EL CLIENTE autoriza expresamente a EL PROVEEDOR a presentar en su nombre y dar seguimiento a los reclamos ante su proveedor de internet, incluida la solicitud de los créditos o compensaciones que la normativa o el contrato de EL CLIENTE con su proveedor reconozcan, y a recibir la información de cada reclamo; para ello EL CLIENTE le entregará los datos de su cuenta con el proveedor y la carta de autorización firmada que el proveedor pida. Los créditos que ese proveedor otorgue corresponden a EL CLIENTE.`
        : "",
    ]
      .filter(Boolean)
      .join(" ");
    out.push(
      clause(
        "conecta",
        "Conecta: internet gestionado por sede",
        `Por cada sede indicada, el servicio Conecta comprende: (i) la entrega en comodato de un router o firewall y de un punto de acceso wifi, que siguen siendo propiedad de EL PROVEEDOR; (ii) su instalación, configuración y administración; (iii) el monitoreo de la disponibilidad del enlace de internet de la sede; y (iv) la gestión de los reclamos por fallas ante el proveedor del enlace. ${modality} El servicio no incluye un enlace de respaldo por red móvil. EL CLIENTE cuidará los equipos en comodato, no los trasladará sin avisar a EL PROVEEDOR y los devolverá al terminar el contrato; responde por su pérdida o daño, salvo el desgaste normal por el uso.`,
      ),
    );
  }

  if (R) {
    const detail = resold.map((l) => `${esc(l.site)} (${l.speedMbps} Mbps, operador ${esc(l.carrier)}, ${esc(money(l.monthlyPrice))} mensuales más ITBMS)`).join("; ");
    out.push(
      clause(
        "enlace_reventa",
        "Enlace de internet provisto por EL PROVEEDOR",
        `EL PROVEEDOR es titular de la ${CONCESSION_TEXT}, y bajo esa concesión revende a EL CLIENTE el enlace de internet de las siguientes sedes: ${detail}. Cada enlace lo presta el operador de telecomunicaciones indicado, del que EL PROVEEDOR lo adquiere; los niveles de servicio del enlace (velocidad, disponibilidad y tiempos de reparación) son los que ese operador ofrece para el servicio contratado, y EL PROVEEDOR no ofrece niveles de servicio propios sobre el enlace. EL PROVEEDOR recibe los reportes de falla del enlace de EL CLIENTE y presenta y da seguimiento a los reclamos ante ese operador. El precio de cada enlace se factura cada mes junto con la mensualidad y no lleva el descuento combo. Aunque el operador modifique el precio que cobra a EL PROVEEDOR, el precio del enlace para EL CLIENTE se mantiene sin cambios durante la vigencia, conforme a la cláusula «Precio y forma de pago»; cualquier ajuste solo puede aplicarse a un período de renovación y se avisa por escrito a EL CLIENTE con al menos 60 días de anticipación al vencimiento.`,
      ),
    );
    out.push(...resoldLinkClauses(c, S));
  }

  if (P) out.push(...itemClauses(c, t));

  /** Set only when the installation was waived and its value is in the snapshot (the waived variants need both). */
  const waivedValue = t?.installationWaived ? t.installationValue : undefined;
  // A3: the one-time product lines are priced in their own clause; the services' one-time part keeps the A2 text
  const once = c.lines.filter((l) => !l.recurring);
  const itemsOnce = Number(once.filter((l) => l.code.startsWith("producto_")).reduce((acc, l) => acc + Number(l.lineTotal), 0).toFixed(2));
  const servicesOnce = Math.max(0, Number((Number(c.oneTime) - itemsOnce).toFixed(2)));
  const install =
    servicesOnce > 0
      ? ` más un pago único de instalación de ${esc(money(servicesOnce))} más ITBMS`
      : waivedValue
        ? `, con instalación sin costo por la promoción de primeros clientes (valor de la instalación: ${esc(money(waivedValue))} más ITBMS, que solo se usa para la cláusula «Terminación anticipada»)`
        : "";
  const extraUsers = S && t?.extraUserPrice ? ` Los usuarios por encima del plan se facturan a ${esc(money(t.extraUserPrice))} mensuales más ITBMS cada uno, según el conteo de equipos del sistema de monitoreo.` : "";
  const itemsPaid = itemsOnce > 0 ? `, y un pago único de ${esc(money(itemsOnce))} más ITBMS por los productos y servicios de pago único de la cláusula «Otros productos y servicios», con la primera factura` : "";
  if (!SVC) {
    out.push(
      clause(
        "precio",
        "Precio y forma de pago",
        `EL CLIENTE pagará ${esc(money(c.oneTimeTotal))} (ITBMS incluido) en un pago único, con la primera factura después de la firma, conforme a la cláusula «Pago de los productos y servicios». Los precios de este contrato no cambian después de la firma.`,
      ),
    );
  } else out.push(
    clause(
      "precio",
      "Precio y forma de pago",
      `EL CLIENTE pagará una mensualidad de ${esc(money(c.monthlyTotal))} (ITBMS incluido)${install}${itemsPaid}. La mensualidad se paga cada mes por el medio de pago que EL CLIENTE acuerde con EL PROVEEDOR (tarjeta, ACH o Yappy), con factura electrónica.${extraUsers} Los precios de este contrato, incluidos los precios unitarios que en él se indican, se mantienen sin cambios durante los ${c.termMonths} meses de vigencia. EL PROVEEDOR solo podrá ajustarlos para un período de renovación, avisando por escrito a EL CLIENTE con al menos 60 días de anticipación al vencimiento; si EL CLIENTE no acepta el ajuste, podrá no renovar sin cargo alguno.`,
    ),
  );

  if (SVC) out.push(
    clause(
      "vigencia",
      "Vigencia y renovación",
      `El contrato tiene una vigencia de ${c.termMonths} meses contados desde la fecha de firma y se renueva automáticamente por períodos iguales. EL PROVEEDOR avisará a EL CLIENTE por WhatsApp y por correo, al menos 60 días antes de cada vencimiento, la fecha de renovación y cómo comunicar que no desea renovar; si los precios fueran a cambiar en la renovación, el aviso indicará los nuevos precios. EL CLIENTE puede comunicar por esos mismos medios, en cualquier momento antes del vencimiento, que no desea renovar, sin cargo alguno. Durante un período renovado, EL CLIENTE puede terminar el contrato en cualquier momento y sin ningún cargo por terminación anticipada, avisando por WhatsApp o por correo; el servicio termina en la fecha que EL CLIENTE indique, que no puede ser anterior al aviso.`,
    ),
  );

  // A3 (owner 2026-11-21): the guarantee covers the support and Conecta fee only, never the product and service lines
  if (S || C) {
    out.push(
      clause(
        "garantia",
        "Garantía del primer mes",
        `Si durante el primer mes de servicio EL CLIENTE no está satisfecho, podrá cancelar el contrato sin penalidad y la mensualidad de ese primer mes no se cobrará (o será acreditada si ya fue cobrada).${
          P ? " Esta garantía no comprende los productos y servicios de la cláusula «Otros productos y servicios», que se rigen por sus propias cláusulas." : ""
        }`,
      ),
    );
  }

  const cases = S
    ? "de los casos previstos en las cláusulas «Vigencia y renovación» y «Salida por incumplimiento reiterado de los niveles de servicio»"
    : "de los casos previstos en la cláusula «Vigencia y renovación»";
  // A2: the resold link has its own minimum-term charge, so the "never unserved fees" promise excepts it explicitly
  const linkException = R ? ", salvo lo previsto para el enlace de internet en la cláusula «Plazo mínimo y terminación anticipada del enlace»" : "";
  const charge = waivedValue
    ? `En ese caso EL CLIENTE paga los servicios prestados hasta esa fecha y un único cargo por terminación anticipada igual al valor de la instalación que recibió sin costo (${esc(money(waivedValue))}), dividido entre ${c.termMonths} y multiplicado por los meses completos que falten para el vencimiento del período inicial de ${c.termMonths} meses. Ese cargo nunca es una suma fija ni incluye mensualidades de servicios no prestados${linkException}, y no se cobra cuando la terminación se debe a un incumplimiento de EL PROVEEDOR.`
    : `En ese caso EL CLIENTE paga solo los servicios prestados hasta esa fecha, sin cargo por terminación anticipada${linkException}.`;
  if (SVC) out.push(
    clause(
      "terminacion",
      "Terminación anticipada",
      `${S || C ? "Fuera de la garantía del primer mes y " : "Fuera "}${cases}, EL CLIENTE puede terminar el contrato antes de su vencimiento en cualquier momento, avisando a EL PROVEEDOR por WhatsApp o por correo; el servicio termina en la fecha que EL CLIENTE indique, que no puede ser anterior al aviso. ${charge}${P ? " La terminación no afecta lo ya entregado ni lo de pago único, que se rigen por la cláusula «Pago de los productos y servicios»." : ""}${C ? " Al terminar, EL CLIENTE devolverá los equipos entregados en comodato." : ""}`,
    ),
  );

  const sla: string[] = [];
  if (S) {
    sla.push(
      "EL PROVEEDOR da respuesta remota en un máximo de 2 horas hábiles y atención en sitio al siguiente día hábil cuando el problema no puede resolverse de forma remota; si esa visita es adicional a las incluidas, se hace en la fecha agendada solo si EL CLIENTE la acepta antes del plazo de la cotización y, si no la acepta, EL PROVEEDOR continúa la atención de forma remota. El plazo de respuesta no corre mientras el ticket espera información o acceso de EL CLIENTE, ni el de atención en sitio cuando EL CLIENTE pide otra fecha, no acepta una visita adicional o no está en el lugar.",
    );
    if (t?.slaCreditPercent) {
      sla.push(
        `Cada ticket en el que el sistema de EL PROVEEDOR registre un incumplimiento de estos tiempos genera a favor de EL CLIENTE un crédito del ${esc(pctOf(t.slaCreditPercent))} % de la mensualidad del plan de soporte de ese mes${t.slaCreditCapPercent ? `, hasta un máximo del ${esc(pctOf(t.slaCreditCapPercent))} % de esa mensualidad` : ""}, que se aplica en la siguiente factura.`,
      );
    }
    sla.push("EL PROVEEDOR entregará a EL CLIENTE el detalle de los tiempos registrados cuando lo solicite.");
  }
  if (C) {
    sla.push(
      `Para Conecta, EL PROVEEDOR abre un ticket y avisa a EL CLIENTE en cuanto su monitoreo detecta una caída del enlace, y gestiona el reclamo ante ${R && O ? "el proveedor del enlace (el operador del enlace provisto por EL PROVEEDOR o el proveedor de internet de EL CLIENTE, según la sede)" : R ? "el operador del enlace provisto por EL PROVEEDOR" : "el proveedor de internet de EL CLIENTE"}; la reparación del enlace corresponde a ese ${R && !O ? "operador" : "proveedor"}.`,
    );
  }
  if (sla.length > 0) out.push(clause("niveles", "Niveles de servicio", sla.join(" ")));

  if (S) {
    out.push(
      clause(
        "salida_sla",
        "Salida por incumplimiento reiterado de los niveles de servicio",
        "Si en un período de 90 días el sistema de EL PROVEEDOR registra 3 o más incumplimientos de los tiempos de la cláusula «Niveles de servicio» en tickets de EL CLIENTE, EL CLIENTE puede terminar el contrato sin penalidad ni cargo por terminación anticipada, avisando por WhatsApp o por correo dentro de los 30 días siguientes al último de esos incumplimientos. La terminación surte efecto en la fecha que EL CLIENTE indique, que no puede ser anterior al aviso, y no afecta los créditos ya generados. EL PROVEEDOR entrega a EL CLIENTE, cuando lo pida, el registro de esos incumplimientos.",
      ),
    );
  }

  out.push(
    clause(
      "obligaciones",
      "Obligaciones de EL CLIENTE",
      S || C
        ? `Permitir la instalación del agente de monitoreo en los equipos cubiertos, designar un contacto responsable, facilitar el acceso a sus instalaciones para las visitas programadas${P ? ", las entregas y los trabajos" : ""} y mantener al día los pagos${O ? `; y, en las sedes con Conecta y enlace propio, mantener vigente con su proveedor el servicio de internet` : ""}.`
        : "Designar un contacto responsable, facilitar el acceso a sus instalaciones para las entregas y los trabajos y mantener al día los pagos.",
    ),
  );
  if (SVC) out.push(
    clause(
      "suspension",
      "Suspensión",
      `Ante mora superior a 15 días, EL PROVEEDOR podrá suspender el servicio previo aviso por WhatsApp y correo, y reactivarlo al regularizarse el pago.${
        R
          ? " Esta regla comprende el enlace de internet provisto por EL PROVEEDOR: el aviso se envía con al menos 48 horas de anticipación a la suspensión, indica el monto adeudado y la fecha a partir de la cual se suspenderá el enlace, y EL CLIENTE puede evitarla pagando dentro de ese plazo; el enlace se reactiva en cuanto el pago se regulariza, sujeto a los tiempos del operador. La suspensión no libera a EL CLIENTE del pago de las sumas vencidas."
          : ""
      }`,
    ),
  );
  out.push(...tailClauses(S || C, P));
  return out;
}

/** The clauses every template ends with (confidentiality to signature). `monitored` = support, Conecta or A4 services. */
function tailClauses(monitored: boolean, P: boolean): Clause[] {
  const S = monitored;
  const C = false;
  const out: Clause[] = [];
  out.push(clause("confidencialidad", "Confidencialidad", "Las partes se obligan a la confidencialidad conforme al Acuerdo de Confidencialidad (Anexo A), que forma parte integral de este contrato."));
  out.push(
    clause(
      "datos_personales",
      "Datos personales",
      "Respecto de los datos personales de los que EL CLIENTE es responsable y a los que EL PROVEEDOR accede para prestar el servicio, EL PROVEEDOR actúa como custodio conforme a la Ley 81 de 2019 y al Decreto Ejecutivo 285 de 2021, en los términos del Anexo B (Tratamiento de datos personales), que forma parte integral de este contrato. Los datos de contacto y de facturación de EL CLIENTE, que EL PROVEEDOR trata como responsable, se rigen por su política de privacidad publicada en vijornetworks.com.",
    ),
  );
  out.push(
    clause(
      "acceso_remoto",
      "Acceso remoto y custodia de credenciales",
      `EL CLIENTE autoriza expresamente a EL PROVEEDOR para que su personal técnico, identificado con una cuenta individual, acceda de forma remota y en sitio a los equipos, sistemas, cuentas y respaldos cubiertos por este contrato con el único fin de prestar el servicio: ${
        S || C
          ? `instalar y operar el agente de monitoreo, abrir sesiones remotas, ejecutar tareas de mantenimiento, actualizaciones y respaldos, ${P ? "instalar y configurar los productos de la cláusula «Otros productos y servicios» " : ""}y atender los tickets de EL CLIENTE`
          : "instalar, configurar y dar soporte a los productos y servicios de la cláusula «Otros productos y servicios», abrir sesiones remotas y atender los reportes de EL CLIENTE"
      }. EL PROVEEDOR no accederá a información de EL CLIENTE más allá de lo necesario para cada tarea y no la copiará, modificará ni eliminará salvo que la tarea lo requiera o EL CLIENTE lo pida. Las contraseñas y demás credenciales que EL CLIENTE entregue se guardan cifradas en una herramienta de gestión de contraseñas, solo las usa el personal autorizado de EL PROVEEDOR, no se envían por mensajes sin cifrar y se eliminan al terminar el contrato o cuando EL CLIENTE las cambie o revoque. Cada sesión remota queda registrada en la herramienta de administración remota de EL PROVEEDOR con la fecha, la hora, el técnico y el equipo, y EL PROVEEDOR entregará ese registro a EL CLIENTE cuando lo solicite. EL CLIENTE puede limitar o revocar esta autorización en cualquier momento por escrito, entendiendo que ello puede impedir la prestación de parte del servicio. Esta autorización se otorga a los efectos de los artículos 289-A a 292-A del Código Penal, en su texto según la Ley 478 de 2025.`,
    ),
  );
  out.push(
    clause(
      "modificaciones",
      "Modificaciones e idioma",
      "Este contrato y sus anexos se celebran en idioma español, que es el único texto que rige. Cualquier modificación requiere el acuerdo escrito de ambas partes, que puede firmarse electrónicamente: EL PROVEEDOR no puede modificar, suspender ni terminar unilateralmente el contrato, salvo en los casos de incumplimiento de EL CLIENTE previstos en él, y el único ajuste de precio posible es el de la cláusula «Precio y forma de pago», para un período de renovación.",
    ),
  );
  out.push(
    clause(
      "ley",
      "Ley aplicable",
      "Este contrato se rige por las leyes de la República de Panamá. Las partes intentarán resolver de buena fe cualquier diferencia; de no lograrlo, se someten a los tribunales ordinarios de la Ciudad de Panamá, sin perjuicio de los derechos que la Ley 45 de 2007 reconoce a EL CLIENTE como consumidor.",
    ),
  );
  out.push(
    clause(
      "firma",
      "Firma electrónica",
      "Las partes firman este contrato con firma electrónica simple: EL CLIENTE, con un código de verificación de un solo uso enviado a su WhatsApp registrado o, solo cuando EL PROVEEDOR lo habilite para este contrato, a su correo registrado; y EL PROVEEDOR, al emitirlo desde su sistema. Las partes reconocen que este método identifica a quien firma e indica su aprobación, y lo aceptan como confiable y apropiado para este contrato, conforme al artículo 8 de la Ley 51 de 2008, modificado por la Ley 82 de 2012. La constancia de firma (fecha y hora; teléfono verificado; nombre, documento de identidad y cargo de quien firma; declaraciones aceptadas; código validado; dirección IP y navegador; huellas SHA-256 del documento presentado y del firmado) forma parte de este contrato, y EL PROVEEDOR envía a EL CLIENTE una copia del documento firmado.",
    ),
  );
  return out;
}

/** Anexo A — items 1 unchanged, 2–5 as A1 §3.7. */
export const ANNEX_A: readonly { heading: string; text: string; review: Review }[] = [
  {
    heading: "Información confidencial",
    text: "Toda información técnica, comercial, financiera o de personal a la que EL PROVEEDOR acceda con ocasión del servicio (configuraciones, contraseñas, documentos, correos, datos de clientes y empleados de EL CLIENTE) es confidencial, así como las condiciones comerciales de este contrato para ambas partes.",
    review: PENDING,
  },
  { heading: "Uso permitido", text: "La información confidencial se usa solo para prestar el servicio contratado y no se divulga a terceros, salvo a los subprocesadores del Anexo B, bajo obligaciones equivalentes.", review: PENDING },
  {
    heading: "Accesos",
    text: "Cada acceso remoto de EL PROVEEDOR a los sistemas de EL CLIENTE se rige por la cláusula «Acceso remoto y custodia de credenciales» y queda registrado; EL PROVEEDOR entregará ese registro a EL CLIENTE cuando lo solicite y, cuando el portal del cliente esté disponible, EL CLIENTE también podrá consultarlo allí.",
    review: PENDING,
  },
  { heading: "Vigencia", text: "Esta obligación se mantiene durante el contrato y por tres (3) años después de su terminación; para los datos personales, la obligación no vence (Anexo B).", review: PENDING },
  { heading: "Devolución", text: "Al terminar el contrato, EL PROVEEDOR devuelve o elimina la información de EL CLIENTE según el literal (e) del Anexo B.", review: PENDING },
];

/** Anexo B — Tratamiento de datos personales (A1 §3.7); the subprocessor table follows item (d). */
export const ANNEX_B: readonly { key: string; heading: string; text: string; review: Review }[] = [
  {
    key: "objeto",
    heading: "Partes y objeto",
    text: "Para prestar el servicio, EL PROVEEDOR accede a datos personales de los que EL CLIENTE es responsable, por ejemplo datos de sus empleados, clientes y proveedores contenidos en equipos, correos, sistemas y respaldos. Respecto de esos datos, EL CLIENTE es el responsable del tratamiento y EL PROVEEDOR actúa como custodio, y los trata únicamente para prestar el servicio contratado. Este anexo es el contrato escrito que exigen los artículos 47 a 49 del Decreto Ejecutivo 285 de 2021.",
    review: PENDING,
  },
  {
    key: "a",
    heading: "(a) Instrucciones y medidas de seguridad",
    text: "EL PROVEEDOR trata los datos solo según este contrato y las instrucciones documentadas de EL CLIENTE, que pueden darse por escrito, por correo o por el canal de tickets; si una instrucción le parece contraria a la ley, se lo advertirá por escrito antes de ejecutarla. Aplica medidas técnicas y organizativas para proteger su confidencialidad, integridad, disponibilidad y resiliencia, entre ellas: acceso únicamente del personal autorizado, con una cuenta individual por técnico; registro de los accesos remotos; custodia cifrada de las credenciales; protección de los respaldos que administra; actualización de los sistemas que administra; y revisión periódica de estas medidas.",
    review: PENDING,
  },
  {
    key: "b",
    heading: "(b) Incidentes de seguridad",
    text: "Si EL PROVEEDOR conoce un incidente de seguridad que afecte o pueda afectar datos personales de EL CLIENTE, se lo avisará de inmediato por WhatsApp y por correo, con la información disponible sobre lo ocurrido, los datos y las personas posiblemente afectados y las medidas tomadas, y la irá completando. Corresponde a EL CLIENTE, como responsable, notificar a la Autoridad Nacional de Transparencia y Acceso a la Información (ANTAI) y a los titulares afectados dentro de las 72 horas siguientes a conocer el incidente; EL PROVEEDOR le enviará recordatorios dentro de ese plazo, le entregará la información que tenga para esa notificación y documentará cada incidente: fecha y hora en que lo conoció, hechos, datos afectados, medidas tomadas y avisos enviados.",
    review: PENDING,
  },
  { key: "c", heading: "(c) Confidencialidad", text: "EL PROVEEDOR y su personal mantienen la confidencialidad de los datos conforme al Anexo A, también después de terminado el contrato.", review: PENDING },
  {
    key: "d",
    heading: "(d) Subprocesadores",
    text: `EL CLIENTE autoriza a EL PROVEEDOR a usar, solo para prestar el servicio, los subprocesadores de la lista siguiente (versión ${SUBPROCESSORS_VERSION}). EL PROVEEDOR no encargará el tratamiento a ningún otro tercero sin la autorización previa y por escrito de EL CLIENTE. Para agregar o cambiar un subprocesador, EL PROVEEDOR pedirá esa autorización con al menos treinta (30) días de anticipación; si EL CLIENTE no la da, EL PROVEEDOR no usará ese subprocesador para sus datos o, si eso impide prestar el servicio, EL CLIENTE podrá terminar el contrato sin ningún cargo. EL PROVEEDOR exige a cada subprocesador obligaciones de protección equivalentes a las de este anexo.`,
    review: PENDING,
  },
  {
    key: "e",
    heading: "(e) Devolución y eliminación",
    text: "Al terminar el contrato, EL PROVEEDOR devolverá a EL CLIENTE, en el formato en que los tenga, los datos y respaldos de EL CLIENTE que conserve, si EL CLIENTE lo pide dentro de los 30 días siguientes, y luego, en un plazo máximo de 60 días, los eliminará de sus sistemas y pedirá su eliminación a sus subprocesadores, salvo los que deba conservar por ley; también desinstalará sus agentes, entregará a EL CLIENTE la lista de las cuentas y credenciales que administraba para que las cambie y eliminará sus copias. A solicitud de EL CLIENTE, le confirmará por escrito la eliminación.",
    review: PENDING,
  },
  {
    key: "f",
    heading: "(f) Transferencias internacionales",
    text: "Algunos subprocesadores pueden alojar o tratar los datos fuera de Panamá; la lista indica el país de cada uno. EL PROVEEDOR solo hará esas transferencias en las condiciones del artículo 33 de la Ley 81 de 2019 y de los artículos 51 a 53 del Decreto Ejecutivo 285 de 2021, mediante las cláusulas contractuales modelo aprobadas por la ANTAI (Resolución ANTAI-DG-003-2026) u otro mecanismo que la ley permita, y llevará el registro de las bases de datos transferidas a terceros.",
    review: PENDING,
  },
];

function subprocessorTable(): string {
  const rows = SUBPROCESSORS.map(
    (s) => `<tr><td>${esc(s.service)}</td><td>${esc(s.provider ?? SUBPROCESSOR_PROVIDER_PENDING)}</td><td>${esc(s.purpose)}</td><td>${esc(s.country ?? SUBPROCESSOR_COUNTRY_PENDING)}</td></tr>`,
  ).join("");
  return `<table class="small"><thead><tr><th>Servicio</th><th>Proveedor</th><th>Para qué</th><th>País donde se tratan los datos</th></tr></thead><tbody>${rows}</tbody></table>`;
}

/**
 * Anexo C — Servidores (Phase 14, template 2027-01-A6; text approved by the owner 2026-12-19, pending lawyer review).
 * Item 7 (response times) only when the snapshot says the flag `servidores_tiempos` was ON when priced.
 */
export function annexC(times: boolean): { key: string; heading: string; html: string; review: Review }[] {
  const items: { key: string; heading: string; html: string }[] = [
    {
      key: "alcance",
      heading: "Alcance",
      html: "EL PROVEEDOR vigila los servidores listados en la propuesta aceptada, en el plan contratado para cada uno:<ul><li><strong>Vigilancia:</strong> salud del servidor, búsqueda diaria de vulnerabilidades, alertas e informe mensual. No incluye aplicar parches.</li><li><strong>Administrado:</strong> lo anterior, más los parches mensuales del sistema operativo y de los programas compatibles, los parches críticos fuera de ciclo y la verificación del servidor después de parchar.</li><li><strong>Crítico:</strong> lo anterior, más un punto de restauración antes de cada ventana y una revisión trimestral de la configuración segura.</li></ul>Solo se atienden los sistemas con soporte del fabricante que lista la ficha vigente.",
    },
    {
      key: "exclusiones",
      heading: "Exclusiones",
      html: "No forman parte del servicio y se cotizan aparte: los cambios de versión mayor; el software a la medida, los ERP y las bases de datos de terceros; la recuperación después de un ataque (por hora); y los respaldos, las licencias y los equipos.",
    },
    { key: "ventana", heading: "Ventana de mantenimiento", html: "Las partes acuerdan por escrito una ventana mensual. EL PROVEEDOR avisa a EL CLIENTE 24 horas antes de cada ventana y le informa el resultado al terminarla." },
    {
      key: "aprobaciones",
      heading: "Aprobaciones",
      html: "EL PROVEEDOR no reinicia un servidor que EL CLIENTE haya marcado como crítico, ni aplica un parche crítico fuera de la ventana, sin la aprobación de EL CLIENTE. Esa aprobación se registra en el sistema de EL PROVEEDOR por WhatsApp, por correo o en el portal.",
    },
    { key: "respaldo", heading: "Respaldo", html: "EL CLIENTE mantiene un respaldo vigente y restaurable de cada servidor antes de la primera ventana y durante todo el contrato. Sin ese respaldo, EL PROVEEDOR puede posponer la ventana sin incumplir." },
    {
      key: "terceros",
      heading: "Software de terceros",
      html: "EL PROVEEDOR no responde por fallas causadas por un parche publicado por el fabricante del sistema o del programa. Cuando sea técnicamente posible, revierte ese parche y deja constancia en el ticket.",
    },
    ...(times
      ? [
          {
            key: "tiempos",
            heading: "Tiempos de atención",
            html: `<table class="small"><thead><tr><th>Caso</th><th>Aviso</th><th>Atención</th></tr></thead><tbody><tr><td>Servidor caído o señal de ataque</td><td>15 minutos</td><td>Inmediata</td></tr><tr><td>Vulnerabilidad crítica</td><td>1 hora</td><td>72 horas, con aprobación</td></tr><tr><td>Vulnerabilidad alta</td><td>4 horas hábiles</td><td>7 días</td></tr><tr><td>Vulnerabilidad media o baja</td><td>En el informe mensual</td><td>En la ventana mensual</td></tr></tbody></table>Estos tiempos se rigen por la cláusula «Niveles de servicio».`,
          },
        ]
      : []),
    {
      key: "accesos",
      heading: "Accesos administrativos",
      html: "Las credenciales de administrador que EL CLIENTE entregue se guardan solo en la bóveda cifrada de EL PROVEEDOR, nunca en texto plano en el ERP, en correos ni en tickets. EL CLIENTE puede cambiarlas en cualquier momento y debe avisar el cambio.",
    },
    {
      key: "confidencialidad",
      heading: "Confidencialidad",
      html: "La información de los servidores (vulnerabilidades, configuraciones e informes) es información confidencial en los términos del Anexo A y no se comparte con terceros, salvo con las plataformas de vigilancia y parcheo que lista el Anexo B como subprocesadores.",
    },
    {
      key: "sin_soporte",
      heading: "Sistemas sin soporte del fabricante",
      html: "Si un servidor queda sin soporte del fabricante (por ejemplo, Windows Server 2016 desde enero de 2027), EL PROVEEDOR lo avisa con 60 días de anticipación. Desde esa fecha, ese servidor pasa al plan Vigilancia, sin parches, hasta que EL CLIENTE lo actualice.",
    },
  ];
  return items.map((x) => ({ ...x, review: PENDING }));
}

/** The Anexo C page (empty list = no annex). */
export function annexCHtml(items: readonly { heading: string; html: string }[]): string {
  if (items.length === 0) return "";
  return `<div class="page-break"></div>
<h1>Anexo C — Servidores</h1>
<ol>${items.map((x) => `<li><strong>${esc(x.heading)}.</strong> ${x.html}</li>`).join("")}</ol>`;
}

/** True while any clause or annex item is still pending the lawyer's review (D12). */
export function anyPending(list: readonly { review: Review }[]): boolean {
  return list.some((x) => x.review === PENDING);
}

/** The unsigned contract of template 2026-11-A3 (A1 + the Conecta link modalities + other products and services). The evidence page is a separate document merged at signing (§3.10). */
export function contractHtml(c: ContractView): string {
  const a = c.account;
  const list = clauses(c);
  const s = c.priceTerms?.services;
  const annexServers = s && hasServerPlans(s.lines) ? annexC(s.conditions?.serverTimes === true) : [];
  const pending = anyPending([...list, ...ANNEX_A, ...ANNEX_B, ...annexServers]);
  const version = c.templateVersion ?? CONTRACT_TEMPLATE_VERSION;
  const lines = c.lines.map((l) => `<tr><td>${esc(l.description)}</td><td class="num">${l.qty}</td><td class="num">${money(l.lineTotal)}</td><td>${l.recurring ? "mensual" : "único"}</td></tr>`).join("");
  const sites = a.sites.map((s) => `<li>${esc(s.name)}: ${esc(s.address)}</li>`).join("");
  const body = `
<h1>Contrato de servicios ${esc(c.number)}</h1>
<p class="muted">Fecha de emisión: ${esc(dateLong(c.createdAt))} · Cotización ${esc(c.quoteNumber)} · Plantilla ${esc(version)}${pending ? " · Texto pendiente de revisión de abogado" : ""}</p>
<div class="box"><strong>EL PROVEEDOR:</strong> Vijor Networks, S.A., RUC 155586305-2-2014 DV 26, San Francisco, Ciudad de Panamá.<br>
<strong>EL CLIENTE:</strong> ${esc(a.company)}, RUC ${esc(a.ruc)} DV ${esc(a.dv)}, representada por ${esc(a.legalRepresentative)}; correo de facturación ${esc(a.billingEmail)}; WhatsApp ${esc(a.whatsapp)}.${c.securityEmail ? `<br>Contacto para avisos de seguridad y datos personales: ${esc(c.securityEmail)}.` : ""}</div>
<h2>Sedes</h2><ul>${sites}</ul>
${
    s
      ? servicesTables(s)
      : `<h2>Servicios contratados</h2>
<table><thead><tr><th>Concepto</th><th class="num">Cant.</th><th class="num">Total</th><th>Cobro</th></tr></thead><tbody>${lines}</tbody></table>
${Number(c.monthlyTotal) > 0 ? `<p><strong>Mensualidad: ${money(c.monthlyTotal)}</strong> (ITBMS incluido).</p>` : ""}${Number(c.oneTimeTotal) > 0 ? `<p><strong>Pago único: ${money(c.oneTimeTotal)}</strong> (ITBMS incluido), con la primera factura.</p>` : ""}`
  }
<h2>Cláusulas</h2>
<ol>${list.map((k) => `<li><strong>${esc(k.heading)}.</strong> ${k.text}</li>`).join("")}</ol>
<div class="sig"><div>EL PROVEEDOR<br>Vijor Networks, S.A.</div><div>EL CLIENTE — firma electrónica: ver la constancia de firma<br>${esc(a.legalRepresentative)}<br>${esc(a.company)}</div></div>
<div class="page-break"></div>
<h1>Anexo A — Acuerdo de Confidencialidad</h1>
<ol>${ANNEX_A.map((x) => `<li><strong>${esc(x.heading)}.</strong> ${esc(x.text)}</li>`).join("")}</ol>
<div class="page-break"></div>
<h1>Anexo B — Tratamiento de datos personales (Ley 81 de 2019 y Decreto Ejecutivo 285 de 2021)</h1>
${ANNEX_B.map((x) => `<p><strong>${esc(x.heading)}.</strong> ${esc(x.text)}</p>${x.key === "d" ? subprocessorTable() : ""}`).join("\n")}
${annexCHtml(annexServers)}`;
  return page(`Contrato ${c.number}`, body, pending ? `Texto pendiente de revisión de abogado (plantilla ${version})` : "");
}

/** A4: MRC table first, NRC second, each with its subtotal, ITBMS and total; the carrier is printed (contract only). */
export function servicesTables(s: ServicesTerms): string {
  const row = (l: ServicesTerms["lines"][number]) =>
    `<tr><td>${esc(l.description)}${l.link ? ` <span class="muted">(operador ${esc(l.link.carrier)})</span>` : ""}</td><td class="num">${l.qty}</td><td class="num">${usdMoney(l.unitPrice)}</td><td class="num">${usdMoney(l.lineTotal)}</td></tr>`;
  const table = (type: "mrc" | "nrc") => {
    const b = s[type];
    const body = s.lines.filter((l) => l.chargeType === type).map(row).join("");
    const disc = Number(b.discount) > 0 ? `<tr><td colspan="3">Descuento</td><td class="num">−${usdMoney(b.discount)}</td></tr>` : "";
    return `<table><thead><tr><th>Concepto</th><th class="num">Cant.</th><th class="num">Precio</th><th class="num">Total</th></tr></thead><tbody>${body}${disc}<tr><td colspan="3">Subtotal</td><td class="num">${usdMoney(b.taxable)}</td></tr><tr><td colspan="3">ITBMS</td><td class="num">${usdMoney(b.itbms)}</td></tr><tr><td colspan="3"><strong>Total</strong></td><td class="num"><strong>${usdMoney(b.total)}${type === "mrc" ? " al mes" : " una sola vez"}</strong></td></tr></tbody></table>`;
  };
  return `<h2>Pago mensual (MRC): se cobra cada mes durante el contrato</h2>${table("mrc")}
<h2>Pago único (NRC): instalación y equipos, se paga una sola vez</h2>${table("nrc")}
<div class="box"><strong>Primer pago = pago único + primer mes:</strong> ${usdMoney(s.nrc.total)} + ${usdMoney(s.mrc.total)} = ${usdMoney(s.firstPayment)}<br>
<strong>Total del contrato a ${s.termMonths} meses:</strong> ${usdMoney(s.nrc.total)} + ${s.termMonths} × ${usdMoney(s.mrc.total)} = ${usdMoney(s.contractValue)}</div>`;
}
