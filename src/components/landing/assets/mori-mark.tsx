/**
 * Mori's generated mark — the blob `blobMark()` draws for that slug, frozen as
 * markup so the motion assets can use it without pulling the generator in.
 * Three assets show the same agent, and gradients need unique ids per instance,
 * hence the `id` prefix.
 */
const BLOB =
  "M24.83,61.64 C23.87,58.19 22.91,56.64 22.44,53.30 C21.97,49.96 22.02,47.98 22.43,44.55 C22.84,41.13 22.73,38.58 24.53,35.78 C26.33,32.97 28.90,32.25 31.65,30.19 C34.39,28.14 35.56,26.33 38.56,25.26 C41.56,24.20 43.59,25.76 46.98,24.75 C50.37,23.74 52.60,20.03 55.91,20.10 C59.22,20.16 60.79,23.21 63.91,25.09 C67.03,26.97 69.53,27.19 71.89,29.71 C74.25,32.24 74.09,34.76 75.97,37.99 C77.84,41.22 81.26,42.84 81.48,46.23 C81.70,49.63 78.24,51.83 77.08,55.35 C75.92,58.87 77.43,61.64 75.55,64.27 C73.67,66.90 70.10,66.57 67.44,68.82 C64.77,71.06 64.75,74.66 61.91,75.75 C59.07,76.84 56.32,74.00 52.92,74.40 C49.52,74.80 47.72,77.84 44.50,77.81 C41.29,77.79 39.80,75.61 36.45,74.27 C33.10,72.93 29.64,73.44 27.37,70.97 C25.10,68.50 25.79,65.09 24.83,61.64Z";

export function MoriMark({ id }: { id: string }) {
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}-g`} gradientUnits="userSpaceOnUse" x1="39.30" y1="11.46" x2="60.70" y2="88.54">
          <stop offset="0" stopColor="hsl(116.94120615627617 92% 68%)" />
          <stop offset="0.52" stopColor="hsl(92 88% 56%)" />
          <stop offset="1" stopColor="hsl(77.03527630623432 82% 46%)" />
        </linearGradient>
        <radialGradient id={`${id}-s`} cx="0.34" cy="0.26" r="0.72">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.5" />
          <stop offset="0.55" stopColor="#ffffff" stopOpacity="0.080" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </radialGradient>
        <clipPath id={`${id}-c`}>
          <path d={BLOB} />
        </clipPath>
      </defs>
      <g transform="rotate(5.3 50 50)">
        <path d={BLOB} fill={`url(#${id}-g)`} />
        <g clipPath={`url(#${id}-c)`}>
          <rect x="0" y="0" width="100" height="100" fill={`url(#${id}-s)`} />
        </g>
        <g transform="rotate(-0.0 50 35.00)">
          <rect x="44.29" y="31.02" width="3.028209229046479" height="7.96" rx="1.5141046145232395" fill="#ffffff" />
          <rect x="52.68" y="31.02" width="3.028209229046479" height="7.96" rx="1.5141046145232395" fill="#ffffff" />
        </g>
        <text
          x="50"
          y="67.30"
          textAnchor="middle"
          fill="#ffffff"
          fontFamily="ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif"
          fontSize="32.29"
          fontWeight="700"
          opacity="0.97"
        >
          M
        </text>
      </g>
    </svg>
  );
}

/** One value replaced by another in place: a count, a button, a status line. */
export function Swap({ from, to, at }: { from: React.ReactNode; to: React.ReactNode; at: number }) {
  return (
    <span className="swap">
      <span data-a="fadeout" style={{ animationDelay: `${at}s` }}>
        {from}
      </span>
      <span data-a="pop" style={{ animationDelay: `${at + 0.15}s` }}>
        {to}
      </span>
    </span>
  );
}
