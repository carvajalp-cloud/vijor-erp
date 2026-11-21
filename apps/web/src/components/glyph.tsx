/**
 * Vijor's line glyphs: one 24×24 grid, 1.75 stroke, round joins. The same drawings are the nodes of the
 * office map (office-map.tsx), so an icon on a card and the device on the map are recognisably the same thing.
 */
export const GLYPHS = {
  internet: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c2.6 2.7 3.8 5.7 3.8 9s-1.2 6.3-3.8 9c-2.6-2.7-3.8-5.7-3.8-9S9.4 5.7 12 3z" />
    </>
  ),
  firewall: (
    <>
      <path d="M12 3l7 3v5.2c0 4.3-2.9 7.7-7 9.8-4.1-2.1-7-5.5-7-9.8V6z" />
      <path d="M9 12l2.2 2.2L15.5 10" />
    </>
  ),
  switch: (
    <>
      <rect x="2.5" y="8" width="19" height="8" rx="2" />
      <path d="M6.5 12h.01M9.5 12h.01M12.5 12h.01M15.5 12h.01M18.5 12h.01" />
    </>
  ),
  wifi: (
    <>
      <path d="M4.5 9.5a10.6 10.6 0 0 1 15 0M7.6 12.8a6.2 6.2 0 0 1 8.8 0M10.6 16a2 2 0 0 1 2.8 0" />
      <path d="M12 19h.01" />
    </>
  ),
  computadoras: (
    <>
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M9 20h6M12 16v4" />
    </>
  ),
  laptop: (
    <>
      <rect x="5" y="5" width="14" height="10" rx="1.5" />
      <path d="M2.5 18.5h19" />
    </>
  ),
  impresoras: (
    <>
      <path d="M7 8V3.5h10V8" />
      <rect x="3.5" y="8" width="17" height="8" rx="2" />
      <path d="M7 13.5h10V20.5H7zM17 11h.01" />
    </>
  ),
  camaras: (
    <>
      <path d="M3 9l12.5-3.2 1.8 5.6L4.8 14.6z" />
      <path d="M9 13.2l1.3 4.3H6M17.3 9.2l3.2-.9" />
    </>
  ),
  grabador: (
    <>
      <rect x="2.5" y="7" width="19" height="10" rx="2" />
      <circle cx="7" cy="12" r="1.3" />
      <path d="M11 12h7" />
    </>
  ),
  "microsoft-365": (
    <>
      <path d="M7 18.5a4.2 4.2 0 0 1-.6-8.4 5.8 5.8 0 0 1 11.1-1A4.7 4.7 0 0 1 17.5 18.5z" />
      <path d="M9 12.8l3 2 3-2" />
    </>
  ),
  soporte: (
    <>
      <path d="M4 13.5V12a8 8 0 0 1 16 0v1.5" />
      <path d="M4 13h3v5.5H4zM17 13h3v5.5h-3zM20 18.5c0 1.6-1.9 2.5-5 2.5h-2" />
    </>
  ),
  problemas: (
    <>
      <path d="M12 3.5l9.5 16.5h-19z" />
      <path d="M12 10v4M12 17h.01" />
    </>
  ),
  respaldo: (
    <>
      <ellipse cx="12" cy="6.5" rx="8" ry="3" />
      <path d="M4 6.5v11c0 1.7 3.6 3 8 3s8-1.3 8-3v-11M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" />
    </>
  ),
  caida: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h7M14 12h7M5.6 5.6l12.8 12.8" />
    </>
  ),
  reloj: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5.2l3.3 2" />
    </>
  ),
  guia: (
    <>
      <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z" />
      <path d="M4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5M8 8h8M8 11.5h5" />
    </>
  ),
} as const;

export type GlyphName = keyof typeof GLYPHS;

export function Glyph({ name, className = "h-6 w-6" }: { name: GlyphName; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      {GLYPHS[name]}
    </svg>
  );
}

/** Glyph for each guide section and each "Equipos y licencias" line. */
export const SECTION_GLYPH: Record<string, GlyphName> = {
  internet: "internet",
  wifi: "wifi",
  redes: "switch",
  ciberseguridad: "firewall",
  microsoft: "microsoft-365",
  "microsoft-365": "microsoft-365",
  equipos: "computadoras",
  computadoras: "computadoras",
  impresoras: "impresoras",
  camaras: "camaras",
  videovigilancia: "camaras",
  problemas: "problemas",
};
