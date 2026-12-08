import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque } from "next/font/google";
import type { ReactNode } from "react";

import { AttributionCapture } from "@/components/attribution-capture";
import { Footer } from "@/components/footer";
import { Header } from "@/components/header";
import { JsonLd } from "@/components/json-ld";
import { NotOnHome } from "@/components/site-chrome";
import { WhatsAppButton } from "@/components/whatsapp-button";
import { publicEnv } from "@/lib/env";
import { SITE_NAME, organizationJsonLd } from "@/lib/seo";
import { t } from "@/lib/t";

import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(publicEnv.siteUrl),
  title: { default: t.home.metaTitle, template: `%s | ${SITE_NAME}` },
  description: t.home.metaDescription,
  applicationName: SITE_NAME,
  robots: { index: true, follow: true },
  openGraph: { siteName: SITE_NAME, locale: "es_PA", type: "website" },
};

export const viewport: Viewport = { themeColor: "#2E5BFF", width: "device-width", initialScale: 1 };

/** Headings only; self-hosted at build time (no request to Google from the visitor's browser). */
const display = Bricolage_Grotesque({ subsets: ["latin"], weight: ["600", "700", "800"], display: "swap", variable: "--font-display" });

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es-PA" className={display.variable}>
      <body className="flex min-h-screen flex-col">
        <a href="#contenido" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-white focus:px-3 focus:py-2">
          Ir al contenido
        </a>
        <NotOnHome>
          <Header />
        </NotOnHome>
        <main id="contenido" className="flex-1">
          {children}
        </main>
        <NotOnHome>
          <Footer />
          <WhatsAppButton />
        </NotOnHome>
        <JsonLd data={organizationJsonLd()} />
        <AttributionCapture />
      </body>
    </html>
  );
}
