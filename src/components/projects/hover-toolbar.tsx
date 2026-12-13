"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import "./hover-toolbar.css";

/** Embedded app chrome reveals from a small top-edge target, without moving content.
 * Focus and open popups keep it available; touch devices get a visible bar. */
export function HoverToolbar({ children, className }: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div data-hover-toolbar="" className="hover-toolbar print:hidden">
      <div data-hover-toolbar-edge="" className="hover-toolbar-edge" aria-hidden="true" />
      <div data-hover-toolbar-surface="" className={cn("hover-toolbar-surface", className)}>
        {children}
      </div>
    </div>
  );
}
