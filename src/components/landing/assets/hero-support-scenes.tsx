"use client";

import { ArrowRight, Check, FileCode2, FileText, Globe2, KeyRound, Link2, LockKeyhole, Share2, Terminal, Users } from "lucide-react";
import { useLandingT } from "@/components/landing/locale";
import styles from "./hero.module.css";

export function KeychainScene() {
  const t = useLandingT();
  return (
    <div className={`${styles.window} ${styles.explainedWindow}`}>
      <p className={styles.sceneExplanation}>{t("Passwords and API keys, encrypted and ready to use.")}</p>
      <div className={styles.keychainContent}>
        <div className={styles.vaultCredential}>
          <strong className={styles.vaultHeading}><LockKeyhole />{t("Encrypted storage")}</strong>
          <div className={styles.vaultLogin}>
            <strong>{t("Saved login")}</strong>
            <span>portal.example.com</span>
            <span className={styles.vaultPassword}>••••••••</span>
          </div>
          <div className={styles.vaultApiKey}><strong><KeyRound />{t("API key")}</strong><span className={styles.vaultPassword}>sk_••••••••</span></div>
        </div>
        <div className={styles.credentialFlow}><ArrowRight /></div>
        <div className={styles.loginForm}>
          <div className={styles.loginService}><span><Globe2 /></span><div><strong>{t("Sign in")}</strong><small>portal.example.com</small></div></div>
          <div className={styles.loginField}><span className={styles.filledCredential}>team@example.com</span></div>
          <div className={styles.loginField}><span className={styles.filledCredential}>••••••••</span></div>
          <span className={styles.signInAction}>{t("Sign in")}<ArrowRight /></span>
          <div className={styles.loginSuccess}><Check /><strong>{t("Signed in")}</strong><span>portal.example.com</span></div>
        </div>
      </div>
    </div>
  );
}

export function TracesScene() {
  const t = useLandingT();
  const steps = [
    { Icon: Globe2, label: t("Open website"), time: "10:41:02" },
    { Icon: Terminal, label: t("Run script"), time: "10:41:06" },
    { Icon: FileText, label: t("Write file"), time: "10:41:09" },
  ];
  return (
    <div className={`${styles.window} ${styles.explainedWindow}`}>
      <p className={styles.sceneExplanation}>{t("See each action, when it happened, and its result.")}</p>
      <div className={styles.traceContent}>
        <div className={styles.traceSteps}>
          {steps.map(({ Icon, label, time }, index) => <div key={time} className={styles.traceStep} data-step={index}><span className={styles.traceStepIcon}><Icon /></span><span>{label}<small className={styles.traceTime}>{time}</small></span><Check className={styles.traceCheck} /></div>)}
        </div>
        <div className={styles.traceDetail}>
          <span className={styles.documentType}>{t("Step details")}</span>
          <strong>{t("Write file")}</strong>
          <dl><dt>{t("Input")}</dt><dd>summary.md</dd><dt>{t("Output")}</dt><dd className={styles.traceComplete}><Check />{t("File saved")}</dd></dl>
        </div>
      </div>
    </div>
  );
}

export function CloudScene() {
  const t = useLandingT();
  return (
    <div className={`${styles.window} ${styles.explainedWindow}`}>
      <p className={styles.sceneExplanation}>{t("Share HTML reports and pages with your team.")}</p>
      <div className={styles.cloudContent}>
        <div className={styles.artifactPreview}>
          <div className={styles.artifactHeader}><FileCode2 /><span>report.html</span><span>HTML</span></div>
          <div className={styles.artifactPage}>
            <strong>{t("Monthly report")}</strong>
            <span>{t("Sales")}</span>
            <div className={styles.artifactChart}><i /><i /><i /><i /><i /><i /></div>
            <div className={styles.artifactPageLines}><i /><i /></div>
          </div>
        </div>
        <div className={styles.artifactSharing}>
          <strong className={styles.shareHeading}><Share2 />{t("Share")}</strong>
          <div className={styles.sharedArtifacts}>
            <div className={styles.sharedArtifact}><FileCode2 /><div><strong>report.html</strong><span>HTML</span></div><Check /></div>
            <div className={styles.sharedArtifact}><FileText /><div><strong>{t("Project update")}</strong><span>{t("Page")}</span></div><Check /></div>
          </div>
          <span className={`${styles.detailStatus} ${styles.cloudShared}`}><Users />{t("Shared with your team")}</span>
          <div className={styles.shareLink}>
            <span className={styles.linkReady}><Link2 />{t("Copy link")}</span>
            <span className={styles.linkCopied}><Check />{t("Link copied")}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
