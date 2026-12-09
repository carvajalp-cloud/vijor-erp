import type { Metadata } from "next";

import { Faq, faqItems } from "@/components/home/home-bottom";
import { HomeShell, PageHead, homeCtx } from "@/components/home/home-shell";
import { JsonLd } from "@/components/json-ld";
import { faqJsonLd, pageMetadata } from "@/lib/seo";
import { t } from "@/lib/t";

const s = t.home2027.pages.preguntas;

export const metadata: Metadata = pageMetadata("/preguntas", s.metaTitle, s.metaDescription);
export const revalidate = 300;

export default async function PreguntasPage() {
  const ctx = await homeCtx();
  const faq = faqItems(ctx).map((i) => ({ q: i.q, a: i.link ? `${i.a} ${i.link.text}${i.link.after}` : i.a }));
  return (
    <HomeShell ctx={ctx}>
      <PageHead title={s.title} />
      <Faq ctx={ctx} />
      <JsonLd data={faqJsonLd(faq)} />
    </HomeShell>
  );
}
