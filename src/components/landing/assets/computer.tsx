"use client";

import { useLandingT } from "../locale";
import styles from "./computer.module.css";

const cx = (...names: string[]) => names.map((name) => styles[name]).join(" ");

/** Responsive, static illustrations of the agent computer’s four capabilities. */
export function ComputerAsset() {
  const t = useLandingT();
  return (
    <div className={cx("computer")}>
      <section
        className={cx("computer-section")}
        aria-labelledby="computer-title"
      >
        <p className={cx("section-label")}>{t("The agent computer")}</p>
        <h3 id="computer-title">{t("One computer for your team’s agents.")}</h3>
        <p className={cx("intro")}>
          {t(
            "A browser, a terminal, files, and scheduled tasks. Give your agents a computer where work can move forward.",
          )}
        </p>
        <div className={cx("visual-grid")}>
          <article
            className={cx("feature-card")}
            aria-labelledby="computer-browser-title"
          >
            <div
              className={cx("feature-visual")}
              role="img"
              aria-label={t(
                "Browser dashboard at portal.example/invoices, signed in through the keychain. Sample invoice summary: 12 invoices, 3 overdue. Bar chart: Acme Billing 14 days overdue, Globex Support 9 days, Northwind CRM 3 days.",
              )}
            >
              <div className={cx("mini-window")}>
                <div className={cx("browser-tabs")} aria-hidden="true">
                  <span className={cx("window-dots")}>
                    <i />
                    <i />
                    <i />
                  </span>
                  <span className={cx("browser-tab")}>
                    <span className={cx("browser-favicon")}></span>
                    <span>{t("Invoices")}</span>
                    <span className={cx("browser-tab-close")}>×</span>
                  </span>
                  <span className={cx("browser-new-tab")}>+</span>
                </div>
                <div className={cx("browser-toolbar")} aria-hidden="true">
                  <span className={cx("browser-navigation")}>
                    <span>←</span>
                    <span className={cx("forward")}>→</span>
                    <span>↻</span>
                  </span>
                  <span className={cx("browser-url")}>
                    <span className={cx("privacy-icon")}></span>
                    <span className={cx("browser-url-text")}>
                      portal.example/invoices
                    </span>
                  </span>
                  <span className={cx("browser-menu")}>⋮</span>
                </div>
                <div className={cx("browser-content")}>
                  <div className={cx("browser-title")}>
                    <span>{t("Dashboard")}</span>
                    <span className={cx("safe-chip")}>{t("Signed in")}</span>
                  </div>
                  <div className={cx("dashboard-stats")}>
                    <div className={cx("dashboard-stat")}>
                      <span>{t("Invoices")}</span>
                      <strong>12</strong>
                    </div>
                    <div className={cx("dashboard-stat", "overdue")}>
                      <span>{t("Overdue")}</span>
                      <strong>3</strong>
                    </div>
                  </div>
                  <p className={cx("dashboard-chart-title")}>
                    {t("Days overdue")}
                  </p>
                  <div className={cx("dashboard-bars")}>
                    <div className={cx("dashboard-bar")}>
                      <span>Acme</span>
                      <div className={cx("dashboard-bar-track")}>
                        <div
                          className={cx("dashboard-bar-fill")}
                          style={{ width: "100%" }}
                        ></div>
                      </div>
                      <span className={cx("dashboard-bar-value")}>
                        {t("14d")}
                      </span>
                    </div>
                    <div className={cx("dashboard-bar")}>
                      <span>Globex</span>
                      <div className={cx("dashboard-bar-track")}>
                        <div
                          className={cx("dashboard-bar-fill")}
                          style={{ width: "64.2857%" }}
                        ></div>
                      </div>
                      <span className={cx("dashboard-bar-value")}>
                        {t("9d")}
                      </span>
                    </div>
                    <div className={cx("dashboard-bar")}>
                      <span>Northwind</span>
                      <div className={cx("dashboard-bar-track")}>
                        <div
                          className={cx("dashboard-bar-fill")}
                          style={{ width: "21.4286%" }}
                        ></div>
                      </div>
                      <span className={cx("dashboard-bar-value")}>
                        {t("3d")}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
            <div className={cx("feature-copy")}>
              <h4 id="computer-browser-title">
                <span className={cx("feature-number")} aria-hidden="true">
                  01
                </span>
                <span>{t("A real browser")}</span>
              </h4>
              <p>
                {t(
                  "Sign in through the keychain. Agents work on websites without seeing the password.",
                )}
              </p>
            </div>
          </article>
          <article
            className={cx("feature-card")}
            aria-labelledby="computer-terminal-title"
          >
            <div
              className={cx("feature-visual")}
              role="img"
              aria-label={t(
                "Terminal preview running a script and drafting three reminders",
              )}
            >
              <div className={cx("mini-window")}>
                <div className={cx("mini-bar")}>
                  <span className={cx("window-dots")} aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </span>
                  <span className={cx("address")}>{t("Terminal")}</span>
                </div>
                <div className={cx("terminal-body")}>
                  <div className={cx("command")}>
                    <span className={cx("prompt")}>$ </span>python chase.py
                    <br />
                    <span className={cx("prompt")}>&nbsp; </span>--since monday
                  </div>
                  <div className={cx("terminal-muted")}>
                    {t("12 invoices · 3 overdue")}
                  </div>
                  <div className={cx("terminal-done")}>
                    ✓ <span>{t("3 reminders drafted")}</span>
                  </div>
                  <span
                    className={cx("terminal-caret")}
                    aria-hidden="true"
                  ></span>
                </div>
              </div>
            </div>
            <div className={cx("feature-copy")}>
              <h4 id="computer-terminal-title">
                <span className={cx("feature-number")} aria-hidden="true">
                  02
                </span>
                <span>{t("Run commands")}</span>
              </h4>
              <p>
                {t(
                  "CLI tools, scripts, and code. Agents can run the tools the job needs.",
                )}
              </p>
            </div>
          </article>
          <article
            className={cx("feature-card")}
            aria-labelledby="computer-files-title"
          >
            <div
              className={cx("feature-visual")}
              role="img"
              aria-label={t(
                "Local storage preview with chase-overdue.md, a Markdown file, alongside a Python script, an invoice CSV, and saved reminder drafts",
              )}
            >
              <div className={cx("mini-window")}>
                <div className={cx("mini-bar")}>
                  <span className={cx("window-dots")} aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </span>
                  <span className={cx("address")}>{t("Local storage")}</span>
                </div>
                <div className={cx("file-window")}>
                  <div className={cx("folder-heading")}>
                    <span
                      className={cx("folder-icon")}
                      aria-hidden="true"
                    ></span>
                    invoice-agent /
                  </div>
                  <div className={cx("file-row")}>
                    <span className={cx("file-kind")}>MD</span>
                    <span className={cx("file-name")}>chase-overdue.md</span>
                    <span className={cx("file-time")}>1 KB</span>
                  </div>
                  <div className={cx("file-row")}>
                    <span className={cx("file-kind")}>PY</span>
                    <span className={cx("file-name")}>chase.py</span>
                    <span className={cx("file-time")}>2 KB</span>
                  </div>
                  <div className={cx("file-row")}>
                    <span className={cx("file-kind")}>CSV</span>
                    <span className={cx("file-name")}>overdue.csv</span>
                    <span className={cx("file-time")}>8 KB</span>
                  </div>
                  <div className={cx("file-row", "new-file")}>
                    <span
                      className={cx("folder-icon")}
                      aria-hidden="true"
                    ></span>
                    <span className={cx("file-name")}>reminders/</span>
                    <span className={cx("file-time")}>{t("Saved")}</span>
                  </div>
                </div>
              </div>
            </div>
            <div className={cx("feature-copy")}>
              <h4 id="computer-files-title">
                <span className={cx("feature-number")} aria-hidden="true">
                  03
                </span>
                <span>{t("Files that stay")}</span>
              </h4>
              <p>
                {t(
                  "Keep work in local storage. The next task starts from what’s already there.",
                )}
              </p>
            </div>
          </article>
          <article
            className={cx("feature-card")}
            aria-labelledby="computer-tasks-title"
          >
            <div
              className={cx("feature-visual")}
              role="img"
              aria-label={t(
                "Task preview scheduled for every Monday at nine in the morning",
              )}
            >
              <div className={cx("mini-window")}>
                <div className={cx("mini-bar")}>
                  <span className={cx("window-dots")} aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </span>
                  <span className={cx("address")}>{t("Tasks")}</span>
                </div>
                <div className={cx("task-content")}>
                  <p className={cx("task-title")}>
                    {t("Review overdue invoices")}
                  </p>
                  <div className={cx("week")}>
                    <span className={cx("week-day", "selected")}>
                      <span>{t("Mon")}</span>
                      <b>12</b>
                    </span>
                    <span className={cx("week-day")}>
                      <span>{t("Tue")}</span>
                      <b>13</b>
                    </span>
                    <span className={cx("week-day")}>
                      <span>{t("Wed")}</span>
                      <b>14</b>
                    </span>
                    <span className={cx("week-day")}>
                      <span>{t("Thu")}</span>
                      <b>15</b>
                    </span>
                    <span className={cx("week-day")}>
                      <span>{t("Fri")}</span>
                      <b>16</b>
                    </span>
                    <span className={cx("week-day")}>
                      <span>{t("Sat")}</span>
                      <b>17</b>
                    </span>
                    <span className={cx("week-day")}>
                      <span>{t("Sun")}</span>
                      <b>18</b>
                    </span>
                  </div>
                  <div className={cx("schedule-row")}>
                    <span className={cx("schedule-time")}>09:00</span>
                    <span className={cx("schedule-label")}>
                      {t("Every Monday · repeats")}
                    </span>
                    <span
                      className={cx("schedule-indicator")}
                      aria-hidden="true"
                    ></span>
                  </div>
                </div>
              </div>
            </div>
            <div className={cx("feature-copy")}>
              <h4 id="computer-tasks-title">
                <span className={cx("feature-number")} aria-hidden="true">
                  04
                </span>
                <span>{t("Work on a schedule")}</span>
              </h4>
              <p>
                {t("Set the time and let an agent handle the recurring task.")}
              </p>
            </div>
          </article>
        </div>
        <p className={cx("privacy")}>
          <span className={cx("privacy-icon")} aria-hidden="true"></span>
          <span>
            {t(
              "Personal and conversation files stay separate, with access scoped to the people involved.",
            )}
          </span>
        </p>
      </section>
    </div>
  );
}
