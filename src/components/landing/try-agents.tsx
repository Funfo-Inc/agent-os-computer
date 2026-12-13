"use client";

import { ArrowUpRight, Clock3 } from "lucide-react";

import { AgentAvatar, SpecialistAvatar } from "@/components/agent-art/agent-avatar";

import { Eyebrow, Wrap, toneStyle } from "./bits";
import { LandingChannelLogo } from "./channel-logos";
import { useLandingLocale } from "./locale";
import styles from "./try-agents.module.css";

/** Which contact actions are live — mirrored from src/lib/landing/contact-channels.ts (server-only). */
export type LandingContactChannels = {
  lineUrl: string | null;
  email: string | null;
};

type Platform = "voice" | "line" | "email";

/** Invitation requests through our team. Each action opens once its channel is configured. */
export function LandingTryAgents({ contact }: { contact?: LandingContactChannels }) {
  const { t } = useLandingLocale();
  const lineUrl = contact?.lineUrl ?? null;
  const email = contact?.email ?? null;
  const anyOpen = Boolean(lineUrl) || Boolean(email);

  // Opens the visitor's mail app with the use case question already asked.
  const emailHref = (address: string) => {
    const subject = t("Using Agent OS for my team");
    const body = `${t("Hi Sana,")}\r\n\r\n${t("Here’s what I’d like agents to do for my team:")}\r\n\r\n`;
    return `mailto:${address}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  };

  const teammates = [
    {
      id: "rosa",
      description: t("Call Rosa to discuss your team’s needs and request an invitation to Agent OS."),
      name: "Rosa",
      role: t("Reception agent"),
      channels: [{ platform: "voice" as Platform, action: t("Call Rosa") }],
      // Her phone line opens once Twilio approves the number.
      soon: true,
    },
    {
      id: "sana",
      description: t("Tell Sana what you’d like agents to do for your team. Sana will explain how it could work and, with your permission, pass your request to our team."),
      name: "Sana",
      role: t("Customer support"),
      channels: [{ platform: "email" as Platform, action: t("Email Sana") }],
    },
    // Lin runs our LINE Official Account, so the card appears once its add-friend
    // link is set: until then the section looks the way it did with two.
    ...(lineUrl
      ? [
          {
            id: "lin",
            description: t("Add Lin on LINE and say what you’d like agents to do for your team. Lin will explain how it could work and, with your permission, pass your request to our team."),
            name: "Lin",
            role: t("LINE agent"),
            channels: [{ platform: "line" as Platform, action: t("Chat on LINE") }],
          },
        ]
      : []),
  ];

  return (
    <section id="try-agents" className={styles.section} style={toneStyle("azure")} aria-labelledby="try-agents-heading">
      <Wrap>
        <div className={styles.intro}>
          <Eyebrow>{t("Your invitation to Agent OS")}</Eyebrow>
          <h2 id="try-agents-heading">
            <span>{t("Talk to our team.")}</span>
            <span>{t("Request your invitation.")}</span>
          </h2>
          <p>
            {lineUrl
              ? t("Tell Rosa, Sana or Lin about your team and the work you’d like agents to help with. They’ll guide you through requesting an invitation to Agent OS.")
              : t("Tell Rosa or Sana about your team and the work you’d like agents to help with. They’ll guide you through requesting an invitation to Agent OS.")}
          </p>
          {anyOpen ? null : (
            <span className={styles.availability}><Clock3 size={13} aria-hidden="true" />{t("Requests opening soon")}</span>
          )}
        </div>

        <div className={teammates.length > 2 ? `${styles.cards} ${styles.cardsThree}` : styles.cards}>
          {teammates.map((teammate) => (
            <article key={teammate.id} className={styles.card} aria-labelledby={`try-${teammate.id}-heading`}>
              <div className={styles.agent}>
                <span className={styles.agentMark} aria-hidden="true">
                  {teammate.id === "rosa"
                    ? <SpecialistAvatar slug="receptionist" px={56} tight />
                    : teammate.id === "lin"
                      ? <SpecialistAvatar slug="line" px={56} tight />
                      : <AgentAvatar slug="sana" name="Sana" px={56} />}
                </span>
                <div>
                  <h3 id={`try-${teammate.id}-heading`}>{teammate.name}</h3>
                  <span>{teammate.role}</span>
                </div>
                {"soon" in teammate && teammate.soon ? (
                  <span id={`try-${teammate.id}-soon`} className={styles.soon}>
                    <Clock3 size={12} aria-hidden="true" />{t("Coming soon")}
                  </span>
                ) : null}
              </div>
              <p className={styles.description}>{teammate.description}</p>

              <div className={styles.actions}>
                {teammate.channels.map((channel) => {
                  const logo = (
                    <LandingChannelLogo
                      platform={channel.platform}
                      className={channel.platform === "line" ? `${styles.channelLogo} ${styles.lineLogo}` : styles.channelLogo}
                    />
                  );
                  if (channel.platform === "line" && lineUrl) {
                    return (
                      <a key={channel.platform} href={lineUrl} target="_blank" rel="noopener noreferrer" className={styles.actionLive}>
                        {logo}<span>{channel.action}</span><ArrowUpRight size={15} aria-hidden="true" />
                      </a>
                    );
                  }
                  if (channel.platform === "email" && email) {
                    return (
                      <a key={channel.platform} href={emailHref(email)} className={styles.actionLive}>
                        {logo}<span>{channel.action}</span><ArrowUpRight size={15} aria-hidden="true" />
                      </a>
                    );
                  }
                  return (
                    <button
                      key={channel.platform}
                      type="button"
                      className={styles.action}
                      disabled
                      aria-describedby={"soon" in teammate && teammate.soon ? `try-${teammate.id}-soon` : "try-agents-availability"}
                    >
                      {logo}<span>{channel.action}</span><ArrowUpRight size={15} aria-hidden="true" />
                    </button>
                  );
                })}
              </div>
            </article>
          ))}
        </div>
        {anyOpen ? null : (
          <p id="try-agents-availability" className={styles.note}>
            {t("We’re preparing invitation requests by phone and messaging. These contact options will open here soon.")}
          </p>
        )}
      </Wrap>
    </section>
  );
}
