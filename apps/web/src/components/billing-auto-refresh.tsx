"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** While a payment or registration waits for the provider's confirmation, the page re-reads facturacion every few seconds. */
export function BillingAutoRefresh({ everyMs = 5000, maxTimes = 60 }: { everyMs?: number; maxTimes?: number }) {
  const router = useRouter();
  useEffect(() => {
    let n = 0;
    const timer = setInterval(() => {
      n += 1;
      router.refresh();
      if (n >= maxTimes) clearInterval(timer);
    }, everyMs);
    return () => clearInterval(timer);
  }, [router, everyMs, maxTimes]);
  return null;
}
