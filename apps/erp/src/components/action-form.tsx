"use client";

import { Button } from "@vijor/ui";
import { type FormEvent, type ReactNode, startTransition, useActionState, useEffect, useRef } from "react";

import type { ActionResult } from "@/lib/actions";

type Action = (prev: ActionResult | null, fd: FormData) => Promise<ActionResult>;

/**
 * `onSubmit` for a form bound to a `useActionState` action: dispatches it inside `startTransition` instead of letting
 * `<form action>` run it. React 19 resets the uncontrolled fields of a form action as soon as it settles, whatever the
 * action returns, so a submission the service refused would wipe what the person typed. The form keeps its `action`
 * prop for a submission made before hydration; once hydrated, this handler takes over (the prevented submit never
 * calls the action twice and never resets the form).
 */
export function submitKeepingFields(e: FormEvent<HTMLFormElement>, dispatch: (fd: FormData) => void): void {
  e.preventDefault();
  const fd = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
  startTransition(() => dispatch(fd));
}

/**
 * A form bound to a server action with inline feedback (no page reload, no client state to manage). A refused
 * submission keeps the fields as they were typed; a successful one clears them, unless `resetOnSuccess={false}`: edit
 * forms whose fields show the saved values pass it, because a reset would put back the values of the first render.
 */
export function ActionForm({
  action,
  children,
  submitLabel,
  variant = "primary",
  className = "",
  confirm,
  resetOnSuccess = true,
}: {
  action: Action;
  children?: ReactNode;
  submitLabel: string;
  variant?: "primary" | "secondary" | "ghost";
  className?: string;
  confirm?: string | undefined;
  resetOnSuccess?: boolean | undefined;
}) {
  const [state, formAction, pending] = useActionState(action, null);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state?.ok && resetOnSuccess) form.current?.reset();
  }, [state, resetOnSuccess]);
  return (
    <form
      ref={form}
      action={formAction}
      className={className}
      onSubmit={(e) => {
        if (confirm && !window.confirm(confirm)) {
          e.preventDefault();
          return;
        }
        submitKeepingFields(e, formAction);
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
