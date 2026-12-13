"use client";

import * as React from "react";
import { usePathname } from "next/navigation";

import { ApplicationShell7 } from "@/components/application-shell7.base";
import { OnboardingModal } from "@/components/onboarding/onboarding-modal";
import { UsernameSetupModal } from "@/components/onboarding/username-setup-modal";
import { LocalWelcome } from "@/components/onboarding/local/local-welcome";
import { localWelcomeStep } from "@/components/onboarding/local/welcome-step";
import { MemberOnboardingEntry } from "@/components/onboarding/member-onboarding-entry";
import { OwnerSetupWizard } from "@/components/onboarding/owner-setup/owner-setup-wizard";
import { MemberPresenceProvider } from "@/components/presence/member-presence";
import { MeetingRecorderProvider } from "@/components/chat/meeting-recorder/meeting-recorder-provider";
import { SpecialistUpdateQueueProvider } from "@/components/integrations/specialist-update-queue";
import { LocaleProvider, type Locale } from "@/lib/i18n";
import { isLocalEdition } from "@/lib/local-edition";

/**
 * Thin client wrapper around the application shell that conditionally
 * renders the onboarding modal on top. The shell itself is rendered
 * regardless so the blurred backdrop has real chrome to sit on, and so
 * `router.refresh()` after a successful create transitions straight
 * into the live app without an extra navigation.
 */
export function AppShellWithOnboarding({
  needsOnboarding,
  needsUsername,
  email,
  locale,
  canCreateWorkspace,
  pendingInvitationCount,
  showOwnerSetup,
  workspaceTenantId,
  memberOnboardingEnabled = false,
  memberPresenceEnabled = false,
  viewerUserId = null,
}: {
  needsOnboarding: boolean;
  needsUsername: boolean;
  email: string | null;
  locale: Locale;
  canCreateWorkspace: boolean;
  pendingInvitationCount: number;
  /** The owner's first visit to a new agent computer: open the setup wizard. */
  showOwnerSetup: boolean;
  workspaceTenantId: string;
  memberOnboardingEnabled?: boolean;
  /**
   * Tenant flag from the same server config the presence API reads. The
   * provider follows live browser auth to determine account eligibility.
   */
  memberPresenceEnabled?: boolean;
  viewerUserId?: string | null;
}) {
  const pathname = usePathname();
  const showingPendingInvitations =
    (pathname === "/inbox/notifications" ||
      /\/inbox\/notifications$/.test(pathname ?? "")) &&
    pendingInvitationCount > 0;

  // The owner's setup wizard shows once per (owner, agent computer); closing
  // it opens a personal setup chat with their Agent Manager. The member
  // welcome flow, when its rollout flag is on, owns onboarding instead.
  const [wizardDismissed, setWizardDismissed] = React.useState(false);
  React.useEffect(() => {
    setWizardDismissed(false);
  }, [workspaceTenantId]);
  const wizardVisible =
    !memberOnboardingEnabled && !needsUsername && !needsOnboarding && showOwnerSetup && !wizardDismissed;

  // A local edition (the Mac app) has one person and one agent computer that
  // already runs, so it gets its own welcome in place of the username box, the
  // create-or-join box and the owner setup wizard below. The cloud never takes
  // this branch (docs/plans/mac-first-launch.md).
  if (isLocalEdition()) {
    const step = localWelcomeStep({ needsUsername, needsOnboarding, showOwnerSetup });
    return (
      <LocaleProvider initialLocale={locale}>
        <MemberPresenceProvider
          enabled={memberPresenceEnabled}
          tenantId={workspaceTenantId}
          userId={viewerUserId}
        >
          <MeetingRecorderProvider>
            <SpecialistUpdateQueueProvider>
              <ApplicationShell7 />
            </SpecialistUpdateQueueProvider>
          </MeetingRecorderProvider>
        </MemberPresenceProvider>
        <LocalWelcome step={step} fallbackLocale={locale} workspaceTenantId={workspaceTenantId} />
      </LocaleProvider>
    );
  }

  return (
    <LocaleProvider initialLocale={locale}>
      {/* Presence wraps the whole shell, not one module: any visible app page
          keeps its member online, and the org chart reads the same scope. */}
      <MemberPresenceProvider
        enabled={memberPresenceEnabled}
        tenantId={workspaceTenantId}
        userId={viewerUserId}
      >
        {/* Above the pages, so a meeting recording and the Talent pool's
            specialist updates keep going while you move around the app
            (docs/meeting-minutes.md). */}
        <MeetingRecorderProvider>
          <SpecialistUpdateQueueProvider>
            <ApplicationShell7 />
          </SpecialistUpdateQueueProvider>
        </MeetingRecorderProvider>
      </MemberPresenceProvider>
      {needsUsername ? <UsernameSetupModal email={email} /> : null}
      {!needsUsername && needsOnboarding && !showingPendingInvitations ? (
        <OnboardingModal
          email={email}
          canCreateWorkspace={canCreateWorkspace}
          pendingInvitationCount={pendingInvitationCount}
        />
      ) : null}
      {memberOnboardingEnabled && <MemberOnboardingEntry active={!needsUsername && !needsOnboarding} />}
      {wizardVisible && (
        <OwnerSetupWizard workspaceTenantId={workspaceTenantId} onClose={() => setWizardDismissed(true)} />
      )}
    </LocaleProvider>
  );
}
