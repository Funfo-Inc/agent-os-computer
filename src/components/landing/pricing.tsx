"use client";

import { ArrowUpRight, Check, ChevronDown, Users } from "lucide-react";

import { AgentComputerIcon } from "@/components/icons/agent-computer";
import { KeychainIcon, ModelIcon } from "@/components/icons/emblems";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  ADD_ONS, BILLING_COMPUTERS, BILLING_PLAN_IDS, BILLING_PLANS,
  alwaysOnMonthlyUsd, computeUpgradeMonthlyUsd, type BillingPlan,
} from "@/lib/billing/catalog";

import { Eyebrow, INVITE_HREF, Wrap, toneStyle, type Tone } from "./bits";
import { useLandingLocale } from "./locale";
import styles from "./pricing.module.css";

type Plan = BillingPlan & {
  tone: Tone;
  featured?: boolean;
  name: string;
  audience: string;
};

const usd = (amount: number) => `$${amount}`;

export function LandingPricing() {
  const { t, tx } = useLandingLocale();
  // Proposed prices from PR #1079. Invitations remain the entry point until billing ships.
  const plans: Plan[] = [
    {
      ...BILLING_PLANS.starter,
      tone: "orange",
      name: t("Starter"),
      audience: t("For a small team putting its first agents to work."),
    },
    {
      ...BILLING_PLANS.team,
      tone: "emerald",
      featured: true,
      name: t("Team"),
      audience: t("For putting agents in the channels your team already lives in."),
    },
    {
      ...BILLING_PLANS.scale,
      tone: "azure",
      name: t("Scale"),
      audience: t("For a team whose agents run throughout the day."),
    },
  ];
  const addOns = [
    { name: t("Extra person"), price: ADD_ONS.seat.monthlyUsd, unit: t("per person / month") },
    { name: t("Agent computer disk"), price: ADD_ONS.localBlock.monthlyUsd, unit: tx("per {gb} GB / month", { gb: ADD_ONS.localBlock.gb }) },
    { name: t("Cloud storage"), price: ADD_ONS.cloudBlock.monthlyUsd, unit: tx("per {gb} GB / month", { gb: ADD_ONS.cloudBlock.gb }) },
    { name: t("Always on"), price: ADD_ONS.alwaysOn.monthlyUsd, unit: t("per month · Starter / Team") },
  ];
  return (
    <section id="pricing" className="border-y border-border bg-muted/50 py-[clamp(52px,7vw,96px)]" style={toneStyle("azure")}>
      <Wrap>
        <div className="mx-auto flex max-w-3xl flex-col items-center text-center">
          <Eyebrow>{t("Hosted plans · Proposed pricing")}</Eyebrow>
          <h2 className="mt-3.5 text-[clamp(25px,3vw,36px)] leading-[1.2] font-bold tracking-[-0.03em] text-balance [word-break:auto-phrase]">
            <span className="block">{t("A computer for your team.")}</span>
            <span className="block">{t("Choose how you pay for AI.")}</span>
          </h2>
          <p className="mt-4 max-w-[58ch] text-[clamp(14.5px,1.15vw,16.5px)] leading-[1.68] text-foreground/70 text-pretty [word-break:auto-phrase]">
            {t(
              "These plans are for Agent OS Cloud, our managed hosting service. Each includes one dedicated agent computer and Agent OS. AI model usage is billed separately.",
            )}
          </p>
        </div>

        <div className={styles.currency}>{t("All prices in USD")}</div>
        <div className={styles.plans}>
          {plans.map((plan) => {
            const computer = BILLING_COMPUTERS.find((item) => item.id === plan.includedComputePlanId)!;
            const features = [
              tx("{vcpu} vCPU · {memory} GB memory", { vcpu: computer.vcpu, memory: computer.memoryGb }),
              tx("{gb} GB agent computer disk", { gb: plan.includedLocalGb }),
              tx("{gb} GB cloud storage", { gb: plan.includedCloudGb }),
              plan.alwaysOnIncluded
                ? t("Always-on agent computer")
                : tx("Working-hours window: up to {hours} h/day", { hours: plan.maxAwakeHoursPerDay }),
              t("Every channel, including phone calls"),
              t("Scheduled tasks can run at any hour"),
            ];
            return (
              <div
                key={plan.id}
                style={toneStyle(plan.tone)}
                className={cn(
                  styles.plan,
                  plan.featured && styles.featured,
                )}
              >
                {plan.featured ? (
                  <span className="absolute -top-2.5 left-6 rounded-full bg-[var(--emerald)] px-2.5 py-0.5 text-[11px] font-semibold tracking-wide text-white">
                    {t("Most teams")}
                  </span>
                ) : null}
                <div className={styles.planHeader}>
                  <h3>{plan.name}</h3>
                  <p>{plan.audience}</p>
                </div>
                <div className={styles.planPrice}>
                  <div className="flex flex-wrap items-baseline gap-1.5">
                    <b className="text-[40px] leading-none font-bold tracking-[-0.035em]">{usd(plan.monthlyUsd)}</b>
                    <span className="text-[13.5px] text-muted-foreground">{t("/computer/month")}</span>
                  </div>
                  <p className="mt-2 text-[13px] text-muted-foreground">
                    {tx("{seats} people included · {price} per extra person", { seats: plan.includedSeats, price: usd(ADD_ONS.seat.monthlyUsd) })}
                  </p>
                  <p className={styles.alwaysOnPrice}>
                    {plan.alwaysOnIncluded
                      ? t("Always on, included in your plan")
                      : tx("Always on: {price} / computer / month", { price: <strong>{usd(alwaysOnMonthlyUsd(plan.id))}</strong> })}
                  </p>
                </div>
                <a
                  href={INVITE_HREF}
                  className={cn(
                    buttonVariants({ variant: plan.featured ? "default" : "outline", size: "lg" }),
                    "h-11 w-full font-semibold",
                  )}
                >
                  {t("Request an invite")}
                </a>
                <ul className={styles.planFeatures}>
                  {features.map((feature, index) => (
                    <li key={index} className="flex gap-2.5 text-[13.5px] leading-normal text-foreground/80">
                      <Check className="mt-0.5 size-4 shrink-0 text-[var(--tone)]" strokeWidth={2.5} aria-hidden />
                      <span>{feature}</span>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>

        <div className={styles.planNotes}>
          <div>
            <Users aria-hidden className="size-4 shrink-0" />
            <p>{t("Included people are your team members; agents don’t count toward this number. A larger computer lets more agents work at the same time.")}</p>
          </div>
        </div>

        <div className={styles.availability}>
          <div className={styles.availabilityHeader}>
            <h3>{t("Every channel. Every plan.")}</h3>
            <p>{t("Browser integration is included on every plan, too.")}</p>
          </div>
          <ul className={styles.channelNames}>
            {["Slack", "Lark / Feishu", "Microsoft Teams", "LINE", "Discord", "iMessage", "WeChat", "Agent OS", t("Phone calls")].map((channel) => (
              <li key={channel}>{channel}</li>
            ))}
          </ul>
          <div className={styles.availabilityColumns}>
            <div>
              <h4>{t("Choose when your computer stays awake")}</h4>
              <p>{t("On Starter and Team, choose a daily working-hours window in your computer’s time zone. It stays awake during that window and sleeps when idle outside it. This is not a daily usage cap.")}</p>
              <p>{t("The Agent OS web app, LINE, Slack, Teams and scheduled tasks can wake it at any hour.")}</p>
            </div>
            <div>
              <h4>{t("Need replies around the clock?")}</h4>
              <p>{t("Lark, Discord, WeChat and phone calls only respond while the computer is awake. Choose always-on for round-the-clock availability on these channels.")}</p>
              <p>{t("Phone calls use your own Twilio account. Twilio usage is billed separately.")}</p>
            </div>
          </div>
        </div>

        <div className={styles.addOns}>
          <div className={styles.availabilityHeader}>
            <h3>{t("More room as your team grows")}</h3>
            <p>{t("Optional additions to your monthly plan")}</p>
          </div>
          <dl className={styles.addOnGrid}>
            {addOns.map((item) => (
              <div key={item.name}>
                <dt>{item.name}</dt>
                <dd><strong>+{usd(item.price)}</strong><span>{item.unit}</span></dd>
              </div>
            ))}
          </dl>
          <p className={styles.storageNote}>{t("The agent computer’s disk capacity can be increased, but cannot be reduced later.")}</p>
          <details className={styles.upgrades}>
            <summary>{t("Computer upgrades")}<ChevronDown aria-hidden className="size-4" /></summary>
            <p>{t("Keep your plan and upgrade its computer. The amounts below are added to your monthly plan price; working hours stay the same.")}</p>
            <div className={styles.upgradeTable}>
              <table>
                <caption className="sr-only">{t("Monthly computer upgrade prices in USD")}</caption>
                <thead><tr><th scope="col">{t("Configuration")}</th>{plans.map((plan) => <th key={plan.id} scope="col">{plan.name}</th>)}</tr></thead>
                <tbody>{BILLING_COMPUTERS.map((computer) => (
                  <tr key={computer.id}>
                    <th scope="row">{computer.vcpu} vCPU<span>{computer.memoryGb} GB</span></th>
                    {BILLING_PLAN_IDS.map((id) => {
                      const price = computeUpgradeMonthlyUsd(id, computer.id);
                      return <td key={id}>{price === null ? <span aria-label={t("Below included size")}>—</span> : price === 0 ? t("Included") : `+${usd(price)}`}</td>;
                    })}
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </details>
        </div>

        <div className="mx-auto mt-6 grid max-w-[460px] gap-6 rounded-2xl border border-border bg-background p-6 lg:max-w-none lg:grid-cols-[1fr_auto] lg:items-center lg:gap-10 lg:p-8">
          <div>
            <h3 className="text-lg font-semibold">{t("Enterprise")}</h3>
            <p className="mt-4 max-w-[68ch] text-[14px] leading-relaxed text-muted-foreground [word-break:auto-phrase]">
              {t("For larger teams or specific deployment needs. Talk with us about computer capacity, storage, onboarding and support.")}
            </p>
          </div>
          <div className="flex flex-col items-start gap-3 lg:min-w-48">
            <p className="text-2xl font-semibold tracking-tight">{t("Custom pricing")}</p>
            <a href={INVITE_HREF} className={cn(buttonVariants({ variant: "outline", size: "lg" }), "h-11 w-full gap-2 font-semibold")}>
              {t("Contact us")}
              <ArrowUpRight aria-hidden className="size-4" />
            </a>
          </div>
        </div>

        <div className={styles.details}>
          <div className={styles.modelBilling}>
            <h3>{t("AI model usage, billed separately")}</h3>
            <div className={styles.modelOptions}>
              <div className={styles.modelOption}>
                <span className={styles.detailIcon}><KeychainIcon /></span>
                <h4>{t("Use your own API keys")}</h4>
                <p>
                  {t("Connect an API key from a supported provider. Your provider bills you directly for model usage.")}
                </p>
              </div>
              <div className={styles.modelOption}>
                <div className={styles.optionStatus}>
                  <span className={styles.detailIcon}><ModelIcon /></span>
                  <span className={styles.status}>{t("Planned option")}</span>
                </div>
                <h4>{t("Agent OS model credits")}</h4>
                <p>
                  {t("We plan to offer prepaid model usage through Agent OS, without your own API key. Supported models and rates will be confirmed before purchase.")}
                </p>
              </div>
            </div>
          </div>
          <aside className={styles.openSource}>
            <h3>{t("Open source & self-hosting")}</h3>
            <div className={styles.sourceBody}>
              <div className={styles.optionStatus}>
                <span className={styles.detailIcon}><AgentComputerIcon /></span>
                <span className={styles.status}>{t("Release in preparation")}</span>
              </div>
              <p>
                {t("Agent OS is going open source soon. Once released, you’ll be able to run it in your own cloud environment.")}
              </p>
            </div>
          </aside>
        </div>
      </Wrap>
    </section>
  );
}
