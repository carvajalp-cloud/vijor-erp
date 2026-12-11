"use client";

import { useState } from "react";

import { downtimeLossCents, formatUsdCents } from "@/lib/downtime";

interface Labels {
  sales: string;
  hours: string;
  result: string;
  empty: string;
  note: string;
  cta: string;
}

const INPUT =
  "box-border mt-2 block min-h-12 w-full rounded-2xl border border-[#B9B4D6] bg-white px-4 py-3 text-[18px] text-[#14102B]";

/** Two numbers in, one line out. Runs only in the browser: nothing is stored or sent anywhere. */
export function DowntimeCalc({ price, waHref, labels }: { price: string; waHref: string; labels: Labels }) {
  const [sales, setSales] = useState("");
  const [hours, setHours] = useState("1");
  const loss = downtimeLossCents(sales, hours);
  return (
    <div className="mt-8 max-w-[640px] rounded-[26px] border border-[#E6E3F3] bg-[#F6F5FC] p-7">
      <div className="grid gap-5">
        <label className="block text-[16px] font-bold text-[#14102B]">
          {labels.sales}
          <input
            type="number"
            inputMode="decimal"
            min={0}
            step="any"
            value={sales}
            onChange={(e) => setSales(e.target.value)}
            className={INPUT}
            data-calc="sales"
          />
        </label>
        <label className="block text-[16px] font-bold text-[#14102B]">
          {labels.hours}
          <input
            type="number"
            inputMode="decimal"
            min={0}
            step="any"
            value={hours}
            onChange={(e) => setHours(e.target.value)}
            className={INPUT}
            data-calc="hours"
          />
        </label>
      </div>
      <p aria-live="polite" data-calc="result" className="mb-0 mt-6 text-[20px] font-extrabold leading-[1.4] text-[#30098B]">
        {loss > 0 ? labels.result.replace("{loss}", formatUsdCents(loss)).replace("{price}", price) : labels.empty}
      </p>
      <p className="mb-0 mt-2 text-[13px] text-[#6B6785]">{labels.note}</p>
      <a
        href={waHref}
        className="mt-6 box-border inline-flex min-h-[54px] items-center rounded-full bg-[#15803D] px-[26px] py-4 text-[17px] font-extrabold text-white no-underline hover:text-white"
      >
        {labels.cta}
      </a>
    </div>
  );
}
