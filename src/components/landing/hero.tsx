"use client";

import { ArrowDown, ArrowUpRight, Download } from "lucide-react";

import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { BILLING_PLANS } from "@/lib/billing/catalog";

import { HeroAsset } from "./assets/hero";
import { INVITE_HREF, Wrap } from "./bits";
import styles from "./hero.module.css";
import { useLandingLocale } from "./locale";

/**
 * The headline introduces the agent computer as what Agent OS makes from a
 * cloud computer. The explanation names its purpose and tools, then the demo
 * opens with the team before touring the computer's other capabilities.
 */
export function LandingHero({ macDownload }: { macDownload?: string | null }) {
  const { t, tx } = useLandingLocale();
  const price = `$${BILLING_PLANS.starter.monthlyUsd}`;
  return (
    <section id="top" className="relative overflow-hidden pt-[clamp(42px,5vw,72px)] pb-[clamp(24px,3vw,40px)]">
      <Wrap className="relative z-1">
        <div className="mx-auto flex max-w-[1100px] flex-col items-center text-center">
          <h1 className={styles.title}>
            <span>{t("Turn a cloud computer")}</span>
            <span>{t("into an agent computer.")}</span>
          </h1>
          <p className={cn(styles.lede, "mt-6 max-w-[52ch] text-[clamp(15px,1.6vw,19px)] leading-[1.65] text-muted-foreground text-pretty [word-break:auto-phrase]")}>
            {t(
              "Agent OS powers a computer where your team and AI agents work together—with a browser, files, tools, and shared knowledge.",
            )}
          </p>
          <div className="mt-7 flex flex-wrap justify-center gap-3">
            {macDownload ? (
              <a
                href={macDownload}
                className={cn(
                  buttonVariants({ size: "lg" }),
                  "h-12 gap-3 rounded-full px-5 text-[13px] font-semibold shadow-sm sm:px-6 sm:text-[15px]",
                )}
              >
                <Download aria-hidden className="size-4" />
                {t("Download for Mac")}
              </a>
            ) : null}
            <a
              href={INVITE_HREF}
              className={cn(
                buttonVariants(macDownload ? { variant: "outline", size: "lg" } : { size: "lg" }),
                "h-12 gap-3 rounded-full px-5 text-[13px] font-semibold sm:px-6 sm:text-[15px]",
                macDownload ? "bg-background/65" : "shadow-sm",
              )}
            >
              {t("Request an invite")}
              <ArrowUpRight aria-hidden className={cn("size-4", macDownload && "text-muted-foreground")} />
            </a>
            {/* With the download there are already two ways in, and the tour is one scroll away. */}
            {macDownload ? null : (
              <a
                href="#features"
                className={cn(
                  buttonVariants({ variant: "outline", size: "lg" }),
                  "h-12 gap-3 rounded-full bg-background/65 px-5 text-[13px] font-semibold sm:px-6 sm:text-[15px]",
                )}
              >
                {t("See how it works")}
                <ArrowDown aria-hidden className="size-4 text-muted-foreground" />
              </a>
            )}
          </div>
          <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
            {macDownload
              ? tx("Free Mac app for Apple silicon, macOS 26 or later · Proposed Cloud plans from {price}/month", { price })
              : tx("Proposed computer plans from {price}/month · Model usage billed separately", { price })}
          </p>
        </div>
        <figure className="mx-auto mt-[clamp(40px,5vw,64px)] max-w-[920px]">
          <div className={cn("lp-hero-stage", styles.stage)}>
            <div aria-hidden className="lp-hero-panel" />
            <div className={styles.computer}>
              <div className={styles.bezel}>
                <div className={styles.screen}>
                  <div className={styles.desk}>
                    <HeroAsset />
                  </div>
                </div>
              </div>
              <div aria-hidden className={styles.stand} />
            </div>
          </div>
        </figure>
      </Wrap>
    </section>
  );
}
