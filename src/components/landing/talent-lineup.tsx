"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Pause, Play } from "lucide-react";

import { TalentAgentAvatar } from "./talent-avatar";
import type { LandingSpecialist } from "./talent-catalog";
import { useLandingLocale } from "./locale";
import styles from "./talent-lineup.module.css";

/** Every specialist greets visitors; selecting one explains its capabilities. */
export function TalentLineup({ specialists, onSelect, dialogOpen }: {
  specialists: LandingSpecialist[];
  onSelect: (specialist: LandingSpecialist, trigger: HTMLButtonElement) => void;
  dialogOpen: boolean;
}) {
  const { t, locale } = useLandingLocale();
  const stageRef = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState(false);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const observer = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting), { threshold: 0.15 });
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={stageRef} className={styles.stage} data-moving={inView && !paused && !dialogOpen}>
      <div className={styles.heading}>
        <div><p>{t("We’re ready to work with you.")}</p><span className={styles.hint}>{t("Choose an agent to see what they can do.")}</span></div>
        <button
          type="button"
          className={styles.motionControl}
          onClick={() => setPaused((value) => !value)}
          aria-label={paused ? t("Play animation") : t("Pause animation")}
          title={paused ? t("Play animation") : t("Pause animation")}
        >
          {paused ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}
        </button>
      </div>
      <ul className={styles.lineup} aria-label={t("Meet every specialist")}>
        {specialists.map((specialist, index) => {
          const name = specialist.names[locale];
          const firstName = name.split(/\s+/).at(-1) ?? name;
          return (
            <li
              key={specialist.slug}
              className={styles.member}
              style={{ "--greeting-delay": `${index * 0.13}s`, "--greeting-tilt": `${index % 2 ? -7 : 7}deg` } as CSSProperties}
            >
              <button type="button" className={styles.agentButton} title={name}
                aria-label={`${name}: ${t("View agent details")}`} aria-haspopup="dialog"
                onClick={(event) => onSelect(specialist, event.currentTarget)}>
              <span className={styles.avatar} aria-hidden="true">
                <TalentAgentAvatar slug={specialist.slug} logo={specialist.logo} px={40} idPrefix="landing-lineup" />
              </span>
              <span className={styles.shadow} aria-hidden="true" />
              <span className={styles.name} aria-hidden="true">{firstName}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
