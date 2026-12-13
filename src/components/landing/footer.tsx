"use client";

import Image from "next/image";
import { PRODUCT_NAME, punchLine } from "@/lib/branding";

import { INVITE_HREF, SIGN_IN_HREF, Wrap } from "./bits";
import { useLandingLocale } from "./locale";

/** The company that develops Agent OS; its own site carries the full details. */
const COMPANY_HREF = "https://www.agent-os.sh/";

/**
 * Only links that go somewhere. Docs, changelog, status and a contact page
 * don't exist yet, and a footer of dead `#` links reads worse than a short one
 * — add each the day it has a URL.
 */
export function LandingFooter({ signedIn }: { signedIn: boolean }) {
  const { t, tx, locale } = useLandingLocale();
  const columns: { title: string; links: { href: string; label: string }[] }[] = [
    {
      title: t("Product"),
      links: [
        { href: "#feature-computer", label: t("The agent computer") },
        { href: "#feature-talent", label: t("Talent pool") },
        { href: "#feature-channels", label: t("Everywhere your team works") },
        { href: "#projects", label: t("Projects") },
        { href: "#feature-access", label: t("Shared agents & skills") },
        { href: "#feature-thread", label: t("Shared threads") },
      ],
    },
    {
      title: t("Company"),
      links: [
        { href: "#control", label: t("Security") },
        { href: "#pricing", label: t("Pricing") },
        { href: INVITE_HREF, label: t("Request an invite") },
        { href: signedIn ? "/app" : SIGN_IN_HREF, label: signedIn ? t("Open agent computer") : t("Sign in") },
      ],
    },
  ];
  return (
    <footer className="border-t border-border pt-12 pb-14">
      <Wrap>
        <div className="flex flex-wrap gap-x-16 gap-y-8">
          <div className="max-w-[46ch]">
            <a href="#top" className="inline-flex items-center gap-2 text-[17px] font-bold tracking-tight">
              <Image src="/images/agent-os-mark.svg" alt="" width={30} height={30} className="size-[30px] shrink-0" />
              {PRODUCT_NAME}
            </a>
            <p className="mt-3.5 text-[13.5px] leading-[1.66] text-muted-foreground">{punchLine(locale)}</p>
            <p id="company" className="mt-3.5 scroll-mt-[104px] text-[13.5px] leading-[1.66] text-muted-foreground">
              {tx("Agent OS is developed by {company}, where more than 100 agents support the team.", {
                company: (
                  <a
                    href={COMPANY_HREF}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium text-foreground underline underline-offset-2 transition-colors hover:text-foreground/70"
                  >
                    {t("Funfo Inc.")}
                  </a>
                ),
              })}
            </p>
          </div>
          <div className="flex flex-wrap gap-x-11 gap-y-8 sm:ml-auto">
            {columns.map((column) => (
              <div key={column.title} className="flex flex-col gap-2.5 text-[13.5px]">
                <b className="text-xs font-semibold tracking-[0.07em] text-muted-foreground uppercase">
                  {column.title}
                </b>
                {column.links.map((link) => (
                  <a
                    key={link.href}
                    href={link.href}
                    className="text-foreground/70 transition-colors hover:text-foreground"
                  >
                    {link.label}
                  </a>
                ))}
              </div>
            ))}
          </div>
        </div>
        {/* Google's OAuth review requires the homepage to link the privacy policy. */}
        <div className="mt-10 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border pt-5 text-[12.5px] text-muted-foreground">
          <span>{t("© 2026 Funfo Inc.")}</span>
          <a href={`/privacy?lang=${locale}`} className="transition-colors hover:text-foreground">
            {t("Privacy Policy")}
          </a>
          <a href={`/terms?lang=${locale}`} className="transition-colors hover:text-foreground">
            {t("Terms of Service")}
          </a>
        </div>
      </Wrap>
    </footer>
  );
}
