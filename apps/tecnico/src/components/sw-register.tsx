"use client";

import { useEffect } from "react";

/**
 * Registers the hand-written service worker `/sw.js` with scope `/` (CONTRACT §10.1, ADR-0010). Only in production
 * builds: `next dev` chunks are not content-hashed, so the cache-first rule would serve stale code. The service worker
 * needs a secure context (HTTPS, or http://localhost).
 */
export function SwRegister(): null {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    void navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch((err: unknown) => {
      console.warn("[tecnico] service worker:", err instanceof Error ? err.message : err);
    });
  }, []);
  return null;
}
