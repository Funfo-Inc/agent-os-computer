"use client";

import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import { useLandingT } from "../locale";
import styles from "./team.module.css";

const cx = (...names: string[]) => names.map((name) => styles[name]).join(" ");

/** A shared conversation with callouts for access, context and message attribution. */
export function TeamAsset() {
  const t = useLandingT();
  return (
    <div className={cx("team")}>
      <section className={cx("product")} aria-labelledby="thread-title">
        <p className={cx("eyebrow")}>{t("Shared threads")}</p>
        <h3 id="thread-title">{t("People and agents, in the same thread.")}</h3>
        <p className={cx("intro")}>
          {t(
            "Invite a teammate to share the conversation so far and pick up where you left off with the same agent.",
          )}
        </p>
        <div className={cx("thread-window")}>
          <div className={cx("thread-header")}>
            <AgentAvatar
              slug="mori"
              name={`Mori · ${t("Agent")}`}
              px={32}
              className={cx("agent-avatar")}
            />
            <div className={cx("thread-identity")}>
              <strong className={cx("agent-name")}>Mori</strong>
              <span className={cx("thread-topic")}>
                {t("Vendor consolidation quotes")}
              </span>
            </div>
          </div>
          <div className={cx("thread-body")}>
            <div
              className={cx("chat")}
              role="group"
              aria-label={t("Shared conversation example")}
            >
              <div className={cx("user-question")}>
                @Mori <span>{t("Compare the three vendor quotes.")}</span>
              </div>
              <div className={cx("message")}>
                <AgentAvatar
                  slug="mori"
                  name={`Mori · ${t("Agent")}`}
                  px={28}
                  className={cx("agent-avatar")}
                />
                <div className={cx("message-body")}>
                  <div className={cx("bubble")}>
                    {t(
                      "Northwind costs the least — a difference of $8,400 a year.",
                    )}
                  </div>
                </div>
              </div>
              <div className={cx("joined")}>{t("ken joined this thread")}</div>
              <div className={cx("message")}>
                <span className={cx("avatar", "ken")} aria-label="ken">
                  K
                </span>
                <div className={cx("message-body")}>
                  <div className={cx("identity-marker")}>
                    <span className={cx("speaker")}>ken</span>
                    <span className={cx("callout")}>
                      <span className={cx("callout-number")}>3</span>
                      <span>{t("See who said what")}</span>
                    </span>
                  </div>
                  <div className={cx("bubble")}>
                    {t("What is the cancellation notice period?")}
                  </div>
                </div>
              </div>
              <div className={cx("message")}>
                <AgentAvatar
                  slug="mori"
                  name={`Mori · ${t("Agent")}`}
                  px={28}
                  className={cx("agent-avatar")}
                />
                <div className={cx("message-body")}>
                  <div className={cx("bubble")}>
                    {t(
                      "I’ll check the cancellation terms in the three contracts we just compared.",
                    )}
                  </div>
                  <div className={cx("callout", "up")}>
                    <span className={cx("callout-number")}>2</span>
                    <span>{t("Same agent. Shared context.")}</span>
                  </div>
                </div>
              </div>
              <div className={cx("composer")} aria-hidden="true">
                <span className={cx("plus")}>＋</span>
                <span>{t("Message Mori…")}</span>
                <span className={cx("send")}>↑</span>
              </div>
            </div>
            <aside
              className={cx("access")}
              aria-label={t("Thread access example")}
            >
              <div className={cx("callout", "down")}>
                <span className={cx("callout-number")}>1</span>
                <span>{t("Choose who can join")}</span>
              </div>
              <h4 className={cx("access-heading")}>{t("Access")}</h4>
              <p className={cx("access-intro")}>
                {t(
                  "Added members can read this thread and chat with the agent.",
                )}
              </p>
              <div className={cx("search")} aria-hidden="true">
                <span className={cx("search-icon")}></span>
                <span>{t("Search members")}</span>
              </div>
              <div className={cx("member")}>
                <span className={cx("avatar")} aria-hidden="true">
                  W
                </span>
                <span className={cx("member-name")}>Wei</span>
                <span className={cx("badge")}>{t("Owner")}</span>
              </div>
              <div className={cx("member")}>
                <span className={cx("avatar", "ken")} aria-hidden="true">
                  K
                </span>
                <span className={cx("member-name")}>ken</span>
                <span className={cx("badge", "shared")}>{t("Shared")}</span>
              </div>
              <p className={cx("access-footer")}>
                {t("The creator remains the owner.")}
              </p>
            </aside>
          </div>
        </div>
      </section>
    </div>
  );
}
