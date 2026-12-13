"use client";

import * as React from "react";

import { SandboxedHtmlFrame } from "@/components/ui/sandboxed-html-frame";
import { profileAccentCss } from "@/lib/agents/profile-html";

/**
 * The agent's admin-agent-generated HTML profile in a sandboxed iframe
 * (docs/plans/agent-profile-html.md). Thin profile-specific face of
 * `SandboxedHtmlFrame`, which owns the sandbox, the no-network CSP, and the
 * clamped content-height auto-sizing. Shared by the chat hub's Profile card
 * and the agent detail's Profile view.
 *
 * Hands the document the agent's own accent tokens (`profileAccentCss`), so a
 * card can be painted in the colour of the avatar it renders under instead of
 * a palette the authoring agent invented — it cannot compute the app's hash
 * itself. Pass the agent's identity for that; omit it and the document renders
 * exactly as it always did.
 */
export function AgentProfileFrame({
  html,
  title,
  slug,
  name,
  isLeader,
  templateId,
  fit = "clamped",
  onNavigate,
}: {
  html: string;
  title: string;
  /** The agent this profile belongs to — the source of its accent tokens. */
  slug?: string | null;
  name?: string | null;
  isLeader?: boolean;
  /** The agent's stamped `agents.template_id`, when the caller has the row. */
  templateId?: string | null;
  /** "clamped" (default) caps at a card-sized 900px and scrolls internally —
   * for embedding among other cards (chat hub profile). "natural" follows the
   * content height so the page stays the only scroller — for dedicated
   * surfaces like the agent detail's Profile view. */
  fit?: "clamped" | "natural";
  /**
   * Act on a destination the profile asks for (`profileNavHtml` in
   * `src/lib/specialists/profile-card.ts` — e.g. a setup step pointing at the
   * Channels tab). The profile names a destination, never a URL, and the host
   * decides what it means; pass nothing and such requests are ignored.
   */
  onNavigate?: (target: string) => void;
}) {
  return (
    <SandboxedHtmlFrame
      html={html}
      title={title}
      fit={fit}
      headCss={profileAccentCss({ slug, name, isLeader, templateId })}
      followAppScheme
      onNavigate={onNavigate}
    />
  );
}
