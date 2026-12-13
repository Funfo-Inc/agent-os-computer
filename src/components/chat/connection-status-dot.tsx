import { cn } from "@/lib/utils";

/** Status is also conveyed by each control's label, so the dot is decorative. */
export function ConnectionStatusDot({ connected = false }: { connected?: boolean }) {
  return (
    <span
      className={cn("size-1.5 shrink-0 rounded-full", connected ? "bg-emerald-500" : "bg-orange-500")}
      aria-hidden="true"
    />
  );
}
