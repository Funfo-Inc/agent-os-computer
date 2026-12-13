"use client";

import { useId, useRef, useState } from "react";
import { Check, FileText, FolderKanban, MessagesSquare, PanelsTopLeft, Table2 } from "lucide-react";

import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import { useLandingLocale } from "../locale";
import styles from "./project.module.css";

const cx = (...names: string[]) => names.map((name) => styles[name]).join(" ");
const SURFACES = ["pages", "tables", "dashboards"] as const;
type Surface = (typeof SURFACES)[number];
const VENDORS = [
  { name: "Northwind", renewal: "2026-11", monthly: 320 },
  { name: "Acme", renewal: "2027-01", monthly: 240 },
  { name: "Globex", renewal: "2026-12", monthly: 160 },
];

/** A populated project example. The controls only switch local sample content. */
export function ProjectAsset() {
  const { t, tx, locale } = useLandingLocale();
  const id = useId();
  const [surface, setSurface] = useState<Surface>("pages");
  const tabRefs = useRef<Partial<Record<Surface, HTMLButtonElement | null>>>({});
  const tabs = [
    { id: "pages", title: t("Pages"), icon: FileText },
    { id: "tables", title: t("Tables"), icon: Table2 },
    { id: "dashboards", title: t("Dashboards"), icon: PanelsTopLeft },
  ] as const;
  const money = (amount: number) => new Intl.NumberFormat(locale, {
    style: "currency", currency: "USD", maximumFractionDigits: 0,
  }).format(amount);
  const select = (next: Surface, focus = false) => {
    setSurface(next);
    if (focus) tabRefs.current[next]?.focus();
  };
  const discussionLabel = {
    pages: t("Discussion on this page"),
    tables: t("Discussion on this table"),
    dashboards: t("Discussion on this dashboard"),
  }[surface];
  const agent = <AgentAvatar slug="mori" name={`Mori · ${t("Agent")}`} px={32} className={cx("agent")} />;

  return (
    <div className={cx("container")}>
      <section className={cx("project")} aria-labelledby={`${id}-heading`}>
        <p className={cx("eyebrow")}>{t("Shared projects")}</p>
        <h3 id={`${id}-heading`}>{t("People and agents, in the same project.")}</h3>
        <p className={cx("intro")}>
          {t("Pages, data and conversations. Your team and agents move work forward together.")}
        </p>
        <div className={cx("window")}>
          <header className={cx("window-head")}>
            <span className={cx("project-icon")} aria-hidden="true"><FolderKanban className={cx("icon")} /></span>
            <div>
              <div className={cx("project-name")}>{t("Vendor consolidation")}</div>
              <div className={cx("project-sub")}>{t("Organize contracts and quotes as a team")}</div>
            </div>
            <div className={cx("roster-summary")}>
              <div className={cx("stack")} aria-hidden="true">
                <span className={cx("person")}>W</span><span className={cx("person", "ken")}>K</span>{agent}
              </div>
              <span>{t("2 people + 1 agent")}</span>
            </div>
          </header>
          <div className={cx("body-grid")}>
            <div className={cx("work")}>
              <div className={cx("callout", "down")}><span className={cx("num")}>2</span>{t("Keep work together")}</div>
              <div className={cx("tabs")} role="tablist" aria-label={t("Project outputs")}>
                {tabs.map(({ id: value, title, icon: Icon }, index) => (
                  <button
                    key={value}
                    ref={(node) => { tabRefs.current[value] = node; }}
                    className={cx("tab")}
                    id={`${id}-tab-${value}`}
                    type="button"
                    role="tab"
                    aria-selected={surface === value}
                    aria-controls={`${id}-pane-${value}`}
                    tabIndex={surface === value ? 0 : -1}
                    onClick={() => select(value)}
                    onKeyDown={(event) => {
                      let next: number | undefined;
                      if (event.key === "ArrowRight") next = (index + 1) % SURFACES.length;
                      if (event.key === "ArrowLeft") next = (index + SURFACES.length - 1) % SURFACES.length;
                      if (event.key === "Home") next = 0;
                      if (event.key === "End") next = SURFACES.length - 1;
                      if (next !== undefined) {
                        event.preventDefault();
                        event.stopPropagation();
                        select(SURFACES[next]!, true);
                      }
                    }}
                  ><Icon className={cx("icon")} aria-hidden="true" />{title}</button>
                ))}
              </div>
              <section className={cx("pane")} id={`${id}-pane-pages`} role="tabpanel" aria-labelledby={`${id}-tab-pages`} hidden={surface !== "pages"} tabIndex={0}>
                <p className={cx("resource-type")}>{t("Contract review / Shared page")}</p>
                <h4>{t("What to check before renewal.")}</h4>
                <p className={cx("doc-copy")}>{t("Organize contract terms and usage so your team can decide what to renew.")}</p>
                <ul className={cx("checklist")}>
                  <li><Check className={cx("icon")} aria-hidden="true" />{t("Compare the three contracts")}</li>
                  <li><Check className={cx("icon")} aria-hidden="true" />{t("Check cancellation notice periods")}</li>
                </ul>
              </section>
              <section className={cx("pane")} id={`${id}-pane-tables`} role="tabpanel" aria-labelledby={`${id}-tab-tables`} hidden={surface !== "tables"} tabIndex={0}>
                <p className={cx("resource-type")}>{t("Shared table")}</p>
                <h4>{t("Vendor contracts")}</h4>
                <p className={cx("attribution")}>{t("Mori updated 3 contract records")}</p>
                <table>
                  <caption className="sr-only">{t("Vendor contracts")}</caption>
                  <thead><tr><th scope="col">{t("Vendor")}</th><th scope="col">{t("Renewal")}</th><th scope="col">{t("Monthly cost")}</th></tr></thead>
                  <tbody>{VENDORS.map((vendor) => (
                    <tr key={vendor.name}><th scope="row">{vendor.name}</th><td>{vendor.renewal}</td><td>{money(vendor.monthly)}</td></tr>
                  ))}</tbody>
                </table>
              </section>
              <section className={cx("pane")} id={`${id}-pane-dashboards`} role="tabpanel" aria-labelledby={`${id}-tab-dashboards`} hidden={surface !== "dashboards"} tabIndex={0}>
                <p className={cx("resource-type")}>{t("A view of the Table’s data")}</p>
                <h4>{t("Compare contract costs")}</h4>
                <p className={cx("attribution")}>{t("Mori created this from Vendor contracts")}</p>
                <div className={cx("bars")} role="group" aria-label={t("Monthly vendor costs")}>
                  {VENDORS.map((vendor) => (
                    <div key={vendor.name}>
                      <div className={cx("bar-label")}><span>{vendor.name}</span><span>{tx("{amount} / month", { amount: money(vendor.monthly) })}</span></div>
                      <div className={cx("track")} aria-hidden="true"><div className={cx("fill")} style={{ width: `${vendor.monthly / 320 * 100}%` }} /></div>
                    </div>
                  ))}
                </div>
              </section>
              <section className={cx("discussion")} aria-label={discussionLabel}>
                <p className={cx("discussion-title")}><MessagesSquare className={cx("icon")} aria-hidden="true" /><span>{discussionLabel}</span></p>
                <div className={cx("message")}>
                  <span className={cx("person", "ken")} aria-hidden="true">K</span>
                  <div className={cx("message-content")}>
                    <div className={cx("speaker")}>ken <span className={cx("time")}>{t("Just now")}</span></div>
                    <p><span className={cx("mention")}>@Mori</span> {t("Update the contract table and create a cost comparison dashboard.")}</p>
                  </div>
                </div>
                <div className={cx("message")}>
                  {agent}
                  <div className={cx("message-content")}>
                    <div className={cx("speaker")}>Mori</div>
                    <div className={cx("reply")}>
                      <p>{t("I’ve updated the three contracts and created a dashboard to compare their costs.")}</p>
                      <div className={cx("outputs")} role="group" aria-label={t("Mori’s work")}>
                        <button type="button" className={cx("output")} onClick={() => select("tables", true)} aria-label={t("Open the vendor contracts updated by Mori")}>
                          <Table2 className={cx("icon")} aria-hidden="true" />
                          <span><span className={cx("output-title")}>{t("Vendor contracts")}</span><span className={cx("output-meta")}>{t("Table · Updated")}</span></span>
                        </button>
                        <button type="button" className={cx("output")} onClick={() => select("dashboards", true)} aria-label={t("Open the cost comparison dashboard created by Mori")}>
                          <PanelsTopLeft className={cx("icon")} aria-hidden="true" />
                          <span><span className={cx("output-title")}>{t("Compare contract costs")}</span><span className={cx("output-meta")}>{t("Dashboard · Created")}</span></span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
                <div className={cx("callout", "up")}><span className={cx("num")}>3</span>{t("@mention to update and create")}</div>
              </section>
            </div>
            <aside className={cx("members")} aria-label={t("Project members")}>
              <div className={cx("callout", "down")}><span className={cx("num")}>1</span>{t("People and agents as members")}</div>
              <h4>{t("Members")}</h4>
              <div className={cx("members-list")}>
                <div>
                  <div className={cx("member-group")}><span>{t("People")}</span><span>2</span></div>
                  <div className={cx("member-row")}><span className={cx("person")} aria-hidden="true">W</span><span className={cx("member-detail")}>Wei</span><span className={cx("owner")}>{t("Owner")}</span></div>
                  <div className={cx("member-row")}><span className={cx("person", "ken")} aria-hidden="true">K</span><span className={cx("member-detail")}>ken</span></div>
                </div>
                <div>
                  <div className={cx("member-group")}><span>{t("Agents")}</span><span>1</span></div>
                  <div className={cx("member-row")}>
                    {agent}<div className={cx("member-detail")}>Mori<div className={cx("member-note")}>@mori · {t("Can edit")}</div></div>
                  </div>
                </div>
              </div>
              <p className={cx("member-explanation")}>{t("Members can read the same project and join its conversations.")}</p>
            </aside>
          </div>
        </div>
      </section>
    </div>
  );
}
