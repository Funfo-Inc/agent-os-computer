import * as React from "react";

import { BRAND_BADGE, brandBadgeSize, brandMark, faceLayout } from "./blob";

const brand = brandMark();
const brandFace = faceLayout(brand.eyes, "badge");
const badgeSize = brandBadgeSize(brand.shape, brandFace.badgeY);

/** A minimal desktop monitor with the monochrome Agent OS mark. */
export function AgentComputerMark({ className }: { className?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" fill="none" aria-hidden="true" className={className}>
      <g stroke="currentColor" strokeWidth="3.25" strokeLinecap="round" strokeLinejoin="round">
        <rect x="8" y="14" width="84" height="56" rx="9" />
        <path d="M50 70v15m-16 0h32" />
      </g>
      <g transform="translate(26 18) scale(.48)">
        <g transform={`rotate(${brand.tilt} 50 50)`}>
          <path d={brand.shape.path} fill="currentColor" />
          <g fill="var(--card, white)">
            {[-1, 1].map((side) => <rect key={side}
              x={50 + side * brand.eyes.gap / 2 - brand.eyes.width / 2}
              y={brandFace.eyeY - brand.eyes.height / 2}
              width={brand.eyes.width} height={brand.eyes.height} rx={brand.eyes.width / 2} />)}
            <text x="50" y={brandFace.badgeY + badgeSize * .35} textAnchor="middle"
              fontFamily="ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif"
              fontSize={badgeSize} fontWeight="700" letterSpacing="-.02em">{BRAND_BADGE}</text>
          </g>
        </g>
      </g>
    </svg>
  );
}
