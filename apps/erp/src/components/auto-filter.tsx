"use client";

import { useEffect } from "react";

/**
 * Filter forms are plain `<form method="get">`s whose choices are now big buttons (radios): tapping a button applies
 * the filter at once instead of asking for a second tap on "Filtrar" (owner QA 2026-11-08, phone first). Text fields
 * keep the explicit submit. Renders nothing.
 */
export function AutoFilter() {
  useEffect(() => {
    const onChange = (e: Event) => {
      const t = e.target;
      if (t instanceof HTMLInputElement && t.type === "radio" && t.form && t.form.method === "get") t.form.requestSubmit();
    };
    document.addEventListener("change", onChange);
    return () => document.removeEventListener("change", onChange);
  }, []);
  return null;
}
