"use client";

import Image from "next/image";
import { ArrowUpRight, Download } from "lucide-react";

import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { INVITE_HREF, Wrap, toneStyle } from "./bits";
import { useLandingLocale } from "./locale";
import styles from "./cta.module.css";

/**
 * The roster is the seeded one (src/lib/mastra/default-agents.ts and
 * src/lib/specialists/seed-agents.ts): the agent computer admin (管理者 /
 * `administrator`, "Admin Agent" on English surfaces only) plus a private
 * Project Manager, Agent Manager and Browser Ben per member. The marks are the
 * real generated ones — the same silhouettes those agents wear in the app.
 */
export function LandingCta({ macDownload }: { macDownload?: string | null }) {
  const { t } = useLandingLocale();
  const agents = [
    {
      slug: "project-manager",
      name: t("Project Manager"),
      scope: t("Your personal agent"),
      description: t("Edits Pages, manages Tables and creates Dashboards to move your projects forward."),
    },
    {
      slug: "agent-manager",
      name: t("Agent Manager"),
      scope: t("Your personal agent"),
      description: t("Creates new agents, evaluates and improves existing ones, and configures their tools and skills for the job."),
    },
    {
      slug: "browser",
      name: t("Browser Ben"),
      scope: t("Your personal agent"),
      description: t("Browses websites, fills forms and downloads files."),
    },
    {
      slug: "administrator",
      name: t("Admin Agent"),
      scope: t("For your agent computer"),
      description: t("Helps check agent activity, storage and your computer’s operation."),
    },
  ];
  return (
    <section id="start" aria-labelledby="start-title" className="py-[clamp(52px,7vw,96px)]" style={toneStyle("emerald")}>
      <Wrap>
        <div className="lp-wash lp-wash-soft relative overflow-hidden rounded-3xl border border-border bg-muted/40 px-6 py-12 text-center md:px-12 md:py-16">
          <div className="relative z-1 mx-auto flex max-w-[1040px] flex-col items-center">
            <h2 id="start-title" className="max-w-full text-[clamp(25px,3.4vw,40px)] leading-[1.3] font-bold tracking-[-0.03em] text-balance">
              <span className="block">{t("Start with four agents.")}</span>
              <span className="block">{t("Put them to work.")}</span>
            </h2>
            <p className="mt-4 max-w-[62ch] text-[clamp(14.5px,1.15vw,16.5px)] leading-[1.68] text-foreground/70 text-pretty">
              {t(
                "We’re welcoming a few teams at a time. Four built-in agents help you get started and keep work moving.",
              )}
            </p>
            <ul className={styles.roster}>
              {agents.map((agent) => (
                <li key={agent.slug} className={styles.agentCard}>
                  <div className={styles.avatar} aria-hidden="true">
                    {agent.slug === "administrator" ? (
                      // An external SVG keeps its mask/gradient IDs isolated from
                      // the same mark inside the hidden channel preview tab.
                      <Image src="/images/agent-os-mark.svg" alt="" width={44} height={44} className={styles.adminMark} />
                    ) : (
                      <AgentAvatar slug={agent.slug} name={agent.name} px={64} />
                    )}
                  </div>
                  <span className={styles.scope}>{agent.scope}</span>
                  <h3>{agent.name}</h3>
                  <p>{agent.description}</p>
                </li>
              ))}
            </ul>
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              <a
                href={INVITE_HREF}
                className={cn(buttonVariants({ size: "lg" }), "h-12 gap-2 px-6 text-[15px] font-semibold")}
              >
                {t("Request an invite")}
                <ArrowUpRight className="size-4" aria-hidden />
              </a>
              {macDownload ? (
                <a
                  href={macDownload}
                  className={cn(
                    buttonVariants({ variant: "outline", size: "lg" }),
                    "h-12 gap-2 bg-background/65 px-6 text-[15px] font-semibold",
                  )}
                >
                  <Download className="size-4 text-muted-foreground" aria-hidden />
                  {t("Download for Mac")}
                </a>
              ) : null}
            </div>
          </div>
        </div>
      </Wrap>
    </section>
  );
}
