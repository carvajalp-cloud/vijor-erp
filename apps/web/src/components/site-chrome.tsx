"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

/** Pages drawn with the 2027 HomeShell (own header, footer and WhatsApp buttons). Add a page here when it uses HomeShell. */
export const HOME_SHELL_PATHS = new Set(["/", "/como-funciona", "/nuestros-servicios", "/tu-negocio", "/contrato", "/preguntas", "/cotizar", "/internet-para-empresas"]);

/**
 * The 2027 pages bring their own header, footer and WhatsApp buttons; every other page keeps the shared ones.
 * Rendered on the server too (usePathname works during SSR), so nothing flashes.
 */
export function NotOnHome({ children }: { children: ReactNode }) {
  return HOME_SHELL_PATHS.has(usePathname()) ? null : <>{children}</>;
}
