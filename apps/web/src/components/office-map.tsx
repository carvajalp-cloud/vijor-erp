import { GLYPHS, type GlyphName } from "@/components/glyph";

/**
 * "El mapa de tu oficina": the site's signature illustration. A line schematic of a small office network
 * (internet → firewall → switch → wifi, computers, printer, recorder and cameras, plus Microsoft 365 in the cloud).
 * Every page shows the same map with its own part lit, so the visitor always sees where that service sits.
 * `animate` draws the live link once on load (home only); reduced motion shows it already drawn.
 */
export type MapNode = "internet" | "firewall" | "switch" | "wifi" | "laptop" | "computadoras" | "impresoras" | "grabador" | "camaras" | "microsoft-365";

/** `short`: the label phones show (bigger type, fewer letters). */
const NODES: { id: MapNode; x: number; y: number; label: string; short: string; glyph: GlyphName }[] = [
  { id: "internet", x: 70, y: 70, label: "Internet", short: "Internet", glyph: "internet" },
  { id: "microsoft-365", x: 570, y: 70, label: "Microsoft 365", short: "M365", glyph: "microsoft-365" },
  { id: "wifi", x: 330, y: 92, label: "Wifi", short: "Wifi", glyph: "wifi" },
  { id: "laptop", x: 470, y: 112, label: "Laptops", short: "Laptops", glyph: "laptop" },
  { id: "firewall", x: 170, y: 214, label: "Firewall", short: "Firewall", glyph: "firewall" },
  { id: "switch", x: 330, y: 214, label: "Switch", short: "Switch", glyph: "switch" },
  { id: "computadoras", x: 500, y: 214, label: "Computadoras", short: "PCs", glyph: "computadoras" },
  { id: "impresoras", x: 500, y: 336, label: "Impresora", short: "Impresora", glyph: "impresoras" },
  { id: "grabador", x: 230, y: 336, label: "Grabador", short: "Grabador", glyph: "grabador" },
  { id: "camaras", x: 90, y: 336, label: "Cámaras", short: "Cámaras", glyph: "camaras" },
];

/** Wired links: [from, to, path]. Orthogonal routing, like a wiring plan. */
const LINKS: { a: MapNode; b: MapNode; d: string }[] = [
  { a: "internet", b: "firewall", d: "M70 92 V214 H142" },
  { a: "firewall", b: "switch", d: "M198 214 H302" },
  { a: "switch", b: "wifi", d: "M330 192 V114" },
  { a: "switch", b: "computadoras", d: "M358 214 H472" },
  { a: "switch", b: "impresoras", d: "M346 236 V336 H472" },
  { a: "switch", b: "grabador", d: "M314 236 V336 H258" },
  { a: "grabador", b: "camaras", d: "M202 336 H118" },
];

export function OfficeMap({
  lit = [],
  animate = false,
  label,
  className = "",
}: {
  lit?: MapNode[] | "all";
  animate?: boolean;
  label: string;
  className?: string;
}) {
  const on = (n: MapNode) => lit === "all" || lit.includes(n);
  const linkOn = (a: MapNode, b: MapNode) => on(a) && on(b);
  return (
    <svg viewBox="0 0 640 410" role="img" aria-label={label} className={`office-map h-auto w-full ${animate ? "office-map--animate" : ""} ${className}`}>
      {/* blueprint grid */}
      <defs>
        <pattern id="om-grid" width="20" height="20" patternUnits="userSpaceOnUse">
          <path d="M20 0H0V20" fill="none" stroke="var(--color-map-grid)" strokeWidth="1" />
        </pattern>
      </defs>
      <rect width="640" height="410" rx="20" fill="url(#om-grid)" />

      {/* cloud services travel over the internet */}
      <path d="M98 58 C 230 6, 420 6, 542 58" className={on("microsoft-365") && on("internet") ? "om-link om-link--on om-link--air" : "om-link om-link--air"} />
      {/* wireless */}
      <path d="M358 100 Q 400 92 442 108" className={on("laptop") && on("wifi") ? "om-link om-link--on om-link--air" : "om-link om-link--air"} />

      {LINKS.map((l) => (
        <path key={`${l.a}-${l.b}`} d={l.d} className={linkOn(l.a, l.b) ? "om-link om-link--on" : "om-link"} />
      ))}

      {NODES.map((n) => {
        const active = on(n.id);
        return (
          <g key={n.id} transform={`translate(${n.x - 28} ${n.y - 22})`} className={active ? "om-node om-node--on" : "om-node"}>
            <g className="om-tile">
              <rect width="56" height="44" rx="12" />
              <g transform="translate(16 10)" fill="none" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                {GLYPHS[n.glyph]}
              </g>
            </g>
            <text x="28" y="62" textAnchor="middle" className="om-label om-label--long">
              {n.label}
            </text>
            <text x="28" y="76" textAnchor="middle" className="om-label om-label--short">
              {n.short}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/** The map nodes each page lights. */
export const MAP_FOCUS = {
  internet: ["internet", "firewall", "switch", "wifi", "laptop"],
  soporte: ["switch", "wifi", "laptop", "computadoras", "impresoras", "microsoft-365", "internet", "firewall"],
  "microsoft-365": ["internet", "microsoft-365", "laptop", "computadoras", "wifi", "switch", "firewall"],
  computadoras: ["switch", "computadoras", "wifi", "laptop"],
  impresoras: ["switch", "impresoras"],
  redes: ["firewall", "switch", "wifi", "laptop"],
  camaras: ["switch", "grabador", "camaras"],
} satisfies Record<string, MapNode[]>;
