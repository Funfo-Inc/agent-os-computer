"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, BookOpen, Check, Cloud, FileCode2, FileSpreadsheet, FileText, Folder, Globe2, KeyRound, ListTree, LockKeyhole, Minus, MousePointer2, Pause, Play, RotateCw, Square, Terminal, UsersRound, Volume2, Wifi, X, type LucideIcon } from "lucide-react";

import { AgentAvatar, BrandMark } from "@/components/agent-art/agent-avatar";
import { LANDING_TEAM_LABEL } from "@/components/landing/copy";
import { useLandingLocale, useLandingT } from "@/components/landing/locale";
import { PRODUCT_NAME } from "@/lib/branding";
import { KnowledgeScene } from "./hero-knowledge-scene";
import { CloudScene, KeychainScene, TracesScene } from "./hero-support-scenes";
import { TeamScene } from "./hero-team-scene";

import styles from "./hero.module.css";

type Scene = "team" | "browser" | "terminal" | "files" | "keychain" | "traces" | "cloud" | "knowledge";
type Capability = { id: Scene; label: string; description: string; Icon: LucideIcon };
const AUTOPLAY_SCENES: Scene[] = ["team", "browser", "terminal", "files", "knowledge", "cloud", "keychain", "traces"];

function BrowserScene() {
  const t = useLandingT();
  return (
    <div className={styles.window}>
      <div className={styles.browserChrome}>
        <span className={styles.browserNavigation}><ArrowLeft /><ArrowRight /><RotateCw /></span>
        <span className={styles.address}><LockKeyhole />crm.example.com</span>
      </div>
      <div className={styles.browserContent}>
        <div className={styles.browserSignIn}>
          <div className={styles.serviceHeading}><strong>{t("Sign in")}</strong><span>Team CRM</span></div>
          <div className={styles.serviceField}><span>{t("Email address")}</span><div><span className={styles.browserEmail}>team@example.com</span></div></div>
          <div className={styles.serviceField}><span>{t("Password")}</span><div><span className={styles.browserPassword}>••••••••••••</span></div></div>
          <div className={styles.browserSignInButton}>{t("Sign in")}<ArrowRight /></div>
        </div>
        <div className={styles.contactForm}>
          <div className={styles.serviceHeading}><strong>{t("New contact")}</strong><span className={styles.serviceSignedIn}><Check />{t("Signed in")}</span></div>
          <div className={styles.contactFields}>
            <div className={styles.serviceField}><span>{t("Contact name")}</span><div><span className={styles.contactName}>Alex Chen</span></div></div>
            <div className={styles.serviceField}><span>{t("Company")}</span><div><span className={styles.contactCompany}>Northwind</span></div></div>
            <div className={`${styles.serviceField} ${styles.contactEmailField}`}><span>{t("Email address")}</span><div><span className={styles.contactEmail}>alex@example.com</span></div></div>
          </div>
          <div className={styles.contactFooter}>
            <span className={styles.contactSaved}><Check />{t("Contact saved")}</span>
            <span className={styles.saveContact}>{t("Save contact")}</span>
          </div>
        </div>
        <div className={styles.agentCursor}><MousePointer2 /><span>Mori</span></div>
      </div>
    </div>
  );
}

function TerminalScene() {
  const t = useLandingT();
  return (
    <div className={`${styles.window} ${styles.terminalWindow}`}>
      <div className={styles.terminalChrome}><Terminal /><span>~</span><span className={styles.terminalShell}>bash</span></div>
      <div className={styles.terminalContent}>
        <div className={styles.command}><span>$</span><code>ls</code></div>
        <div className={styles.directoryOutput}><span>knowledge/</span><span>scripts/</span><span>skills/</span></div>
        <div className={`${styles.command} ${styles.scriptCommand}`}><span>$</span><code>python scripts/summarize.py</code></div>
        <div className={styles.scriptOutput}>
          <span>{t("Reading 3 notes...")}</span>
          <span>{t("Writing summary.md...")}</span>
          <span className={styles.commandSuccess}><Check />{t("Done. File saved.")}</span>
        </div>
        <div className={styles.nextPrompt}>$ <i /></div>
      </div>
    </div>
  );
}

