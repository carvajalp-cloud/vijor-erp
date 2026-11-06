import { JsonLd } from "@/components/json-ld";
import { faqJsonLd } from "@/lib/seo";

/** Native <details> accordion: accessible, indexable, no JavaScript. */
export function Faq({ title, items }: { title: string; items: { q: string; a: string }[] }) {
  if (items.length === 0) return null;
  return (
    <div>
      <h2 className="text-2xl font-bold text-ink sm:text-3xl">{title}</h2>
      <div className="mt-6 divide-y divide-line rounded-xl border border-line bg-white">
        {items.map((item) => (
          <details key={item.q} className="group px-5 py-4">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-left font-semibold text-ink [&::-webkit-details-marker]:hidden">
              {item.q}
              <span aria-hidden="true" className="text-brand transition-transform group-open:rotate-45">
                +
              </span>
            </summary>
            <p className="mt-3 leading-7 text-muted">{item.a}</p>
          </details>
        ))}
      </div>
      <JsonLd data={faqJsonLd(items)} />
    </div>
  );
}
