import type { Metadata } from "next";

import { publicEnv } from "./env";
import { t } from "./t";

export const SITE_NAME = "Vijor Networks";

export function pageMetadata(path: string, title: string, description: string): Metadata {
  const url = `${publicEnv.siteUrl}${path}`;
  return {
    // the layout's template adds "| Vijor Networks"; the home title already carries the brand, so it is absolute
    title: path === "/" ? { absolute: title } : title,
    description,
    alternates: { canonical: url },
    openGraph: { title, description, url, siteName: SITE_NAME, locale: "es_PA", type: "website" },
    twitter: { card: "summary_large_image", title, description },
  };
}

export const ORG_ID = () => `${publicEnv.siteUrl}/#org`;

const PANAMA = { "@type": "Country", name: "Panamá" };
/** Countries confirmed by the owner (2026-11-20) for internet and remote support; no offices there. */
const REGION = ["Costa Rica", "Puerto Rico", "Colombia", "Perú", "Paraguay", "Brasil", "Chile"].map((name) => ({ "@type": "Country", name }));

/** Public profiles of the business (schema.org sameAs), given by Pablo (2026-12-11): YouTube, Google Business Profile, LinkedIn. */
const SAME_AS = [
  "https://www.youtube.com/@vijornetworks",
  "https://maps.app.goo.gl/txgrnzKCic98nMrr9",
  "https://www.linkedin.com/company/vijor-networks",
] as const;

/** The three provinces served (home2027.jsonLd.areas), shared by ProfessionalService and LocalBusiness. */
function provinces(): Record<string, string>[] {
  return t.home2027.jsonLd.areas.map((name) => ({ "@type": "AdministrativeArea", name }));
}

/** schema.org ProfessionalService (not Store) — one node, referenced by @id from every Service. */
export function organizationJsonLd(): Record<string, unknown> {
  const c = t.company;
  return {
    "@context": "https://schema.org",
    "@type": "ProfessionalService",
    "@id": ORG_ID(),
    name: SITE_NAME,
    legalName: c.legalName,
    url: publicEnv.siteUrl,
    telephone: c.phoneIntl,
    email: c.email,
    foundingDate: c.foundingYear,
    founder: { "@type": "Person", name: t.about.founder.name, jobTitle: t.about.founder.role },
    slogan: c.slogan,
    description: t.home2027.metaDescription,
    areaServed: provinces(),
    address: { "@type": "PostalAddress", addressLocality: c.address, addressRegion: "Panamá", addressCountry: "PA" },
    openingHoursSpecification: [
      { "@type": "OpeningHoursSpecification", dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"], opens: "08:00", closes: "18:00" },
      { "@type": "OpeningHoursSpecification", dayOfWeek: ["Saturday"], opens: "08:00", closes: "12:00" },
    ],
    sameAs: [...SAME_AS],
  };
}

/** One Service per plan, with the exact price the page shows (it comes from catalogo, like the visible card). */
export function serviceJsonLd(o: { name: string; path: string; description: string; price: string; unit: string; region?: boolean }): Record<string, unknown> {
  const url = `${publicEnv.siteUrl}${o.path}`;
  return {
    "@context": "https://schema.org",
    "@type": "Service",
    name: o.name,
    description: o.description,
    url,
    provider: { "@id": ORG_ID() },
    areaServed: o.region ? [PANAMA, ...REGION] : PANAMA,
    offers: {
      "@type": "Offer",
      price: o.price,
      priceCurrency: "USD",
      url,
      priceSpecification: { "@type": "UnitPriceSpecification", price: o.price, priceCurrency: "USD", unitText: o.unit, valueAddedTaxIncluded: false },
    },
  };
}

export interface Crumb {
  name: string;
  path: string;
}

export function breadcrumbJsonLd(items: Crumb[]): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((c, i) => ({ "@type": "ListItem", position: i + 1, name: c.name, item: `${publicEnv.siteUrl}${c.path}` })),
  };
}

export function faqJsonLd(items: { q: string; a: string }[]): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map((i) => ({ "@type": "Question", name: i.q, acceptedAnswer: { "@type": "Answer", text: i.a } })),
  };
}

/** Home 2027: the business as a LocalBusiness (phone, address in San Francisco, the three provinces it serves). */
export function localBusinessJsonLd(): Record<string, unknown> {
  const j = t.home2027.jsonLd;
  return {
    "@context": "https://schema.org",
    "@type": "LocalBusiness",
    "@id": `${publicEnv.siteUrl}/#negocio`,
    name: j.name,
    url: publicEnv.siteUrl,
    telephone: t.company.phoneIntl,
    email: t.home2027.footer.email,
    image: `${publicEnv.siteUrl}/img/hero.jpg`,
    logo: `${publicEnv.siteUrl}/img/logo-color.png`,
    address: { "@type": "PostalAddress", streetAddress: j.streetAddress, addressLocality: j.locality, addressRegion: "Panamá", addressCountry: "PA" },
    areaServed: provinces(),
    parentOrganization: { "@id": ORG_ID() },
  };
}
