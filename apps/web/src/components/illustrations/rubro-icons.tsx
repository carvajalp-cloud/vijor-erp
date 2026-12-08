import type { ReactElement } from "react";

/** Pill icons of the rubro selector, verbatim from the reference (viewBox 0 0 64 64). */
export const RUBRO_ICON_PATHS: Record<string, ReactElement> = {
  oficinas: (
    <path
      d="M8 20h48v32H8z M22 20v-8h20v8 M8 32h48"
      fill="none"
      stroke="currentColor"
      strokeWidth="4"
      strokeLinejoin="round"
    />
  ),
  clinicas: (
    <path
      d="M24 8h16v16h16v16H40v16H24V40H8V24h16z"
      fill="none"
      stroke="currentColor"
      strokeWidth="4"
      strokeLinejoin="round"
    />
  ),
  colegios: (
    <path
      d="M4 24l28-14 28 14-28 14z M16 30v14c8 6 24 6 32 0V30"
      fill="none"
      stroke="currentColor"
      strokeWidth="4"
      strokeLinejoin="round"
    />
  ),
  comercios: (
    <path
      d="M12 20h40l-4 36H16z M22 20a10 10 0 0 1 20 0"
      fill="none"
      stroke="currentColor"
      strokeWidth="4"
      strokeLinejoin="round"
    />
  ),
  restaurantes: (
    <path
      d="M10 22h34v14a17 17 0 0 1-34 0z M44 26h6a6 6 0 0 1 0 12h-6 M18 8v6 M28 8v6 M38 8v6"
      fill="none"
      stroke="currentColor"
      strokeWidth="4"
      strokeLinejoin="round"
      strokeLinecap="round"
    />
  ),
  distribuidoras: (
    <path
      d="M4 18h34v26H4z M38 28h12l8 8v8H38 M14 50a5 5 0 1 0 0.1 0 M46 50a5 5 0 1 0 0.1 0"
      fill="none"
      stroke="currentColor"
      strokeWidth="4"
      strokeLinejoin="round"
    />
  ),
  constructoras: (
    <path
      d="M8 40a24 24 0 0 1 48 0z M4 40h56v8H4z M28 16v-6h8v6"
      fill="none"
      stroke="currentColor"
      strokeWidth="4"
      strokeLinejoin="round"
    />
  ),
  hoteles: (
    <path
      d="M6 44V16 M6 32h52v12 M58 44V34 M16 24a6 6 0 1 0 0.1 0 M28 24h24a6 6 0 0 1 6 6v2H28z"
      fill="none"
      stroke="currentColor"
      strokeWidth="4"
      strokeLinejoin="round"
    />
  ),
};

export function RubroIcon({ rubro }: { rubro: string }) {
  return (
    <svg width="22" height="22" viewBox="0 0 64 64" aria-hidden="true" className="flex-none">
      {RUBRO_ICON_PATHS[rubro]}
    </svg>
  );
}
