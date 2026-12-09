import type { Metadata } from "next";

import { Bono, Contract } from "@/components/home/home-bottom";
import { HomeShell, PageHead, homeCtx } from "@/components/home/home-shell";
import { pageMetadata } from "@/lib/seo";
import { t } from "@/lib/t";

const s = t.home2027.pages.contrato;

export const metadata: Metadata = pageMetadata("/contrato", s.metaTitle, s.metaDescription);
export const revalidate = 300;

export default async function ContratoPage() {
  const ctx = await homeCtx();
  return (
    <HomeShell ctx={ctx}>
      <PageHead title={s.title} text={s.text} />
      <Contract ctx={ctx} />
      {ctx.f.bono && <Bono ctx={ctx} />}
    </HomeShell>
  );
}
