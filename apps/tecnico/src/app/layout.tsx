import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

import { SwRegister } from "@/components/sw-register";
import { t } from "@/lib/t";

import "./globals.css";

export const metadata: Metadata = {
  title: { default: t.app.name, template: `%s · ${t.app.name}` },
  description: t.app.description,
  manifest: "/manifest.webmanifest",
  robots: { index: false, follow: false },
  icons: {
    icon: [{ url: "/icons/192", type: "image/png", sizes: "192x192" }],
    apple: [{ url: "/icons/192", sizes: "192x192" }],
  },
  appleWebApp: { capable: true, title: t.app.shortName, statusBarStyle: "default" },
};

export const viewport: Viewport = { themeColor: "#2E5BFF", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es-PA">
      <body>
        {children}
        <SwRegister />
      </body>
    </html>
  );
}
