import Link from "next/link";

import type { GuideMeta } from "@/lib/guides";

export function GuideList({ guides }: { guides: GuideMeta[] }) {
  return (
    <ul className="mt-6 grid gap-4 md:grid-cols-2">
      {guides.map((g) => (
        <li key={`${g.section}/${g.slug}`}>
          <Link href={`/${g.section}/${g.slug}`} className="block h-full rounded-xl border border-line p-4 hover:border-brand">
            <h3 className="font-semibold text-ink">{g.heading}</h3>
            <p className="mt-1 text-sm leading-6 text-muted">{g.description}</p>
          </Link>
        </li>
      ))}
    </ul>
  );
}
