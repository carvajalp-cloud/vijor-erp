import { createElement } from "react";

// relative on purpose: the unit test (src/lib/attribution.test.ts) renders this component without the "@/" alias
import { captureScript } from "../lib/attribution";

/**
 * Phase 6 (D28): records the visit's first/last touch in first-party storage. Renders no visible content.
 * A server component on purpose (Lighthouse round 3): it emits one small inline script that captures the URL and
 * referrer at load and stores the touch when the browser is idle — no client component in the root layout, so
 * no layout chunk to download and nothing to hydrate. The script never throws.
 * `createElement` instead of JSX so the unit test (plain vitest, `jsx: preserve`) renders it without a React global.
 */
export function AttributionCapture() {
  return createElement("script", { id: "vijor-atr", dangerouslySetInnerHTML: { __html: captureScript() } });
}
