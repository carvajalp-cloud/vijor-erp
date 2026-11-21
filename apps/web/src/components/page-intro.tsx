import { Container } from "@vijor/ui";
import type { ReactNode } from "react";

import { Breadcrumbs } from "@/components/breadcrumbs";
import type { Crumb } from "@/lib/seo";

/**
 * `crumbs`: the trail after "Inicio", ending with this page (renders the visible trail and its BreadcrumbList).
 * `art`: optional illustration (the office map with this page's part lit), beside the text on wide screens.
 */
export function PageIntro({
  title,
  text,
  crumbs,
  art,
  children,
}: {
  title: string;
  text?: string | undefined;
  crumbs?: Crumb[] | undefined;
  art?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="border-b border-line bg-brand-soft/60">
      <Container className={`py-12 sm:py-16 ${art ? "grid items-center gap-8 lg:grid-cols-[1.1fr_1fr] lg:gap-12" : ""}`}>
        <div>
          {crumbs && crumbs.length > 0 ? <Breadcrumbs items={crumbs} /> : null}
          <h1 className="text-3xl font-extrabold tracking-tight text-ink sm:text-5xl">{title}</h1>
          {text ? <p className="mt-4 max-w-3xl text-lg leading-8 text-muted">{text}</p> : null}
          {children}
        </div>
        {art ? <div className="mx-auto w-full max-w-xl rounded-3xl bg-white/80 p-2 lg:max-w-none">{art}</div> : null}
      </Container>
    </div>
  );
}
