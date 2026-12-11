import type { ReactNode } from "react";

import type { HomePrices } from "@/lib/home";

/** What every section of the home page needs: prices from catalogo, promise flags and the WhatsApp number. */
export interface HomeCtx {
  p: HomePrices;
  f: { bono: boolean; garantia: boolean; cuotas: boolean; asistente: boolean; reporte: boolean; fundadores: boolean };
  wa: string;
  /** the general prewritten message (the free diagnosis, businesses only) */
  waGeneral: string;
}

export const WRAP = "mx-auto max-w-[1200px] px-6";
/** Poppins (set as --font-display on the home wrapper) for figures that are not headings. */
export const DISPLAY = "font-[family-name:var(--font-display)]";

export function Eyebrow({ children, dark = false }: { children: ReactNode; dark?: boolean }) {
  return (
    <p
      className={`m-0 text-[14px] font-extrabold uppercase tracking-[1.5px] ${dark ? "text-[#8FA8FF]" : "text-[#2E5BFF]"}`}
    >
      {children}
    </p>
  );
}

export function H2({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <h2 className={`mb-0 mt-[10px] text-[clamp(30px,6.5vw,46px)] font-extrabold leading-[1.1] ${className}`}>
      {children}
    </h2>
  );
}

export function WaIcon({ size = 18 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
    >
      <path d="M21 11.5a8.4 8.4 0 0 1-12.4 7.4L3 21l2.1-5.4A8.5 8.5 0 1 1 21 11.5z" />
    </svg>
  );
}

export function GiftIcon() {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
    >
      <rect x="3" y="8" width="18" height="13" rx="2" />
      <path d="M12 8v13M3 12h18" />
    </svg>
  );
}

/** Small 24×24 icons of the pains, steps and guarantee — verbatim from the reference. */
export const ICON_PATHS: Record<string, ReactNode> = {
  caja: (
    <>
      <rect x="2" y="6" width="20" height="13" rx="2" />
      <path d="M2 10h20M6 15h4" />
    </>
  ),
  reloj: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  escudo: (
    <>
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
      <path d="M12 8v4M12 16h.01" />
    </>
  ),
  negocio: <path d="M3 9l1.5-5h15L21 9M4 9v11h16V9M3 9h18M9 20v-6h6v6" />,
  equipo: (
    <>
      <rect x="2" y="13" width="20" height="7" rx="2" />
      <path d="M6 16.5h.01M10 16.5h.01M12 13V8M8 6a6 6 0 0 1 8 0M5 3a10 10 0 0 1 14 0" />
    </>
  ),
  falla: (
    <path d="M12 9v4M12 17h.01M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
  ),
  aviso: (
    <>
      <path d="M21 11.5a8.4 8.4 0 0 1-12.4 7.4L3 21l2.1-5.4A8.5 8.5 0 1 1 21 11.5z" />
      <path d="M8.5 11.5l2.5 2.5 4.5-4.5" />
    </>
  ),
  garantia: (
    <>
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
      <path d="M8.5 12l2.5 2.5 4.5-4.5" />
    </>
  ),
};

export function Icon({
  name,
  size,
  stroke = "currentColor",
  width = 2,
}: {
  name: string;
  size: number;
  stroke?: string;
  width?: number;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={stroke}
      strokeWidth={width}
      aria-hidden="true"
    >
      {ICON_PATHS[name]}
    </svg>
  );
}

export function Arrow() {
  return (
    <div className="arrow flex flex-none items-center text-[#8FA8FF] max-[700px]:hidden" aria-hidden="true">
      <svg width="36" height="24" viewBox="0 0 36 24" fill="none" stroke="currentColor" strokeWidth="3">
        <path d="M2 12h30M24 4l8 8-8 8" />
      </svg>
    </div>
  );
}

/** A section of the home page, tagged for the e2e order check. */
export function Section({
  name,
  id,
  className = "",
  children,
  label,
}: {
  name: string;
  id?: string;
  className?: string;
  children: ReactNode;
  label?: string;
}) {
  return (
    <section id={id} data-home-section={name} aria-label={label} className={className}>
      {children}
    </section>
  );
}
