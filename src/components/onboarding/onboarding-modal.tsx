"use client";

import * as React from "react";

import { RuntimeCreateForm } from "@/components/runtime/runtime-create-form";
import { Button } from "@/components/ui/button";
import { updateShellUrl } from "@/components/shell/navigation";
import { useWorkspacePath } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";

/**
 * Non-dismissible welcome modal shown on top of the app shell whenever
 * a signed-in user has zero tenant memberships. The only ways out are:
 *   - successfully create or join a workspace,
 *   - or sign out via the footer link.
 *
 * Custom modal (not shadcn `Dialog`) so we can drop every dismissal
 * path: no Esc handler, no overlay-click close, no close button.
 */
export function OnboardingModal({
  email,
  canCreateWorkspace,
  pendingInvitationCount,
}: {
  email: string | null;
  canCreateWorkspace: boolean;
  pendingInvitationCount: number;
}) {
  const t = useT();
  const toWorkspacePath = useWorkspacePath();
  const [creatingWorkspace, setCreatingWorkspace] = React.useState(false);

  // Lock background scroll while the modal is mounted. The shell
  // behind it is fully rendered (just blurred) and we don't want
  // wheel/touch events bleeding through.
  React.useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  // Focus-trap: keep Tab cycling inside the dialog so a keyboard user
  // can't accidentally land on a button in the blurred shell.
  const dialogRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const root = dialogRef.current;
    if (!root) return;

    const focusables = () =>
      Array.from(
        root.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );

    focusables()[0]?.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Tab") return;
      const items = focusables();
      if (items.length === 0) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const active = document.activeElement as HTMLElement | null;
      if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    }

    root.addEventListener("keydown", onKeyDown);
    return () => root.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-title"
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-background/30 px-4 py-12 backdrop-blur-md"
    >
      <div className="relative w-full max-w-md space-y-6">
        <div className="space-y-6 rounded-2xl border bg-background p-6 shadow-sm">
          <header className="flex flex-col items-center gap-3 text-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/images/agent-os-mark.svg"
              alt="Agent OS"
              className="h-14 w-14 [image-rendering:pixelated]"
            />
            <div className="space-y-1">
              <h1
                id="onboarding-title"
                className="text-lg font-semibold tracking-tight"
              >
                {t("Welcome to Agent OS")}
              </h1>
              <p className="text-sm text-balance text-muted-foreground">
                {t("One last step: join an existing agent computer or create one for your team.")}
              </p>
            </div>
          </header>

          {pendingInvitationCount > 0 ? (
            <div className="rounded-lg border border-sky-500/30 bg-sky-500/5 p-3 text-sm">
              <p className="font-medium text-sky-800 dark:text-sky-200">
                {t(
                  pendingInvitationCount === 1
                    ? "You have {count} pending agent computer invitation."
                    : "You have {count} pending agent computer invitations.",
                  { count: pendingInvitationCount },
                )}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {t("Review your notifications to join an existing agent computer, or create a new agent computer below.")}
              </p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="mt-3 w-full"
                onClick={() => updateShellUrl(toWorkspacePath("/inbox/notifications"))}
              >
                {t("View notifications")}
              </Button>
            </div>
          ) : null}

          {canCreateWorkspace ? (
            <RuntimeCreateForm
              submitLabel="Create agent computer"
              onPendingChange={setCreatingWorkspace}
            />
          ) : (
            <div className="rounded-lg border bg-muted/40 p-3 text-sm">
              <p className="font-medium">{t("Agent computer creation is restricted.")}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {t("Ask an owner to invite you to an existing agent computer.")}
              </p>
            </div>
          )}
        </div>

        <div className="text-center text-[11px] text-muted-foreground">
          {email ? (
            <>
              {t("Signed in as")} <span className="font-medium">{email}</span> ·{" "}
            </>
          ) : null}
          <SignOutLink disabled={creatingWorkspace} />
        </div>
      </div>
    </div>
  );
}

function SignOutLink({ disabled = false }: { disabled?: boolean }) {
  const t = useT();
  // Posts to the existing /auth/sign-out handler. A real form submit
  // (rather than fetch + manual redirect) keeps this working even if
  // JS hydration is somehow broken inside the modal.
  return (
    <form
      method="post"
      action="/auth/sign-out"
      className="inline"
    >
      <button
        type="submit"
        disabled={disabled}
        className="underline-offset-4 hover:underline"
      >
        {t("Sign out")}
      </button>
    </form>
  );
}
