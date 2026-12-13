"use client";

import { useState } from "react";
import { Check, Code2, Database, Download, FileCode2, FileText, FolderKanban, HardDrive, History, Square } from "lucide-react";

import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import { Eyebrow, Wrap, toneStyle } from "./bits";
import { useLandingLocale } from "./locale";
import styles from "./projects.module.css";

// Illustrative records and references, never a live project or a real table ID.
const EXAMPLE_TABLE_ID = "4ca4a677-7477-4bc9-bc93-a5dc68758e9b";
const VENDORS = [
  { name: "Northwind", monthly: 320, renewal: "2026-11" },
  { name: "Acme", monthly: 240, renewal: "2027-01" },
  { name: "Globex", monthly: 160, renewal: "2026-12" },
];

/** The readable page and downloadable Markdown share the same sample content. */
export function LandingProjects() {
  const { t, tx, locale } = useLandingLocale();
  const [annual, setAnnual] = useState(false);
  const money = (amount: number) => new Intl.NumberFormat(locale, {
    style: "currency", currency: "USD", maximumFractionDigits: 0,
  }).format(amount);
  const factor = annual ? 12 : 1;
  const total = VENDORS.reduce((sum, vendor) => sum + vendor.monthly, 0) * factor;
  const maxMonthly = Math.max(...VENDORS.map((vendor) => vendor.monthly));
  const periodLabel = annual ? t("Yearly total") : t("Monthly total");
  const title = t("Contract review notes");
  const summary = t("We compared three contracts. Start with Northwind, which renews first, and check what the team still uses.");
  const nextStep = t("Confirm which tools the team still uses before renewing.");
  const completedStep = t("Compare the three contracts");
  const markdown = [
    "---",
    "type: Page",
    `title: ${title}`,
    "---",
    "",
    `# ${title}`,
    "",
    summary,
    "",
    `[${t("Vendor contracts")}](table:${EXAMPLE_TABLE_ID})`,
    "",
    `[${t("Contract costs")}](html:assets/vendor-costs.html?table=${EXAMPLE_TABLE_ID})`,
    "",
    `## ${t("Next steps")}`,
    "",
    `- [x] ${completedStep}`,
    `- [ ] ${nextStep}`,
    "",
  ].join("\n");
  const formats = [
    { icon: FileText, title: t("Pages"), format: t("Markdown files"), extension: ".md" },
    { icon: Code2, title: t("Dashboards"), format: t("HTML files"), extension: ".html" },
    { icon: Database, title: t("Tables"), format: t("A local database"), extension: "SQLite" },
  ];

  return (
    <section id="projects" aria-labelledby="projects-title" className={styles.section} style={toneStyle("emerald")}>
      <Wrap>
        <div className={styles.intro}>
          <div>
            <Eyebrow>{t("Projects")}</Eyebrow>
            <h2 id="projects-title">{t("Work with AI.")}<br /><span>{t("Build assets your team owns.")}</span></h2>
          </div>
          <p>{t("Bring text, Tables and Dashboards together on one page. Its Markdown source and the underlying data stay on your cloud agent computer.")}</p>
        </div>

        <div className={styles.window}>
          <header className={styles.header}>
            <div className={styles.projectIdentity}>
              <span className={styles.projectIcon}><FolderKanban size={22} aria-hidden="true" /></span>
              <div><span className={styles.mutedLabel}>{t("Example project")}</span><strong>{t("Vendor research")}</strong></div>
            </div>
            <span className={styles.storage}><HardDrive size={15} aria-hidden="true" />{t("Saved on your agent computer")}</span>
          </header>

          <div className={styles.comparison}>
            <div className={styles.result}>
              <div className={styles.panelLabel}><span className={styles.number}>01</span>{t("The page your team reads")}</div>
              <article className={styles.document}>
                <span className={styles.documentIcon}><FileText size={26} aria-hidden="true" /></span>
                <h3>{title}</h3>
                <p className={styles.byline}><span className={styles.agentMark}><AgentAvatar slug="project-manager" name={t("Project Manager")} px={24} /></span><span>{t("Written by your Project Manager")}</span></p>
                <p className={styles.summary}>{summary}</p>
                <div className={styles.embeddedTable}>
                  <div className={styles.embedLabel}><span className={styles.embedKind}>{t("Table")}</span><strong>{t("Vendor contracts")}</strong></div>
                  <table>
                    <caption className="sr-only">{t("Vendor contracts")}</caption>
                    <thead><tr><th scope="col">{t("Vendor")}</th><th scope="col">{t("Monthly cost")}</th><th scope="col">{t("Renewal month")}</th></tr></thead>
                    <tbody>{VENDORS.map((vendor) => (
                      <tr key={vendor.name}><th scope="row">{vendor.name}</th><td>{money(vendor.monthly)}</td><td>{vendor.renewal}</td></tr>
                    ))}</tbody>
                  </table>
                </div>
                <div className={styles.embeddedWidget}>
                  <div className={styles.embedLabel}><span className={styles.embedKind}>{t("Dashboard")}</span><strong>{t("Contract costs")}</strong></div>
                  <div className={styles.costTopline}>
                    <div className={styles.costTotal} aria-live="polite" aria-atomic="true"><span>{periodLabel}</span><strong>{money(total)}</strong></div>
                    <div className={styles.costSwitch} role="group" aria-label={t("Cost period")}>
                      {[false, true].map((yearly) => (
                        <button key={String(yearly)} type="button" aria-pressed={annual === yearly} onClick={() => setAnnual(yearly)}>{yearly ? t("Yearly") : t("Monthly")}</button>
                      ))}
                    </div>
                  </div>
                  <div className={styles.costChart} role="img" aria-label={`${periodLabel}: ${VENDORS.map((vendor) => `${vendor.name} ${money(vendor.monthly * factor)}`).join(", ")}`}>
                    {VENDORS.map((vendor) => (
                      <div className={styles.costRow} key={vendor.name}>
                        <div><span>{vendor.name}</span><span>{money(vendor.monthly * factor)}</span></div>
                        <div className={styles.costTrack}><div style={{ width: `${vendor.monthly / maxMonthly * 100}%` }} /></div>
                      </div>
                    ))}
                  </div>
                  <p className={styles.widgetNote}>{tx("Shows data from {table} · read-only", { table: t("Vendor contracts") })}</p>
                </div>
                <h4>{t("Next steps")}</h4>
                <ul className={styles.checklist}>
                  <li><Check size={17} aria-hidden="true" /><span>{completedStep}</span><span className="sr-only">{t("Completed")}</span></li>
                  <li><Square size={17} aria-hidden="true" /><span>{nextStep}</span></li>
                </ul>
                <div className={styles.history}><History size={15} aria-hidden="true" />{t("Page history keeps the changes visible")}</div>
              </article>
            </div>

            <div className={styles.source}>
              <div className={styles.panelLabel}><span className={styles.number}>02</span>{t("The file you own")}</div>
              <div className={styles.codeWindow}>
                <div className={styles.filePath}><FileCode2 size={16} aria-hidden="true" /><span>pages/<strong>contract-review.md</strong></span></div>
                <pre className={styles.code} aria-label={t("Markdown source")}><code>{markdown.split("\n").map((line, index) => (
                  <span key={index} className={line.startsWith("[") ? styles.embedReference : line.startsWith("#") ? styles.codeHeading : line === "---" || line.startsWith("type:") || line.startsWith("title:") ? styles.codeMeta : undefined}>{line || "\u00a0"}{"\n"}</span>
                ))}</code></pre>
                <div className={styles.linkedContent}>
                  <h4>{t("Markdown connects the work")}</h4>
                  <dl>
                    <div><dt>{t("Page → Table")}</dt><dd>{t("Contract records are stored in a local database.")}</dd></div>
                    <div><dt>{t("Page → Dashboard")}</dt><dd><code>assets/vendor-costs.html</code><br />{t("Visualizes data from the same Table.")}</dd></div>
                  </dl>
                </div>
                <div className={styles.sourceFooter}>
                  <span>{t("A real file. The same content.")}</span>
                  <a href={`data:text/markdown;charset=utf-8,${encodeURIComponent(markdown)}`} download="contract-review.md" className={styles.download}><Download size={15} aria-hidden="true" />{t("Download this .md example")}</a>
                </div>
              </div>
            </div>
          </div>

          <dl className={styles.formats}>
            {formats.map(({ icon: Icon, title: label, format, extension }) => (
              <div key={extension}><Icon size={19} aria-hidden="true" /><div><dt>{label}<span>{extension}</span></dt><dd>{format}</dd></div></div>
            ))}
          </dl>
        </div>
      </Wrap>
    </section>
  );
}
