"use client";

import { ArrowDown, Cloud, Database, EyeOff, FileText, Folder, HardDrive, KeyRound, LockKeyhole, ShieldCheck, SquareTerminal } from "lucide-react";
import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import { AgentComputerIcon } from "@/components/icons/agent-computer";
import { CodingIcon } from "@/components/icons/emblems";
import { Eyebrow, Wrap, toneStyle } from "./bits";
import { useLandingLocale } from "./locale";
import styles from "./control.module.css";

/** Architecture illustration, not live machine status. Evidence is in the marketing copy guide. */
export function LandingControl() {
  const { t } = useLandingLocale();
  return (
    <section id="control" className={styles.section} style={toneStyle("orange")} aria-labelledby="security-heading">
      <Wrap>
        <div className={styles.intro}>
          <div>
            <Eyebrow>{t("Security")}</Eyebrow>
            <h2 id="security-heading">{t("Your own agent computer.")}<br /><span>{t("Protection for data and secrets.")}</span></h2>
          </div>
          <p>{t("A dedicated environment for your team, command sandboxing, and encrypted credential storage help protect the computer you manage.")}</p>
        </div>
        <div className={styles.overview}>
          <div className={styles.overviewHeader}>
            <span><ShieldCheck size={19} aria-hidden="true" />{t("Security architecture")}</span>
            <small>{t("Architecture illustration")}</small>
          </div>
          <div className={styles.panels}>
            <article className={styles.panel}>
              <div className={styles.panelLabel}>
                <span className={styles.panelMarker}><span>01</span><AgentComputerIcon width={17} height={17} aria-hidden="true" /></span>
                <span className={styles.panelLabelText}>{t("Isolated agent computer")}</span>
              </div>
              <h3>{t("A dedicated environment for your team")}</h3>
              <div className={styles.visual}>
                <div className={styles.machineHeader}><span className={styles.machineIcon}><AgentComputerIcon width={25} height={25} aria-hidden="true" /></span><strong>{t("Your agent computer")}</strong><Cloud size={16} aria-hidden="true" /></div>
                <div className={styles.storageTree}>
                  <div className={styles.storageItem}><HardDrive size={20} aria-hidden="true" /><div><strong>{t("Dedicated local storage")}</strong><span>{t("Files and projects")}</span></div></div>
                  <div className={styles.storageItem}><Database size={20} aria-hidden="true" /><div><strong>{t("Local trace database")}</strong><span>{t("Detailed execution history")}</span></div></div>
                </div>
                <div className={styles.visualNote}><HardDrive size={14} aria-hidden="true" /><span>{t("Local data persists while the computer sleeps.")}</span></div>
              </div>
              <p className={styles.explanation}>{t("Each agent computer has its own execution environment and persistent volume. Detailed traces are stored in its local database.")}</p>
            </article>

            <article className={styles.panel}>
              <div className={styles.panelLabel}>
                <span className={styles.panelMarker}><span>02</span><SquareTerminal size={17} aria-hidden="true" /></span>
                <span className={styles.panelLabelText}>{t("Agent command sandbox")}</span>
              </div>
              <h3>{t("Boundaries around agent commands")}</h3>
              <div className={styles.visual}>
                <div className={styles.sandboxHeader}><SquareTerminal size={15} aria-hidden="true" /><strong>{t("Command sandbox")}</strong><span className={styles.badge}>{t("On by default")}</span></div>
                <div className={styles.sandboxBoundary}>
                  <div className={styles.agentIdentity}><span className={styles.agentMark}><AgentAvatar slug="mori" name="Mori" px={30} /></span><strong>Mori</strong></div>
                  <div className={styles.scopeRow}><Folder size={15} aria-hidden="true" />{t("Own files")}</div>
                  <div className={styles.scopeRow}><FileText size={15} aria-hidden="true" />{t("Permitted projects")}</div>
                </div>
                <div className={styles.outsideBoundary}><LockKeyhole size={15} aria-hidden="true" /><div><strong>{t("Outside the sandbox")}</strong><span>{t("Other agents’ files · trace database")}</span></div></div>
                <div className={styles.visualNote}><span className={styles.noteDot} aria-hidden="true" /><span>{t("Every agent’s commands run inside this boundary")}</span></div>
              </div>
              <p className={styles.explanation}>{t("The sandbox hides other agents’ folders and the trace database from commands. The agent can work with its own files and permitted projects.")}</p>
            </article>

            <article className={styles.panel}>
              <div className={styles.panelLabel}>
                <span className={styles.panelMarker}><span>03</span><KeyRound size={17} aria-hidden="true" /></span>
                <span className={styles.panelLabelText}>{t("Encrypted Keychain")}</span>
              </div>
              <h3>{t("Credentials stored encrypted")}</h3>
              <div className={styles.visual}>
                <div className={styles.keychainHeader}><KeyRound size={17} aria-hidden="true" /><strong>{t("Keychain")}</strong><span className={styles.badge}>{t("Encrypted storage")}</span></div>
                <div className={styles.credential}>
                  <LockKeyhole size={22} aria-hidden="true" />
                  <div><strong>billing.example.com</strong><span>wei@example.com</span></div>
                  <span className={styles.password} aria-label={t("Saved password is masked")}>••••••••••••</span>
                </div>
                <div className={styles.passwordFlow}><ArrowDown size={15} aria-hidden="true" /><span>{t("Filled directly in the browser")}</span></div>
                <div className={styles.visualNote}><EyeOff size={15} aria-hidden="true" /><span>{t("Saved passwords are filled directly without appearing in chat.")}</span></div>
              </div>
              <p className={styles.explanation}>{t("Keychain encrypts saved website passwords and model API keys on your agent computer. Saved website passwords can be filled directly into sign-in forms.")}</p>
            </article>

          </div>
          <article className={styles.transparency} aria-labelledby="security-transparency-heading">
            <div className={styles.transparencyCopy}>
              <div className={styles.transparencyLabel}>
                <span><CodingIcon width={18} height={18} aria-hidden="true" />{t("Open-source transparency")}</span>
                <span className={styles.badge}>{t("Release in preparation")}</span>
              </div>
              <h3 id="security-transparency-heading">{t("See how it works. Choose where it runs.")}</h3>
              <p>{t("Agent OS is going open source soon. Once released, you’ll be able to inspect how it handles data and run it in your own cloud environment.")}</p>
            </div>
            <ul className={styles.transparencyBenefits}>
              <li><CodingIcon width={24} height={24} aria-hidden="true" /><span>{t("Inspect the source code")}</span></li>
              <li><AgentComputerIcon width={24} height={24} aria-hidden="true" /><span>{t("Run in your own cloud")}</span></li>
            </ul>
          </article>
          <div className={styles.storageNote}><Cloud size={17} aria-hidden="true" /><p>{t("Local storage is on your cloud agent computer. Trace archives can also be kept in cloud storage.")}</p></div>
        </div>
      </Wrap>
    </section>
  );
}
