/** Text wordmark in brand colours until the owner's logo file arrives (phase-1-plan §5). */
export function Logo({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-baseline gap-1 font-extrabold tracking-tight ${className}`} aria-label="Vijor Networks">
      <span className="text-brand">Vijor</span>
      <span className="text-brand-dark">Networks</span>
    </span>
  );
}
