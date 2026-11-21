import type { Metadata } from "next";

import { LegalPage } from "@/components/legal-page";
import { pageMetadata } from "@/lib/seo";
import { t } from "@/lib/t";

export const metadata: Metadata = pageMetadata("/cookies", t.legal.cookies.metaTitle, t.legal.cookies.sections[0]?.p ?? "");

export default function CookiesPage() {
  return <LegalPage doc={t.legal.cookies} path="/cookies" />;
}
