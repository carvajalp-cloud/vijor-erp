import { Container } from "@vijor/ui";
import type { ReactNode } from "react";

/** Title band of the public document pages (same look as the site's PageIntro, without breadcrumbs). */
export function PageIntro({ title, text, children }: { title: string; text?: string | undefined; children?: ReactNode }) {
  return (
    <div className="border-b border-line bg-brand-soft/60">
      <Container className="py-12 sm:py-16">
        <h1 className="text-3xl font-extrabold tracking-tight text-ink sm:text-5xl">{title}</h1>
        {text ? <p className="mt-4 max-w-3xl text-lg leading-8 text-muted">{text}</p> : null}
        {children}
      </Container>
    </div>
  );
}
