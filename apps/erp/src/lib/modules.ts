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
    description: "Pendientes del día, prospectos, propuestas de proyecto, cotizaciones, contratos y el tablero semanal.",
    pages: [
      { href: "/pendientes", label: "Mis pendientes" },
      { href: "/leads", label: "Leads y prospectos" },
      { href: "/servicios", label: "Servicios 2027" },
      { href: "/propuestas", label: "Propuestas" },
      { href: "/cotizaciones", label: "Cotizaciones" },
      { href: "/contratos", label: "Contratos" },
      { href: "/tablero-comercial", label: "Tablero comercial" },
    ],
  },
  {
    key: "clientes",
    label: "Clientes",
    description: "Cuentas, usuarios del portal, Microsoft 365, reportes mensuales y bitácora de accesos.",
    pages: [
      { href: "/clientes", label: "Cuentas" },
      { href: "/vencimientos", label: "Vencimientos" },
    ],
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
    pages: [
      { href: "/contabilidad", label: "Contabilidad" },
      { href: "/contabilidad/gastos", label: "Gastos" },
    ],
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
    key: "equipo",
    label: "Equipo",
    description: "Técnicos que entran a la app y vendedores.",
    pages: [{ href: "/equipo", label: "Equipo" }],
    roles: ["admin"],
  },
  {
    key: "catalogo",
    label: "Catálogo",
    description: "Servicios 2027, precios, equipos y las promesas publicadas en el sitio.",
    pages: [{ href: "/catalogo", label: "Catálogo" }],
  },
];

/**
 * Modules switched off for now (owner, 2026-12-03: "hide what I don't use"): mercadeo (MARKETING_ENABLED=false) and
 * integraciones (Vijor NetOps still simulated). `ERP_HIDDEN_MODULES` overrides the list ("" = show everything).
 * Hidden = out of the menu and the home page; their pages still open by address.
 */
const DEFAULT_HIDDEN = "mercadeo,integraciones";
function hiddenModules(): Set<string> {
  const raw = process.env["ERP_HIDDEN_MODULES"] ?? DEFAULT_HIDDEN;
  return new Set(raw.split(",").map((s) => s.trim()).filter(Boolean));
}

/** The modules a user with these realm roles can see, in display order. */
export function visibleModules(roles: readonly string[]): ModuleDef[] {
  const hidden = hiddenModules();
  return MODULES.filter((m) => !hidden.has(m.key) && (!m.roles || m.roles.some((r) => roles.includes(r))));
}

/** Each module's colour: sidebar dot, page header band, tables and cards of that module (functional, not decoration). */
export const MODULE_COLOR: Readonly<Record<string, string>> = {
  ventas: "#2e5bff",
  clientes: "#0d9488",
  mesa: "#ea580c",
  integraciones: "#0891b2",
  facturacion: "#16a34a",
  contabilidad: "#7c3aed",
  mercadeo: "#db2777",
  mensajes: "#0284c7",
  catalogo: "#d97706",
};
export const HOME_COLOR = "#30098b";
export const colorOf = (key: string): string => MODULE_COLOR[key] ?? "#2e5bff";