function FilesScene() {
  const t = useLandingT();
  return (
    <div className={styles.window}>
      <div className={styles.filesChrome}><Folder /><span>~/</span><span className={styles.savedStatus}><Check />{t("Saved on this computer")}</span></div>
      <div className={styles.fileSystem}>
        <div className={styles.fileTree}>
          <span className={styles.folderName}><Folder />team/</span>
          <span className={`${styles.fileName} ${styles.sourceFile}`}><FileCode2 />report.py</span>
          <span className={styles.fileName}><FileSpreadsheet />sales.csv</span>
          <span className={`${styles.fileName} ${styles.outputFile}`}><FileSpreadsheet />sales.xlsx</span>
          <span className={styles.fileName}><FileText />notes.md</span>
        </div>
        <div className={styles.filePreview}>
          <div className={styles.sourcePreview}>
            <span className={styles.documentType}>{t("Read a file")}</span>
            <strong>report.py</strong>
            <pre className={styles.pythonPreview}><code><span>import pandas as pd</span>{"\n"}{'data = pd.read_csv("sales.csv")'}{"\n"}{'data.to_excel("sales.xlsx")'}</code></pre>
          </div>
          <div className={styles.outputPreview}>
            <span className={styles.documentType}>{t("Write a new file")}</span>
            <strong>sales.xlsx</strong>
            <table className={styles.sheetPreview}>
              <thead><tr><th /><th>A</th><th>B</th></tr></thead>
              <tbody>
                <tr><th>1</th><td>{t("Month")}</td><td>{t("Sales")}</td></tr>
                <tr><th>2</th><td>2026-01</td><td>128,000</td></tr>
                <tr><th>3</th><td>2026-02</td><td>156,000</td></tr>
              </tbody>
            </table>
            <span className={styles.fileHint}><Check size={12} /> {t("Saved on this computer")}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

const DEMOS = { team: TeamScene, browser: BrowserScene, terminal: TerminalScene, files: FilesScene, keychain: KeychainScene, traces: TracesScene, cloud: CloudScene, knowledge: KnowledgeScene };

/** Start in Team, then tour the computer's tools.
 * Every app uses the same clock, which pauses when hidden or paused. */
export function HeroAsset() {
  const { t, locale } = useLandingLocale();
  const sceneRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<Scene>("team");
  const [paused, setPaused] = useState(false);
  const [replay, setReplay] = useState(0);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let inView = false;
    const syncPlayback = () => {
      scene.dataset.animated = String(!reducedMotion.matches);
      scene.dataset.visible = String(inView && !document.hidden);
    };
    const observer = new IntersectionObserver(([entry]) => {
      inView = Boolean(entry?.isIntersecting);
      syncPlayback();
    }, { threshold: 0.15 });
    observer.observe(scene);
    reducedMotion.addEventListener("change", syncPlayback);
    document.addEventListener("visibilitychange", syncPlayback);
    syncPlayback();
    return () => {
      observer.disconnect();
      reducedMotion.removeEventListener("change", syncPlayback);
      document.removeEventListener("visibilitychange", syncPlayback);
    };
  }, []);

  const headings = {
    team: t("Your whole team, on one computer."),
    browser: t("A real browser."),
    terminal: t("A real terminal."),
    files: t("Files, ready to use."),
    keychain: t("Credentials, safely stored."),
    traces: t("Your agent's working history."),
    cloud: t("Share what your agents create."),
    knowledge: t("Your project's knowledge, connected."),
  };
  const descriptions = {
    team: t("Team members sign in and work alongside their agents."),
    browser: t("Your agent signs into services and fills in forms."),
    terminal: t("Your agent runs commands, scripts, and tools."),
    files: t("Your agent reads, writes, and organizes files."),
    keychain: t("Your agent uses saved passwords and API keys to access services."),
    traces: t("Review your agent's actions, timing, and results."),
    cloud: t("Preview HTML reports and pages, then share a link with your team."),
    knowledge: t("See how Pages and Tables connect within one Project."),
  };
  const capabilities: Capability[] = [
    { id: "team", label: LANDING_TEAM_LABEL[locale], description: t("People and agents, working together"), Icon: UsersRound },
    { id: "browser", label: t("Browser"), description: t("Open and interact with websites"), Icon: Globe2 },
    { id: "terminal", label: t("Terminal"), description: t("Run commands and scripts"), Icon: Terminal },
    { id: "files", label: t("File system"), description: t("Read and write local files"), Icon: Folder },
    { id: "knowledge", label: t("Shared knowledge"), description: t("Explore links within a Project"), Icon: BookOpen },
    { id: "cloud", label: t("Cloud storage"), description: t("Share HTML, pages, and files"), Icon: Cloud },
    { id: "keychain", label: t("Keychain"), description: t("Encrypted passwords and keys"), Icon: KeyRound },
    { id: "traces", label: t("Traces"), description: t("Agent working history"), Icon: ListTree },
  ];

  const Demo = DEMOS[active];
  const activeApp = capabilities.find((capability) => capability.id === active)!;
  const AppIcon = activeApp.Icon;
  const select = (next: Scene) => {
    setActive(next);
    setReplay((value) => value + 1);
    setPaused(false);
  };
  const togglePlayback = () => setPaused((value) => !value);

  return (
    <div ref={sceneRef} className={styles.scene} data-paused={paused}>
      <div className={styles.desktopBar}>
        <button type="button" className={styles.osName} onClick={() => select("team")} aria-label={t("Show your team")} title={t("Show your team")}><BrandMark px={19} idPrefix="hero-os-desktop" className={styles.osMark} />{PRODUCT_NAME}</button>
        <span className={styles.desktopName}>{t("One computer for people and agents")}</span>
        <span className={styles.systemIndicators} aria-hidden="true"><Wifi /><Volume2 /></span>
        <span className={styles.osStatus}>{t("Awake")}</span>
        <button type="button" className={styles.motionControl} onClick={togglePlayback}
          aria-label={paused ? t("Play animation") : t("Pause animation")}
          title={paused ? t("Play animation") : t("Pause animation")}>
          {paused ? <Play size={12} aria-hidden="true" /> : <Pause size={12} aria-hidden="true" />}
        </button>
      </div>

      <div className={styles.desktopSurface}>
        <div key={`apps-${replay}`} className={styles.computerApps}>
          <div key={`${active}-${replay}`} className={styles.focus} data-tool={active}>
            <div className={styles.appTitlebar}>
              <span className={styles.appIdentity}><AppIcon aria-hidden="true" />{activeApp.label}</span>
              <span className={styles.appOperator}>{active === "team"
                ? <><UsersRound aria-hidden="true" />{t("3 members · 3 agents")}</>
                : <><AgentAvatar slug="mori" name="Mori" px={20} idPrefix="hero-window-agent" />Mori · {t("Agent")}</>}</span>
              <span className={styles.windowControls} aria-hidden="true"><Minus /><Square /><X /></span>
            </div>
            <div className={styles.focusHeading}>
              <div><h3>{headings[active]}</h3><p>{descriptions[active]}</p></div>
              <span className={styles.agentMark} aria-hidden="true">{active === "team"
                ? <UsersRound />
                : <AgentAvatar slug="mori" name="Mori" px={38} idPrefix="hero-computer-agent" />}</span>
            </div>
            <div className={styles.demonstration} aria-hidden="true">
              <Demo />
            </div>
            <span className={styles.progress} aria-hidden="true" onAnimationEnd={(event) => {
              if (event.target === event.currentTarget && !paused) {
                const index = AUTOPLAY_SCENES.indexOf(active);
                setActive(AUTOPLAY_SCENES[(index + 1) % AUTOPLAY_SCENES.length]);
              }
            }} />
          </div>

          <div className={styles.foundation}>
            <div className={styles.capabilities} role="group" aria-label={t("Agent computer tools")}>
              {capabilities.map((capability) => {
                const { id, label, description, Icon } = capability;
                return (
                  <button key={id} type="button" className={styles.capability} data-capability={id}
                    data-expanded={active === id} aria-pressed={active === id}
                    aria-label={`${label}: ${description}`} title={`${label}: ${description}`} onClick={() => select(id)}>
                    <span className={styles.appIcon}><Icon aria-hidden="true" /></span>
                    <span className={styles.capabilityCopy} aria-hidden="true">{label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
