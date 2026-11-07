"use client";

import { Button } from "@vijor/ui";
import { type ReactNode, useActionState } from "react";

import type { ActionResult } from "@/lib/actions";

type Action = (prev: ActionResult | null, fd: FormData) => Promise<ActionResult>;

/** A form bound to a server action with inline feedback (no page reload, no client state to manage). */
export function ActionForm({ action, children, submitLabel, variant = "primary", className = "", confirm }: { action: Action; children?: ReactNode; submitLabel: string; variant?: "primary" | "secondary" | "ghost"; className?: string; confirm?: string | undefined }) {
  const [state, formAction, pending] = useActionState(action, null);
  return (
    <form
      action={formAction}
      className={className}
      onSubmit={(e) => {
        if (confirm && !window.confirm(confirm)) e.preventDefault();
      }}
    >
      {children}
      <div className="mt-3 flex items-center gap-3">
        <Button type="submit" variant={variant} size="sm" disabled={pending}>
          {pending ? "…" : submitLabel}
        </Button>
        {state ? <span className={`text-sm ${state.ok ? "text-green-700" : "text-red-600"}`}>{state.message}</span> : null}
      </div>
    </form>
  );
}
