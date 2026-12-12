"use client";

import Script from "next/script";
import { useCallback, useEffect, useRef } from "react";


declare global {
  interface Window {
    turnstile?: {
      render: (
        el: HTMLElement,
        opts: { sitekey: string; callback: (token: string) => void; "expired-callback"?: () => void; "error-callback"?: () => void; theme?: string; size?: string },
      ) => string;
      remove: (id: string) => void;
    };
  }
}

/**
 * Cloudflare Turnstile widget (brief §3). Hands the token to the form, which
 * submits it as `turnstileToken`; ventas verifies it. The site key comes from the server page (`TURNSTILE_SITE_KEY`, read at run time); the dev/test key always passes.
 */
export function Turnstile({ siteKey, onToken }: { siteKey: string; onToken: (token: string | null) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const callback = useRef(onToken);
  callback.current = onToken;

  // Stable: the widget is created once per mount. A re-render of the form (busy, error, the token itself)
  // must never remove and recreate it, or the pending challenge restarts and the token arrives late.
  const render = useCallback(() => {
    if (!ref.current || !window.turnstile || widget.current) return;
    widget.current = window.turnstile.render(ref.current, {
      sitekey: siteKey,
      callback: (token) => callback.current(token),
      "expired-callback": () => callback.current(null),
      "error-callback": () => callback.current(null),
      theme: "light",
      size: "flexible",
    });
  }, [siteKey]);

  useEffect(() => {
    render();
    return () => {
      if (widget.current && window.turnstile) window.turnstile.remove(widget.current);
      widget.current = null;
    };
  }, [render]);

  return (
    <>
      <Script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit" strategy="lazyOnload" onLoad={render} />
      <div ref={ref} data-testid="turnstile" className="min-h-[65px]" />
    </>
  );
}
