"use client";

import { useEffect } from "react";

/**
 * Filter forms are plain `<form method="get">`s whose choices are now big buttons (radios): tapping a button applies
 * the filter at once instead of asking for a second tap on "Filtrar" (owner QA 2026-11-08, phone first). Text fields
 * keep the explicit submit. Renders nothing.
 *
 * Only forms that declare `method="get"` in their markup: `form.method` reflects "get" for every form without the
 * attribute, including the server-action forms (ActionForm), so testing the property would submit a resolve or a
 * NetOps-simulator form the moment a radio is tapped.
 */
export function AutoFilter() {
  useEffect(() => {
    const onChange = (e: Event) => {
      const t = e.target;
      if (t instanceof HTMLInputElement && t.type === "radio" && t.form && t.form.getAttribute("method")?.toLowerCase() === "get") {
        t.form.requestSubmit();
      }
    };
    document.addEventListener("change", onChange);
    return () => document.removeEventListener("change", onChange);
  }, []);
  return null;
}
