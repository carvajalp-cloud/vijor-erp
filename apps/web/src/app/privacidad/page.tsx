import type { Metadata } from "next";

import { LegalPage } from "@/components/legal-page";
import { pageMetadata } from "@/lib/seo";
import { t } from "@/lib/t";

export const metadata: Metadata = pageMetadata("/privacidad", t.legal.privacy.metaTitle, t.legal.privacy.sections[0]?.p ?? "");

export default function PrivacyPage() {
  return <LegalPage doc={t.legal.privacy} path="/privacidad" />;
}
