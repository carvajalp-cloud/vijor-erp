import { ImageResponse } from "next/og";

/**
 * `/icons/192` and `/icons/512` (CONTRACT §10.1, decision 11): PNG app icons drawn by `next/og` at build time, so the
 * repository carries no binary files. Static (`force-static` + `generateStaticParams`); any other size is a 404.
 */
export const runtime = "nodejs";
export const dynamic = "force-static";
export const dynamicParams = false;

const SIZES = [192, 512] as const;

export function generateStaticParams(): { size: string }[] {
  return SIZES.map((size) => ({ size: String(size) }));
}

export async function GET(_request: Request, ctx: { params: Promise<{ size: string }> }): Promise<ImageResponse> {
  const { size } = await ctx.params;
  const px = SIZES.find((s) => String(s) === size) ?? SIZES[0];
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#2E5BFF",
          color: "#fff",
          fontSize: Math.round(px * 0.42),
          fontWeight: 700,
          letterSpacing: Math.round(px * -0.01),
        }}
      >
        VT
      </div>
    ),
    { width: px, height: px },
  );
}
