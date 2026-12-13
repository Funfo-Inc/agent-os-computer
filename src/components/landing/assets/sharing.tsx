"use client";

import { ArrowDown, BookOpen, Check, FileText, GitFork, KeyRound, Users } from "lucide-react";
import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import { useLandingLocale } from "../locale";
import styles from "./sharing.module.css";

/** Three illustrations: access to one agent, a reusable skill, and a new agent. */
export function SharingAsset() {
  const { t } = useLandingLocale();

  return (
    <div className={styles.container}>
      <section className={styles.demo} aria-label={t("Agent and skill sharing example")}>
        <p className={styles.eyebrow}>{t("Shared agents & skills")}</p>
        <h3>{t("Share agents. Reuse your team’s know-how.")}</h3>
        <p className={styles.intro}>{t("Work with the same agent, reuse a proven skill, or remix an agent for a new role.")}</p>
        <div className={styles.cards}>
          <article className={styles.card} data-kind="agent">
            <header className={styles.heading}>
              <p className={styles.category}><Users aria-hidden="true" />{t("Agent sharing")}</p>
              <h4>{t("One agent. Your whole team.")}</h4>
              <p>{t("Give people access to your agent, with permission to chat or edit.")}</p>
            </header>
            <div className={styles.visual}>
              <div className={styles.agentIdentity}>
                <AgentAvatar slug="mori" name="Mori" px={44} className={styles.avatar} idPrefix="sharing-people" />
                <div><strong>Mori</strong><span>{t("Vendor research")}</span></div>
              </div>
              <div className={styles.accessHeading}>
                <span>{t("People and permissions")}</span>
                <span className={styles.badge}>{t("Selected people")}</span>
              </div>
              <ul className={styles.people}>
                <li><span className={styles.person} data-person="wei" aria-hidden="true">W</span><strong>Wei</strong><span>{t("Owner")}</span></li>
                <li><span className={styles.person} data-person="ken" aria-hidden="true">K</span><strong>ken</strong><span className={styles.permission}>{t("Can chat")}</span></li>
                <li><span className={styles.person} data-person="hana" aria-hidden="true">H</span><strong>Hana</strong><span className={styles.permission}>{t("Can edit")}</span></li>
              </ul>
            </div>
            <footer className={styles.note}>
              <Users aria-hidden="true" /><p>{t("Share with selected people or everyone in your agent computer.")}</p>
            </footer>
          </article>

          <article className={styles.card} data-kind="skill">
            <header className={styles.heading}>
              <p className={styles.category}><BookOpen aria-hidden="true" />{t("Skill sharing")}</p>
              <h4>{t("One skill. Many agents.")}</h4>
              <p>{t("Turn your team’s know-how into instructions multiple agents can use.")}</p>
            </header>
            <div className={styles.visual}>
              <div className={styles.skillDoc}>
                <div className={styles.fileHeader}><FileText aria-hidden="true" /><span>SKILL.md</span><span className={styles.version}>v3</span></div>
                <div className={styles.skillBody}>
                  <strong>{t("Vendor comparison")}</strong>
                  <ul>{[t("Compare costs"), t("Check renewal terms"), t("Recommend next steps")].map((step) => <li key={step}><Check aria-hidden="true" />{step}</li>)}</ul>
                </div>
              </div>
              <div className={styles.skillConnections} aria-hidden="true"><span /><span /><span /></div>
              <ul className={styles.agents} aria-label={t("Agents using this skill")}>
                {["Mori", "Anzu", "Nori"].map((name) => <li key={name}><AgentAvatar slug={name.toLowerCase()} name={name} px={44} className={styles.avatar} idPrefix={`sharing-skill-${name}`} /><strong>{name}</strong></li>)}
              </ul>
            </div>
            <footer className={styles.note}>
              <BookOpen aria-hidden="true" /><p>{t("Update the shared skill once. Every agent using it gets the improved instructions.")}</p>
            </footer>
          </article>

          <article className={styles.card} data-kind="remix">
            <header className={styles.heading}>
              <p className={styles.category}><GitFork aria-hidden="true" />{t("Remix")}</p>
              <h4>{t("A proven agent. A new role.")}</h4>
              <p>{t("Start from an existing agent and make a separate agent for your work.")}</p>
            </header>
            <div className={styles.visual}>
              <div className={styles.sourceAgent}>
                <AgentAvatar slug="mori" name="Mori" px={44} className={styles.avatar} idPrefix="sharing-original" />
                <div><strong>Mori</strong><span>{t("Original agent")}</span></div>
              </div>
              <div className={styles.remixArrow}><ArrowDown aria-hidden="true" /><span>{t("Instructions, tools & skills")}</span></div>
              <div className={styles.newAgent}>
                <span className={styles.newLabel}><GitFork aria-hidden="true" />{t("New agent")}</span>
                <div className={styles.agentIdentity}>
                  <AgentAvatar slug="mori" name="Mori" px={44} className={styles.avatar} idPrefix="sharing-remix" />
                  <div><strong>{t("ken’s Mori")}</strong><span>{t("Adapted for procurement")}</span></div>
                </div>
                <p className={styles.ownAccounts}><KeyRound aria-hidden="true" />{t("Connect your own accounts")}</p>
              </div>
              <p className={styles.originalNote}>{t("The original agent stays as it is.")}</p>
            </div>
            <footer className={styles.note}>
              <KeyRound aria-hidden="true" /><p>{t("Connected accounts and chat history aren’t copied to the new agent.")}</p>
            </footer>
          </article>
        </div>
        <p className={styles.remixPolicy}>{t("You can allow remix in sharing settings. Agents shared with everyone can always be remixed.")}</p>
      </section>
    </div>
  );
}
