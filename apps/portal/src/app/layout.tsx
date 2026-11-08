import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

import { t } from "@/lib/t";

import "./globals.css";

export const metadata: Metadata = {
  title: { default: t("app.name"), template: `%s · ${t("app.name")}` },
  description: t("app.description"),
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: "#2E5BFF", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es-PA">
      <body>{children}</body>
    </html>
  );
}
