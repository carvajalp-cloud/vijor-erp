import Link from "next/link";

import { JsonLd } from "@/components/json-ld";
import { type Crumb, breadcrumbJsonLd } from "@/lib/seo";
import { t } from "@/lib/t";

/** Visible trail + BreadcrumbList with the same items (home first, current page last, not linked). */
export function Breadcrumbs({ items }: { items: Crumb[] }) {
  const all: Crumb[] = [{ name: t.nav.home, path: "/" }, ...items];
  return (
    <>
      <nav aria-label="Ruta de navegación" className="mb-4 text-sm text-muted">
        <ol className="flex flex-wrap items-center gap-1">
          {all.map((c, i) => (
            <li key={c.path} className="flex items-center gap-1">
              {i > 0 ? <span aria-hidden="true">/</span> : null}
              {i < all.length - 1 ? (
                <Link href={c.path} className="hover:text-brand hover:underline">
                  {c.name}
                </Link>
              ) : (
                <span aria-current="page" className="text-ink">
                  {c.name}
                </span>
              )}
            </li>
          ))}
        </ol>
      </nav>
      <JsonLd data={breadcrumbJsonLd(all)} />
    </>
  );
}
