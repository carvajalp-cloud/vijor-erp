import type { Metadata } from "next";

import { publicEnv } from "./env";
import { t } from "./t";

export const SITE_NAME = "Vijor Networks";

export function pageMetadata(path: string, title: string, description: string): Metadata {
  const url = `${publicEnv.siteUrl}${path}`;
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { title, description, url, siteName: SITE_NAME, locale: "es_PA", type: "website" },
    twitter: { card: "summary_large_image", title, description },
  };
}

/** schema.org ProfessionalService (not Store), areaServed Panamá — brief §6. */
export function organizationJsonLd(): Record<string, unknown> {
  const c = t.company;
  return {
    "@context": "https://schema.org",
    "@type": "ProfessionalService",
    name: SITE_NAME,
    legalName: c.legalName,
    url: publicEnv.siteUrl,
    telephone: c.phoneIntl,
    email: c.email,
    foundingDate: "2009",
    slogan: c.slogan,
    areaServed: { "@type": "Country", name: "Panamá" },
    address: { "@type": "PostalAddress", addressLocality: "Ciudad de Panamá", addressRegion: "Panamá", addressCountry: "PA" },
    description: t.home.hero.subtitle,
    sameAs: [],
  };
}

export function faqJsonLd(items: { q: string; a: string }[]): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map((i) => ({ "@type": "Question", name: i.q, acceptedAnswer: { "@type": "Answer", text: i.a } })),
  };
}
