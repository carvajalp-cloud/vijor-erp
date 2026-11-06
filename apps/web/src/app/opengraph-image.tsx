import { ImageResponse } from "next/og";

import { t } from "@/lib/t";

export const runtime = "nodejs";
export const alt = t.home.hero.title;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

/** Generated at build time: brand colours, headline, slogan. Replaced by a designed image when the logo arrives. */
export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: 72, background: "linear-gradient(135deg, #2E5BFF 0%, #30098B 100%)", color: "white", fontFamily: "sans-serif" }}>
        <div style={{ fontSize: 40, fontWeight: 800, letterSpacing: -1 }}>Vijor Networks</div>
        <div style={{ fontSize: 64, fontWeight: 800, lineHeight: 1.1, maxWidth: 1000 }}>{t.home.hero.title}</div>
        <div style={{ fontSize: 28, opacity: 0.85 }}>{`${t.company.slogan} · Panamá`}</div>
      </div>
    ),
    size,
  );
}
