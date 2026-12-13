import * as React from "react";

import { cn } from "@/lib/utils";

/** All invitation and contact CTAs lead directly to Rosa and Sana. */
export const INVITE_HREF = "#try-agents";
export const SIGN_IN_HREF = "/login";

/** The four accents, by the section they colour. */
export type Tone = "orange" | "yellow" | "emerald" | "azure" | "violet" | "rose";

export function toneStyle(tone: Tone): React.CSSProperties {
  return { "--tone": `var(--${tone})` } as React.CSSProperties;
}

export function Wrap({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn("lp-wrap", className)} {...props} />;
}

/** A section's small caps label, with the tone's blob in front. */
export function Eyebrow({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      className={cn(
        "lp-eyebrow inline-flex items-center gap-2 text-xs font-semibold tracking-[0.09em] uppercase",
        className,
      )}
      style={{ color: "var(--tone)" }}
      {...props}
    />
  );
}

/** A bullet list whose bullets are the tone's blob, not a dot. */
export function Feats({ items, className }: { items: string[]; className?: string }) {
  return (
    <ul className={cn("grid gap-3.5", className)}>
      {items.map((item) => (
        <li
          key={item}
          className="relative pl-6.5 text-[14.5px] leading-relaxed text-foreground/80"
        >
          <span aria-hidden className="lp-blob absolute top-[7px] left-0 size-3" />
          {item}
        </li>
      ))}
    </ul>
  );
}
