"use client";

import { UserRound } from "lucide-react";

import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import { hashSeed, roughRectEdgePath, roughRectPath } from "@/components/agents/canvas/sketch";
import { useLandingT } from "@/components/landing/locale";
import desktop from "./hero.module.css";
import styles from "./hero-team-scene.module.css";

// The real org chart's card and connector primitives, on an illustrative canvas.
// No live roster, presence polling, or saved layout is needed on the landing page.
const MEMBER = { x: 4, y: 0, w: 172, h: 58 };
const AGENT = { x: 12, y: 108, w: 156, h: 58 };

export function TeamScene() {
  const t = useLandingT();
  const members = [
    { person: t("Yui"), initial: "Y", agent: "Anzu", slug: "anzu" },
    { person: t("You"), initial: null, agent: "Mori", slug: "mori" },
    { person: t("Ken"), initial: "K", agent: "Nori", slug: "nori" },
  ];

  return (
    <div className={`${desktop.window} ${styles.team}`} data-team-demo>
      <div className={styles.heading}>
        <strong>{t("Your team")}</strong>
        <span><i />{t("3 members signed in")}</span>
      </div>
      <div className={styles.chart}>
        {members.map(({ person, initial, agent, slug }) => (
          <div key={slug} className={styles.lane}>
            <svg className={styles.connection} viewBox="0 0 180 166" preserveAspectRatio="none">
              <path d={roughRectEdgePath(MEMBER, AGENT, hashSeed(`edge:hero-${slug}`), 1)} vectorEffect="non-scaling-stroke" />
            </svg>
            <div className={styles.person}>
              <span className={styles.avatar} title={t("Signed in")}>{initial ?? <UserRound />}<i className={styles.presence} /></span>
              <div className={styles.identity}><strong>{person}</strong><span>{t("1 agent")}</span></div>
            </div>
            <div className={styles.agent} style={{ rotate: `${((hashSeed(`tilt:agent:${slug}`) % 1000) / 1000 - 0.5) * 1.4}deg` }}>
              <svg className={styles.agentOutline} viewBox="0 0 156 58" preserveAspectRatio="none">
                <rect x="2" y="2" width="152" height="54" />
                <path d={roughRectPath(AGENT.w, AGENT.h, hashSeed(`rect:agent:${slug}`))} vectorEffect="non-scaling-stroke" />
              </svg>
              <span className={styles.agentAvatar} title={t("Working")}>
                <AgentAvatar slug={slug} name={agent} px={32} idPrefix={`hero-team-${slug}`} />
                <i className={`${styles.presence} ${styles.busy}`} />
              </span>
              <div className={styles.identity}><strong>{agent}</strong><span className={styles.handle}>@{slug}</span></div>
            </div>
          </div>
        ))}
      </div>
      <div className={styles.activity}>
        <i />
        <span>{t("3 agents working")}</span>
        <span className={styles.workingAvatars}>
          {members.map(({ agent, slug }) => <AgentAvatar key={slug} slug={slug} name={agent} px={18} idPrefix={`hero-working-${slug}`} />)}
        </span>
      </div>
    </div>
  );
}
