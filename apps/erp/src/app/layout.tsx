import type { Metadata } from "next";
import type { ReactNode } from "react";

import "./globals.css";

export const metadata: Metadata = { title: { default: "ERP Vijor", template: "%s · ERP Vijor" }, robots: { index: false, follow: false } };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es-PA">
      <body>{children}</body>
    </html>
  );
}
