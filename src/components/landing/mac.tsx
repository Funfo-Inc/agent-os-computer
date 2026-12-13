"use client";

import Image from "next/image";
import { Download } from "lucide-react";

import { buttonVariants } from "@/components/ui/button";
import { PRODUCT_NAME } from "@/lib/branding";
import { cn } from "@/lib/utils";

import { Eyebrow, Feats, Wrap, toneStyle } from "./bits";
import { useLandingLocale } from "./locale";

/**
 * The free Mac app: the one place on the page that says what it is, what it
 * needs and what it leaves to Agent OS Cloud. On the page only while the
 * download is switched on (src/lib/landing/mac-download.ts); `href` is the
 * installer's address.
 *
 * Every line here is a fact of the local edition (local/README.md): one
 * person's own computer, a model the person brings, agents that work while
 * the app runs, and the chat apps that need no public address. Nothing says
 * "always on".
 */
export function LandingMac({ href }: { href: string }) {
  const { t } = useLandingLocale();
  return (
    <section id="mac" aria-labelledby="mac-title" className="py-[clamp(52px,7vw,96px)]" style={toneStyle("violet")}>
      <Wrap>
        <div className="grid items-center gap-10 md:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] md:gap-14">
          <div>
            <Eyebrow>{t("Agent OS for Mac · Free")}</Eyebrow>
            <h2
              id="mac-title"
              className="mt-3.5 text-[clamp(25px,3vw,36px)] leading-[1.2] font-bold tracking-[-0.03em] text-balance [word-break:auto-phrase]"
            >
              <span className="block">{t("Turn your Mac")}</span>
              <span className="block">{t("into an agent computer.")}</span>
            </h2>
            <p className="mt-4 max-w-[54ch] text-[clamp(14.5px,1.15vw,16.5px)] leading-[1.68] text-foreground/70 text-pretty [word-break:auto-phrase]">
              {t("The Mac app is all of Agent OS in one download. Your agents, chats and files are kept on your Mac.")}
            </p>
            <Feats
              className="mt-6 max-w-[58ch]"
              items={[
                t("Free to use. You bring the AI model, with your own API key."),
                t("Your agents work while the app is running on your Mac."),
                t("Talk to your agents from Slack, Lark, Discord and WeChat."),
                t("Agent OS Cloud is for teams: one agent computer everyone signs in to, with LINE, email and phone as well."),
              ]}
            />
            <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-3">
              <a
                href={href}
                className={cn(buttonVariants({ size: "lg" }), "h-12 gap-2.5 rounded-full px-6 text-[15px] font-semibold shadow-sm")}
              >
                <Download aria-hidden className="size-4" />
                {t("Download for Mac")}
              </a>
              <p className="max-w-[34ch] text-xs leading-relaxed text-muted-foreground">
                {t("Apple silicon · macOS 26 or later · The first start downloads about 2 GB")}
              </p>
            </div>
          </div>

          {/* The app as it sits on a Mac: the mark on its white plate, with its name under it. */}
          <div
            aria-hidden
            className="lp-wash lp-wash-soft relative flex min-h-[260px] flex-col items-center justify-center gap-4 overflow-hidden rounded-3xl border border-border bg-muted/40 px-6 py-12 md:min-h-[340px]"
          >
            <div className="relative z-1 flex size-[132px] items-center justify-center rounded-[30px] border border-black/5 bg-white shadow-[0_18px_40px_-18px_rgb(0_0_0/0.35),0_2px_6px_rgb(0_0_0/0.06)]">
              <Image src="/images/agent-os-mark.svg" alt="" width={104} height={104} />
            </div>
            <span className="relative z-1 text-[15px] font-semibold tracking-[-0.01em] text-foreground/85">{PRODUCT_NAME}</span>
          </div>
        </div>
      </Wrap>
    </section>
  );
}
