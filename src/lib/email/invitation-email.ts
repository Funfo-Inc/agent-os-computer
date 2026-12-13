/**
 * The invitation email for someone who already has an account (a brand-new
 * address gets Supabase's invite instead, rendered by the `send-email` hook).
 * Pure string work so it renders and tests without the route's Supabase and
 * env dependencies.
 */

import { emailButton, emailLayout, emailPanel } from "@/lib/email/layout";

export function workspaceInvitationEmail({
  workspaceName,
  role,
  notificationsUrl,
  appUrl,
}: {
  workspaceName: string;
  role: "admin" | "member";
  notificationsUrl: string;
  /** App origin the brand mark is served from. */
  appUrl?: string | null;
}): { subject: string; text: string; html: string } {
  const intro = "Sign in to review this agent computer invitation from your notifications.";
  const footer = "If you weren't expecting this invitation, you can ignore this email.";
  return {
    subject: `You're invited to ${workspaceName}`,
    text: [
      `You've been invited to join ${workspaceName} as ${role}.`,
      "",
      "Sign in to Agent OS and review the invitation from Notifications:",
      notificationsUrl,
      "",
      footer,
    ].join("\n"),
    html: emailLayout({
      lang: "en",
      preheader: `You've been invited to join ${workspaceName} as ${role}.`,
      title: `You've been invited to ${workspaceName}`,
      intro,
      body:
        emailPanel({ label: "Agent computer", value: workspaceName, note: `You were invited as ${role}.` }) +
        emailButton({ label: "Accept invitation", href: notificationsUrl }),
      footer,
      appUrl,
    }),
  };
}
