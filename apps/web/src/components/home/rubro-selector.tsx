"use client";

import Image from "next/image";
import { useState } from "react";

import { RubroIcon } from "@/components/illustrations/rubro-icons";

export interface RubroView {
  key: string;
  name: string;
  head: string;
  who: string;
  imageAlt: string;
  pains: string[];
  sols: { t: string; d: string }[];
  /** wa.me link with the rubro's prewritten message (built on the server) */
  wa: string;
}

export interface RubroLabels {
  groupLabel: string;
  painsTitle: string;
  solsTitle: string;
  cta: string;
}

/** The 8 business types: pills with aria-pressed and one panel (data and copy come from the server). */
export function RubroSelector({ items, labels }: { items: RubroView[]; labels: RubroLabels }) {
  const [active, setActive] = useState(0);
  const r = items[active]!;
  return (
    <>
      <div
        role="group"
        aria-label={labels.groupLabel}
        className="mt-8 flex flex-wrap gap-[10px] max-[600px]:flex-nowrap max-[600px]:overflow-x-auto max-[600px]:pb-[6px]"
      >
        {items.map((it, i) => {
          const on = i === active;
          return (
            <button
              key={it.key}
              type="button"
              aria-pressed={on}
              data-rubro={it.key}
              onClick={() => setActive(i)}
              className={`box-border inline-flex min-h-12 flex-none cursor-pointer items-center gap-2 rounded-full border-2 px-[18px] py-3 text-[15px] font-bold ${
                on
                  ? "border-[#30098B] bg-[#30098B] text-white"
                  : "border-[#E6E3F3] bg-white text-[#14102B] hover:border-[#30098B]"
              }`}
            >
              <RubroIcon rubro={it.key} />
              {it.name}
            </button>
          );
        })}
      </div>
      <div
        data-rubro-panel={r.key}
        aria-live="polite"
        className="mt-7 flex flex-wrap overflow-hidden rounded-[32px] border border-[#E6E3F3] bg-white"
      >
        <div
          className="flex min-w-0 flex-[1_1_340px] flex-col gap-4 bg-[#30098B] p-[clamp(22px,4vw,40px)] text-white"
          style={{ backgroundImage: "linear-gradient(160deg,#30098B,#2A2FC9)" }}
        >
          <div className="relative aspect-[16/10] w-full overflow-hidden rounded-[20px] border-[3px] border-white/35">
            <Image
              key={r.key}
              src={`/img/rub-${r.key}.jpg`}
              alt={r.imageAlt}
              fill
              sizes="(max-width: 860px) calc(100vw - 96px), 420px"
              className="object-cover"
            />
          </div>
          <div className="text-[15px] font-bold text-white opacity-90">{r.name}</div>
          <h3 className="m-0 text-[34px] font-extrabold leading-[1.12]">{r.head}</h3>
          <p className="m-0 text-[16px] leading-[1.55] text-white">{r.who}</p>
          <a
            href={r.wa}
            className="mt-2 box-border inline-flex min-h-[50px] items-center self-start rounded-full bg-white px-[22px] py-[14px] font-extrabold text-[#30098B] no-underline hover:text-[#30098B]"
          >
            {labels.cta}
          </a>
        </div>
        <div className="flex min-w-0 flex-[1_1_480px] flex-wrap gap-7 p-[clamp(22px,4vw,40px)]">
          <div className="min-w-0 flex-[1_1_220px]">
            <div className="text-[14px] font-extrabold uppercase tracking-[1px] text-[#C2410C]">
              {labels.painsTitle}
            </div>
            <ul className="mb-0 mt-4 flex list-none flex-col gap-3 p-0">
              {r.pains.map((p) => (
                <li
                  key={p}
                  className="flex items-start gap-[10px] rounded-[14px] bg-[#FFF8F3] p-[14px] leading-[1.45]"
                >
                  <span className="font-extrabold text-[#E11D48]" aria-hidden="true">
                    ✕
                  </span>
                  <span>{p}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="min-w-0 flex-[1_1_220px]">
            <div className="text-[14px] font-extrabold uppercase tracking-[1px] text-[#0E7A3E]">
              {labels.solsTitle}
            </div>
            <ul className="mb-0 mt-4 flex list-none flex-col gap-3 p-0">
              {r.sols.map((s) => (
                <li
                  key={s.t}
                  className="flex items-start gap-[10px] rounded-[14px] bg-[#F0FBF4] p-[14px] leading-[1.45]"
                >
                  <span className="font-extrabold text-[#16A34A]" aria-hidden="true">
                    ✓
                  </span>
                  <span>
                    <strong>{s.t}</strong>
                    <br />
                    <span className="text-[#55506F]">{s.d}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </>
  );
}
