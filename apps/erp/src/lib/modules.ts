/**
 * The ERP as the owner sees it (brief §1: "ERP modular"): one section per module with its pages and who sees it.
 * The sidebar (`components/module-nav.tsx`) and the home page (`app/(app)/page.tsx`) are both built from this list,
 * so a module is added or hidden in exactly one place. `roles`: shown only to those realm roles (undefined = everyone);
 * the same gates as before this file existed (Phase 4 §10.1: Facturación for admin, contador and coordinador; Phase 6
 * §13.3: Contabilidad, Mercadeo; Phase 8 §9.1: Integraciones for admin and coordinador).
 */
export interface ModulePage {
  href: string;
  label: string;
}

export interface ModuleDef {
  key: string;
  label: string;
  description: string;
  pages: readonly ModulePage[];
  roles?: readonly string[];
}

export const MODULES: readonly ModuleDef[] = [
  {
    key: "ventas",
    label: "Ventas",
    description: "Leads, cotizaciones y contratos firmados.",
    pages: [
      { href: "/leads", label: "Leads" },
      { href: "/cotizaciones", label: "Cotizaciones" },
      { href: "/contratos", label: "Contratos" },
    ],
  },
  {
    key: "clientes",
    label: "Clientes",
    description: "Cuentas, usuarios del portal, Microsoft 365, reportes mensuales y bitácora de accesos.",
    pages: [{ href: "/clientes", label: "Cuentas" }],
  },
  {
    key: "mesa",
    label: "Mesa de ayuda",
    description: "Tickets y SLA, reclamos de clientes, agenda del técnico e inventario de equipos.",
    pages: [
      { href: "/tickets", label: "Tickets" },
      { href: "/reclamos", label: "Reclamos" },
      { href: "/agenda", label: "Agenda" },
      { href: "/inventario", label: "Inventario" },
    ],
  },
  {
    // Phase 8 (ADR-0016): technical monitoring lives in Vijor NetOps; the ERP keeps only the integration with it
    key: "integraciones",
    label: "Integraciones",
    description: "Conexión con Vijor NetOps: avisos técnicos, uso mensual y controles de las promesas.",
    pages: [{ href: "/integraciones", label: "Integraciones" }],
    roles: ["admin", "coordinador"],
  },
  {
    key: "facturacion",
    label: "Facturación",
    description: "Suscripciones, facturas, cobros, notas de crédito y morosidad.",
    pages: [{ href: "/facturacion", label: "Facturación" }],
    roles: ["admin", "contador", "coordinador"],
  },
  {
    key: "contabilidad",
    label: "Contabilidad",
    description: "Asientos automáticos, cierre de mes y exportación al contador.",
    pages: [{ href: "/contabilidad", label: "Contabilidad" }],
    roles: ["admin", "contador"],
  },
  {
    key: "mercadeo",
    label: "Mercadeo",
    description: "Campañas, seguimientos y de dónde viene cada cliente.",
    pages: [{ href: "/mercadeo", label: "Mercadeo" }],
    roles: ["admin", "ventas"],
  },
  {
    key: "mensajes",
    label: "Mensajes",
    description: "WhatsApp y correos enviados y recibidos.",
    pages: [{ href: "/mensajes", label: "Mensajes" }],
  },
  {
    key: "catalogo",
    label: "Catálogo",
    description: "Planes, precios, promociones y las promesas publicadas en el sitio.",
    pages: [{ href: "/catalogo", label: "Catálogo" }],
  },
];

/** The modules a user with these realm roles can see, in display order. */
export function visibleModules(roles: readonly string[]): ModuleDef[] {
  return MODULES.filter((m) => !m.roles || m.roles.some((r) => roles.includes(r)));
}
