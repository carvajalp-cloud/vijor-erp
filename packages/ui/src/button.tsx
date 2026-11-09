import type { ComponentPropsWithoutRef } from "react";

import { cn } from "./cn";

const variants = {
  primary: "bg-brand text-white hover:bg-brand-dark focus-visible:ring-brand",
  secondary: "bg-white text-brand border border-brand hover:bg-brand-soft focus-visible:ring-brand",
  ghost: "bg-transparent text-ink hover:bg-slate-100 focus-visible:ring-slate-400",
  whatsapp: "bg-[#25D366] text-white hover:bg-[#1ebe5d] focus-visible:ring-[#25D366]",
} as const;
// Phone first (owner, 2026-11-08): every button is at least 44 px tall on small screens; compact sizes from md up.
const sizes = { sm: "min-h-11 px-4 text-sm md:min-h-9 md:px-3", md: "min-h-12 px-5 text-base md:min-h-11", lg: "min-h-12 px-6 text-base sm:text-lg" } as const;

export type ButtonVariant = keyof typeof variants;

export function buttonClasses(variant: ButtonVariant = "primary", size: keyof typeof sizes = "md", className?: string): string {
  return cn(
    "inline-flex items-center justify-center gap-2 rounded-full font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50",
    variants[variant],
    sizes[size],
    className,
  );
}

export interface ButtonProps extends ComponentPropsWithoutRef<"button"> {
  variant?: ButtonVariant;
  size?: keyof typeof sizes;
}

export function Button({ variant = "primary", size = "md", className, type = "button", ...props }: ButtonProps) {
  return <button type={type} className={buttonClasses(variant, size, className)} {...props} />;
}
