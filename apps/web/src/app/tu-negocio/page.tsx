import type { Metadata } from "next";

import { Rubros } from "@/components/home/home-bottom";
import { HomeShell, PageHead, homeCtx } from "@/components/home/home-shell";
import { pageMetadata } from "@/lib/seo";
import { t } from "@/lib/t";

const s = t.home2027.pages.tuNegocio;

export const metadata: Metadata = pageMetadata("/tu-negocio", s.metaTitle, s.metaDescription);
export const revalidate = 300;

export default async function TuNegocioPage() {
  const ctx = await homeCtx();
  return (
    <HomeShell ctx={ctx}>
      <PageHead title={s.title} text={s.text} />
      <Rubros ctx={ctx} />
    </HomeShell>
  );
}
