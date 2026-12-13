"use client";

import type { LandingContactChannels } from "./try-agents";
import type { LandingSpecialist } from "./talent-catalog";
import type { Locale } from "@/lib/i18n/locales";
import { cn } from "@/lib/utils";

import { LandingControl } from "./control";
import { LandingCta } from "./cta";
import { LandingFeatures } from "./features";
import { LandingFooter } from "./footer";
import { LandingGoogleTagManager } from "./google-tag-manager";
import { LandingHero } from "./hero";
import { LandingLocaleProvider, useLandingLocale } from "./locale";
import { LandingMac } from "./mac";
import { LandingNav } from "./nav";
import { LandingPricing } from "./pricing";
import { LandingProjects } from "./projects";
import { LandingTryAgents } from "./try-agents";
import "./landing.css";

/**
 * The marketing page "/" serves to every visitor (src/app/page.tsx).
 * Copy and reasoning: docs/marketing/landing-page-copy.md. The locale is the
 * one the server negotiated; the nav's dropdown switches it in place.
 */
export function LandingPage({
  locale,
  signedIn,
  specialists,
  contact,
  macDownload,
  gtmContainerId,
  className,
}: {
  locale: Locale;
  signedIn: boolean;
  specialists: LandingSpecialist[];
  /** Which "talk to our team" actions are live (src/lib/landing/contact-channels.ts). */
  contact?: LandingContactChannels;
  /** The Mac installer's address while the download is switched on (src/lib/landing/mac-download.ts). */
  macDownload?: string | null;
  /** The Google Tag Manager container to load, on production only (src/lib/landing/google-tag-manager.ts). */
  gtmContainerId?: string | null;
  /** Font variables the page needs beyond the root layout's: the hand-drawn names in the hero chart, and the Japanese / Chinese families. */
  className?: string;
}) {
  return (
    <LandingLocaleProvider key={locale} initialLocale={locale}>
      {gtmContainerId ? <LandingGoogleTagManager containerId={gtmContainerId} /> : null}
      <LandingRoot className={className}>
        <LandingNav signedIn={signedIn} />
        <main>
          <LandingHero macDownload={macDownload} />
          <LandingTryAgents contact={contact} />
          <LandingFeatures specialists={specialists} />
          <LandingProjects />
          <LandingControl />
          {/* The free way in, right before the plans that cost money. */}
          {macDownload ? <LandingMac href={macDownload} /> : null}
          <LandingPricing />
          <LandingCta macDownload={macDownload} />
        </main>
        <LandingFooter signedIn={signedIn} />
      </LandingRoot>
    </LandingLocaleProvider>
  );
}

/** Carries the live locale as `data-locale`, which landing.css keys the CJK font family on. */
function LandingRoot({ className, children }: { className?: string; children: React.ReactNode }) {
  const { locale } = useLandingLocale();
  return (
    <div
      data-locale={locale}
      className={cn("lp lp-page-wash min-h-screen bg-background text-foreground", className)}
    >
      {children}
    </div>
  );
}
