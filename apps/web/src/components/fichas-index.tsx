import { WRAP } from "@/components/home/home-ui";
import { getServices } from "@/lib/catalogo";
import { SERVERS_SLUG } from "@/lib/fichas";
import { usd } from "@/lib/home";
import { t } from "@/lib/t";

const L = t.fichas.labels;

/** /nuestros-servicios: one link per datasheet; the servers card shows its lowest catalogue price. */
export async function FichasIndex() {
  const services = await getServices();
  const prices = t.fichas.servers.plans
    .map((p) => services.find((s) => s.code === p.code && s.active)?.price ?? null)
    .filter((p): p is string => !!p)
    .sort((a, b) => Number(a) - Number(b));
  const from = prices[0];
  const cards = [
    ...t.fichas.items.map((i) => ({ slug: i.slug, name: i.name, sub: i.tagline })),
    { slug: SERVERS_SLUG, name: t.fichas.servers.name, sub: from ? L.fromServer.replace("{price}", usd(from)) : t.fichas.servers.tagline },
  ];
  return (
    <section className="py-14">
      <div className={WRAP}>
        <h2 className="m-0 text-[28px] font-extrabold">{L.allTitle}</h2>
        <p className="mb-6 mt-2 text-[16px] text-[#55506F]">{L.allText}</p>
        <ul className="m-0 grid list-none gap-4 p-0 sm:grid-cols-2 lg:grid-cols-3">
          {cards.map((c) => (
            <li key={c.slug}>
              <a href={`/servicios/${c.slug}`} className="flex min-h-full flex-col rounded-2xl border border-[#E4E2F0] bg-white p-5 text-[#1C1730] no-underline hover:border-[#2E5BFF]">
                <span className="text-[18px] font-extrabold">{c.name}</span>
                <span className="mt-2 text-[15px] leading-[1.5] text-[#55506F]">{c.sub}</span>
                <span className="mt-3 font-bold text-[#2E5BFF]">{L.seeSheet}</span>
              </a>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
