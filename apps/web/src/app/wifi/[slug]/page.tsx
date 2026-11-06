import { Container } from "@vijor/ui";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { getGuide, listGuides } from "@/lib/guides";
import { pageMetadata } from "@/lib/seo";

export const dynamicParams = false;

export async function generateStaticParams() {
  return (await listGuides("wifi")).map((g) => ({ slug: g.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const guide = await getGuide("wifi", slug);
  return guide ? pageMetadata(`/wifi/${slug}`, guide.title, guide.description) : {};
}

export default async function WifiGuidePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const guide = await getGuide("wifi", slug);
  if (!guide) notFound();
  return (
    <Container className="max-w-3xl py-12">
      <h1 className="text-3xl font-extrabold tracking-tight text-ink sm:text-4xl">{guide.title}</h1>
      <p className="mt-3 text-lg text-muted">{guide.description}</p>
      <article className="prose-guide mt-8" dangerouslySetInnerHTML={{ __html: guide.html }} />
    </Container>
  );
}
