import type { Metadata } from "next";

import { Bono, Calculator, Pricing } from "@/components/home/home-bottom";
import { Explore, HomeShell, homeCtx } from "@/components/home/home-shell";
import { Hero, Trust } from "@/components/home/home-top";
import { JsonLd } from "@/components/json-ld";
import { localBusinessJsonLd, pageMetadata } from "@/lib/seo";
import { t } from "@/lib/t";

const h = t.home2027;

export const metadata: Metadata = pageMetadata("/", h.metaTitle, h.metaDescription);
export const revalidate = 300;

/**
 * Home page 2027: hero, prices right after it, then cards to the section pages (2026-12-09, Pablo: one page per
 * section so each can grow). Prices from catalogo; every promise behind its content flag.
 */
export default async function HomePage() {
  const ctx = await homeCtx();
  return (
    <HomeShell ctx={ctx}>
      <Hero ctx={ctx} />
      <Trust ctx={ctx} />
      <Pricing ctx={ctx} />
      <Calculator ctx={ctx} />
      {ctx.f.bono && <Bono ctx={ctx} />}
      <Explore />
      <JsonLd data={localBusinessJsonLd()} />
    </HomeShell>
  );
}
