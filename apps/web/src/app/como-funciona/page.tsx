import type { Metadata } from "next";

import { Videos } from "@/components/home/home-bottom";
import { HomeShell, PageHead, homeCtx } from "@/components/home/home-shell";
import { HowItWorks, Pains } from "@/components/home/home-top";
import { pageMetadata } from "@/lib/seo";
import { t } from "@/lib/t";

const s = t.home2027.pages.comoFunciona;

export const metadata: Metadata = pageMetadata("/como-funciona", s.metaTitle, s.metaDescription);
export const revalidate = 300;

export default async function ComoFuncionaPage() {
  const ctx = await homeCtx();
  return (
    <HomeShell ctx={ctx}>
      <PageHead title={s.title} text={s.text} />
      <Pains />
      <HowItWorks ctx={ctx} />
      <Videos />
    </HomeShell>
  );
}
