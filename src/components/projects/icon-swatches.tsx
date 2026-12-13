"use client";

import * as React from "react";
import { CircleOff, FolderClosed } from "lucide-react";

import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";

import { valuePill } from "./project-identity";
import type { ProjectRow } from "./types";

/** Curated project emoji presets (stored in `task_projects.icon`). The mark on
 * cards / the shell header renders whatever the row holds, so these are just
 * defaults, not an enum. */
export const PROJECT_ICONS = [
  "📁",
  "🚀",
  "🎯",
  "📊",
  "📝",
  "💡",
  "🛠️",
  "🧾",
  "💰",
  "📣",
  "🤝",
  "🧪",
  "🌱",
  "🎨",
  "📚",
  "⚙️",
] as const;

/** One swatch's frame: quiet at rest, a contained ring when selected — the
 * offset rings the picker used to wear read as 18 scattered focus states. */
const SWATCH =
  "flex size-8 items-center justify-center rounded-md border leading-none transition-colors hover:bg-muted/60";
const SWATCH_SELECTED = "border-primary/50 bg-muted ring-1 ring-primary/40";

/** Emoji picker shared by the create + settings dialogs. `null` = no icon (the
 * neutral dot, or the legacy color dot for pre-emoji rows). */
export function IconSwatches({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (icon: string | null) => void;
}): React.ReactElement {
  const t = useT();
  const icons = value && !PROJECT_ICONS.some((icon) => icon === value)
    ? [value, ...PROJECT_ICONS]
    : PROJECT_ICONS;
  return (
    <div className="flex flex-wrap items-center gap-1.5 py-0.5">
      <button
        type="button"
        onClick={() => onChange(null)}
        aria-label={t("No icon")}
        aria-pressed={value === null}
        className={cn(SWATCH, "text-muted-foreground", value === null && SWATCH_SELECTED)}
      >
        <CircleOff className="size-3.5" />
      </button>
      {icons.map((icon) => (
        <button
          key={icon}
          type="button"
          onClick={() => onChange(icon)}
          aria-label={icon}
          aria-pressed={value === icon}
          className={cn(SWATCH, "text-base", value === icon && SWATCH_SELECTED)}
        >
          {icon}
        </button>
      ))}
    </div>
  );
}

/** The project's identity mark: its emoji icon when set, otherwise the legacy
 * color dot (rows created before the pickers switched to emoji), otherwise a
 * neutral dot. `className` sizes the emoji (text-*) / dot (size-*) per site. */
export function ProjectMark({
  icon,
  color,
  className,
}: {
  icon?: string | null;
  color?: string | null;
  className?: string;
}): React.ReactElement {
  if (icon) {
    return (
      <span aria-hidden className={cn("shrink-0 text-base leading-none", className)}>
        {icon}
      </span>
    );
  }
  return (
    <span
      aria-hidden
      className={cn("size-3 shrink-0 rounded-full border", className)}
      style={{ backgroundColor: color ?? "var(--muted-foreground)" }}
    />
  );
}

/** A project's icon on its colour, the same on its card and its sidebar row.
 * A project without an emoji or a colour gets a folder on a tint of its own. */
export function ProjectIconTile({ project, small = false }: {
  project: Pick<ProjectRow, "id" | "icon" | "color">;
  small?: boolean;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "grid shrink-0 place-items-center",
        small ? "size-6 rounded-md" : "size-10 rounded-xl",
        project.color ? "bg-muted/60" : valuePill(project.id),
      )}
    >
      {project.icon || project.color ? (
        <ProjectMark icon={project.icon} color={project.color} className={small ? "text-sm" : "text-xl"} />
      ) : (
        <FolderClosed className={small ? "size-3.5" : "size-5"} />
      )}
    </span>
  );
}
