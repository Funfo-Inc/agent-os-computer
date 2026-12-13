"use client";

import type { RefObject } from "react";
import { ArrowUpRight, X } from "lucide-react";

import { TalentAgentAvatar } from "./talent-avatar";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { INVITE_HREF } from "./bits";
import { useLandingLocale } from "./locale";
import type { LandingSpecialist } from "./talent-catalog";
import styles from "./talent-dialog.module.css";

export function TalentDialog({ specialist, onClose, returnFocus }: {
  specialist: LandingSpecialist | null;
  onClose: () => void;
  returnFocus: RefObject<HTMLButtonElement | null>;
}) {
  const { t, locale } = useLandingLocale();
  return (
    <Dialog open={Boolean(specialist)} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className={`lp ${styles.dialog}`} data-locale={locale} showCloseButton={false} finalFocus={returnFocus}>
        {specialist && <>
          <DialogClose className={styles.close} aria-label={t("Close")}><X size={18} aria-hidden="true" /></DialogClose>
          <div className={styles.identity}>
            <span className={styles.avatar} aria-hidden="true"><TalentAgentAvatar slug={specialist.slug} logo={specialist.logo} px={56} idPrefix="landing-detail" /></span>
            <div>
              <span className={styles.category}>{specialist.categories[locale]}</span>
              <DialogTitle className={styles.name}>{specialist.names[locale]}</DialogTitle>
            </div>
          </div>
          <div className={styles.body}>
            <h3>{t("What this agent can do")}</h3>
            <DialogDescription className={styles.description}>{specialist.descriptions[locale]}</DialogDescription>
            {specialist.areas[locale].length > 0 && <ul className={styles.areas} aria-label={t("Areas of expertise")}>
              {specialist.areas[locale].map((area) => <li key={area}>{area}</li>)}
            </ul>}
            <div className={styles.setup}>
              <h3>{t("Make this agent part of your team")}</h3>
              <p>{t("Add it from the Talent pool, then connect the accounts and model access it needs. Your Agent Manager can help with setup.")}</p>
            </div>
          </div>
          <div className={styles.footer}>
            <a href={INVITE_HREF} onClick={onClose}>{t("Request an invite")}<ArrowUpRight size={16} aria-hidden="true" /></a>
          </div>
        </>}
      </DialogContent>
    </Dialog>
  );
}
