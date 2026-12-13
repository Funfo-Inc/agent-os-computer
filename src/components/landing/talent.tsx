"use client";

import { useRef, useState } from "react";
import { ArrowUpRight } from "lucide-react";

import { SpecialistAvatar } from "@/components/agent-art/agent-avatar";
import { TalentAgentAvatar } from "./talent-avatar";
import { TalentDialog } from "./talent-dialog";
import { TalentLineup } from "./talent-lineup";
import type { LandingSpecialist } from "./talent-catalog";
import { useLandingLocale } from "./locale";
import styles from "./assets/sharing-talent.module.css";

const cx = (...names: string[]) => names.map((name) => styles[name]).join(" ");

/** The pool is represented by the same pinned marks its agents wear. */
export function TalentAvatarStack() {
  return <span className={cx("agent-stack")} aria-hidden="true">{["office", "gws", "codex"].map((slug) => <span className={cx("stack-avatar")} key={slug}><SpecialistAvatar slug={slug} px={32} tight /></span>)}</span>;
}

/** Six examples introduce the work; the full catalog greets visitors below. */
export function TalentAsset({ specialists }: { specialists: LandingSpecialist[] }) {
  const { t, tx, locale } = useLandingLocale();
  const [selected, setSelected] = useState<LandingSpecialist | null>(null);
  const returnFocus = useRef<HTMLButtonElement | null>(null);
  const openSpecialist = (specialist: LandingSpecialist, trigger: HTMLButtonElement) => {
    returnFocus.current = trigger;
    setSelected(specialist);
  };
  const hires = [
    { slug: "office", name: t("Office Nina"), category: t("Productivity"), line: t("Builds spreadsheets, documents and slides, and reads PDFs.") },
    { slug: "gws", name: t("Google Workspace Sam"), category: t("Productivity"), line: t("Works across Gmail, Calendar, Drive and Docs.") },
    { slug: "lark", name: t("Lark Leo"), category: t("Communication"), line: t("Handles Lark / Feishu messages, Docs, Base and Calendar.") },
    { slug: "codex", name: t("Codex Ada"), category: t("Coding"), line: t("Writes code, fixes bugs and prepares GitHub pull requests.") },
    { slug: "browser", name: t("Browser Ben"), category: t("Productivity"), line: t("Browses websites, fills forms and downloads files.") },
    { slug: "freee", name: t("freee ふみ"), category: t("Back office"), line: t("Files receipts and helps with attendance and expenses.") },
  ];

  return (
    <div className={cx("container")}>
      <section className={cx("demo", "talent")} aria-label={t("Talent pool preview")}>
        <p className={cx("eyebrow")}>{t("Talent pool")}</p>
        <h3>{t("Add an agent that already knows the job")}</h3>
        <p className={cx("intro")}>{t("Choose a specialist with tools and skills for its role. Add it to your team, then connect any accounts it needs.")}</p>
        <div className={cx("window")}>
          <header className={cx("window-header")}><TalentAvatarStack /><div className={cx("identity")}><strong>{t("Find your next teammate")}</strong><small>{t("Built for the work you do")}</small></div><span className={cx("status")}>{tx("{count} specialists", { count: new Intl.NumberFormat(locale).format(specialists.length) })}</span></header>
          <div className={cx("talent-grid")}>
            {hires.map((hire) => (
              <button type="button" className={cx("talent-card")} key={hire.slug} onClick={(event) => {
                const specialist = specialists.find(({ slug }) => slug === hire.slug);
                if (specialist) openSpecialist(specialist, event.currentTarget);
              }} aria-haspopup="dialog">
                <div className={cx("talent-identity")}>
                  <span className={cx("specialist-mark")}>
                    <TalentAgentAvatar slug={hire.slug} logo={specialists.find(({ slug }) => slug === hire.slug)?.logo} px={40} idPrefix="landing-example" />
                  </span>
                  <div><h4>{hire.name}</h4><div className={cx("category")}>{hire.category}</div></div>
                </div>
                <p>{hire.line}</p>
                <span className={cx("view-details")}>{t("View agent details")}<ArrowUpRight size={13} aria-hidden="true" /></span>
              </button>
            ))}
          </div>
          <TalentLineup specialists={specialists} onSelect={openSpecialist} dialogOpen={Boolean(selected)} />
        </div>
        <p className={cx("catalog-note")}>{t("A selection from the Talent pool. Your Agent Manager can find the right specialist or help build what’s missing.")}</p>
      </section>
      <TalentDialog specialist={selected} onClose={() => setSelected(null)} returnFocus={returnFocus} />
    </div>
  );
}
