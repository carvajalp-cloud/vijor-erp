import { type ChangeEventHandler, Children, type ComponentPropsWithoutRef, type ReactElement, type ReactNode, isValidElement } from "react";

import { cn } from "./cn";

/** Phone first (owner, 2026-11-08): 48 px tall and 16 px text on small screens (no iOS zoom), compact from md up. */
const control =
  "box-border block w-full rounded-lg border border-line bg-white px-3 py-2.5 min-h-12 text-base md:min-h-0 text-ink placeholder:text-slate-400 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/30 disabled:bg-slate-50";

export function Input({ className, ...props }: ComponentPropsWithoutRef<"input">) {
  return <input className={cn(control, className)} {...props} />;
}

export function Textarea({ className, ...props }: ComponentPropsWithoutRef<"textarea">) {
  return <textarea className={cn(control, "min-h-28", className)} {...props} />;
}

/** Up to this many `<option>`s a `Select` renders as buttons (they wrap into rows); longer lists keep the native list. */
export const SELECT_BUTTONS_MAX = 12;

export interface SelectProps extends ComponentPropsWithoutRef<"select"> {
  /**
   * `auto` (default): up to `SELECT_BUTTONS_MAX` options render as one row of big buttons (a radio per option, same
   * `name`, same submitted value, same `onChange(e.target.value)`); more options, or children that are not plain
   * `<option>`s, fall back to the native list. `always` / `never` force one rendering.
   */
  buttons?: "auto" | "always" | "never";
}

interface Opt {
  value: string;
  label: string;
  disabled: boolean;
}

function textOf(node: ReactNode): string {
  return Children.toArray(node)
    .map((c) => (typeof c === "string" || typeof c === "number" ? String(c) : isValidElement(c) ? textOf((c as ReactElement<{ children?: ReactNode }>).props.children) : ""))
    .join("");
}

/** The `<option>` children as data, or null when any child is something else (optgroup, fragments with logic…). */
function optionsOf(children: ReactNode): Opt[] | null {
  const out: Opt[] = [];
  for (const c of Children.toArray(children)) {
    if (!isValidElement(c) || c.type !== "option") return null;
    const p = c.props as { value?: string | number | readonly string[]; children?: ReactNode; disabled?: boolean };
    const label = textOf(p.children);
    out.push({ value: p.value === undefined ? label : String(p.value), label, disabled: p.disabled === true });
  }
  return out;
}

/**
 * The owner works from the phone: a choice among a few options is a row of big buttons, never a drop-down list
 * (brief §6 mobile-first; owner QA 2026-11-08). The buttons are radios, so forms, server actions and `onChange`
 * handlers see exactly what they saw with a `<select>`; the first option is pre-selected like a select would.
 */
export function Select({ className, buttons = "auto", children, ...props }: SelectProps) {
  const opts = buttons === "never" ? null : optionsOf(children);
  const asButtons = opts !== null && (buttons === "always" || opts.length <= SELECT_BUTTONS_MAX);
  if (!asButtons) {
    return (
      <select className={cn(control, className)} {...props}>
        {children}
      </select>
    );
  }
  const { id, name, value, defaultValue, onChange, required, disabled, ...rest } = props;
  const controlled = value !== undefined;
  const current = controlled ? String(value) : defaultValue !== undefined ? String(defaultValue) : (opts[0]?.value ?? "");
  const change = onChange as unknown as ChangeEventHandler<HTMLInputElement> | undefined;
  return (
    <div
      {...(rest as ComponentPropsWithoutRef<"div">)}
      id={id}
      role="radiogroup"
      aria-labelledby={id ? `${id}-label` : undefined}
      aria-required={required ? true : undefined}
      className={cn("flex flex-wrap gap-2", className)}
    >
      {opts.map((o, i) => {
        const checked = o.value === current;
        return (
          <label
            key={`${o.value}-${i}`}
            className={cn(
              "inline-flex min-h-11 cursor-pointer select-none items-center rounded-full border px-4 py-2 text-sm font-semibold transition-colors md:min-h-9",
              "has-checked:border-brand has-checked:bg-brand has-checked:text-white",
              "has-focus-visible:ring-2 has-focus-visible:ring-brand/40 has-focus-visible:ring-offset-1",
              o.disabled || disabled ? "cursor-not-allowed opacity-50" : "border-line bg-white text-ink hover:border-brand",
            )}
          >
            <input
              type="radio"
              className="sr-only"
              name={name}
              value={o.value}
              {...(controlled ? { checked, onChange: change } : { defaultChecked: checked, onChange: change })}
              required={required}
              disabled={o.disabled || disabled}
            />
            {o.label}
          </label>
        );
      })}
    </div>
  );
}

export interface FieldProps {
  label: string;
  htmlFor: string;
  hint?: string | undefined;
  error?: string | undefined;
  required?: boolean | undefined;
  children: ReactNode;
}

/**
 * Label + control + hint/error, with the error wired to the control through aria-describedby by the caller. The label
 * carries `id="<htmlFor>-label"` so a `Select` rendered as buttons (a radiogroup, not a labelable element) can point
 * back to it with aria-labelledby.
 */
export function Field({ label, htmlFor, hint, error, required, children }: FieldProps) {
  return (
    <div className="space-y-1.5">
      <label id={`${htmlFor}-label`} htmlFor={htmlFor} className="block text-sm font-medium text-ink">
        {label}
        {required ? <span aria-hidden="true" className="text-brand"> *</span> : null}
      </label>
      {children}
      {error ? (
        <p id={`${htmlFor}-error`} className="text-sm text-red-600" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p id={`${htmlFor}-hint`} className="text-sm text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function Checkbox({ className, ...props }: ComponentPropsWithoutRef<"input">) {
  return <input type="checkbox" className={cn("mt-1 h-5 w-5 rounded border-line text-brand focus:ring-brand", className)} {...props} />;
}
