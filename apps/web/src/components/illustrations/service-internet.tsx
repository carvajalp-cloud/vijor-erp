/** Verbatim from docs/web-2027/diseno-referencia-estatica.html (approved 2026-12-08). Decorative: aria-hidden. */
export function InternetIllustration() {
  return (
    <svg viewBox="0 0 440 320" width="100%" className="mx-auto block max-w-[440px]" aria-hidden="true">
      <circle cx="220" cy="160" r="150" fill="#fff" opacity=".7" />
      <circle cx="110" cy="130" r="70" fill="#fff" stroke="#2E5BFF" strokeWidth="5" />
      <g fill="none" stroke="#2E5BFF" strokeWidth="3">
        <ellipse cx="110" cy="130" rx="30" ry="70" />
        <path d="M40 130 h140 M52 95 h116 M52 165 h116" />
      </g>
      <path d="M178 150 C230 150 230 190 280 190" fill="none" stroke="#30098B" strokeWidth="7" />
      <rect x="280" y="132" width="120" height="90" rx="6" fill="#fff" stroke="#30098B" strokeWidth="3" />
      <path d="M274 132 l12 -22 h108 l12 22z" fill="#30098B" />
      <path
        d="M286 132 q10 14 20 0 q10 14 20 0 q10 14 20 0 q10 14 20 0 q10 14 20 0 q10 14 20 0"
        fill="#FFD84D"
        stroke="#30098B"
        strokeWidth="2"
      />
      <rect x="294" y="168" width="34" height="54" rx="3" fill="#F3F5FF" stroke="#30098B" strokeWidth="2" />
      <rect x="340" y="168" width="46" height="30" rx="3" fill="#F3F5FF" stroke="#30098B" strokeWidth="2" />
      <g transform="translate(70,226)">
        <rect width="150" height="64" rx="10" fill="#fff" stroke="#30098B" strokeWidth="3" />
        <text x="16" y="26" fontSize="12" fontWeight="700" fontFamily="Inter,sans-serif" fill="#30098B">
          1 sola factura
        </text>
        <path d="M16 38 h110 M16 50 h80" stroke="#E6E3F3" strokeWidth="5" strokeLinecap="round" />
      </g>
    </svg>
  );
}
