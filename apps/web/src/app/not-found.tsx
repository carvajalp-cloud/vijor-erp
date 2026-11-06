import { Container, buttonClasses } from "@vijor/ui";
import Link from "next/link";

import { t } from "@/lib/t";

export default function NotFound() {
  return (
    <Container className="max-w-2xl py-24 text-center">
      <h1 className="text-3xl font-extrabold text-ink">{t.common.notFoundTitle}</h1>
      <p className="mt-4 text-muted">{t.common.notFoundText}</p>
      <Link href="/" className={buttonClasses("primary", "md", "mt-8")}>
        {t.common.goHome}
      </Link>
    </Container>
  );
}
