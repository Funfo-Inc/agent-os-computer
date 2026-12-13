"use client";

import { useId } from "react";
import { Check, FileText, Table2 } from "lucide-react";

import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import { LandingChannelChips, LandingChannelLogo } from "../channel-logos";
import { useLandingT } from "../locale";
import styles from "./channels.module.css";

const cx = (...names: string[]) => names.map((name) => styles[name]).join(" ");

/** Mori works inside the channels the team already uses. */
export function ChannelsAsset() {
  const t = useLandingT();
  const id = useId();
  const conversations = [
    {
      platform: "slack",
      name: "Slack",
      channel: "#ops",
      person: "Ken",
      request: t("Put our vendor costs into a comparison table."),
      answer: t("I’ve organized the costs by vendor, with monthly and yearly totals."),
      file: "vendor-costs.csv",
      meta: t("Cost comparison · CSV"),
      icon: Table2,
    },
    {
      platform: "lark",
      name: "Lark",
      channel: "#vendors",
      person: "Yui",
      request: t("Share the latest vendor report."),
      answer: t("Here’s the report, refreshed with this morning’s numbers."),
      file: "report.pdf",
      meta: t("Vendor review · PDF"),
      icon: FileText,
    },
    {
      platform: "teams",
      name: "Microsoft Teams",
      channel: t("Team group"),
      person: "Yui",
      request: t("Summarize what we need to discuss with the vendor tomorrow."),
      answer: t("I’ve put the agenda and questions into a short brief for the team."),
      file: "meeting-brief.md",
      meta: t("Meeting brief · Markdown"),
      icon: FileText,
    },
  ] as const;

  return (
    <div className={cx("container")}>
      <section className={cx("channels")} aria-labelledby={id + "-heading"}>
        <p className={cx("eyebrow")}>{t("Everywhere your team works")}</p>
        <h3 id={id + "-heading"}>{t("Your agent works where your team does.")}</h3>
        <p className={cx("intro")}>
          {t("Ask in Slack, Lark, Teams, or wherever your team talks. The same agent gets to work and delivers results right in the conversation.")}
        </p>

        <p className={cx("example-label")}>{t("Example conversations")}</p>
        <div className={cx("conversations")}>
          {conversations.map(({ platform, name, channel, person, request, answer, file, meta, icon: Icon }) => (
            <article key={platform} className={cx("channel")} data-platform={platform} aria-labelledby={id + "-" + platform}>
              <header className={cx("channel-header")}>
                <span className={cx("platform-mark")}><LandingChannelLogo platform={platform} className={cx("logo")} /></span>
                <div className={cx("channel-identity")}>
                  <h4 id={id + "-" + platform}>{name}</h4>
                  <span className={cx("channel-name")}>{channel}</span>
                </div>
                <span className={cx("member-mark")} aria-hidden="true"><AgentAvatar slug="mori" name="Mori" px={26} /></span>
              </header>

              <div className={cx("chat")}>
                <div className={cx("request")}>
                  <span className={cx("person")}>{person}</span>
                  <p><span className={cx("mention")}>@Mori</span> {request}</p>
                </div>

                <div className={cx("answer")}>
                  <AgentAvatar slug="mori" name={"Mori · " + t("Agent")} px={30} className={cx("agent")} />
                  <div className={cx("answer-body")}>
                    <div className={cx("speaker")}><strong>Mori</strong><span>{t("Agent")}</span></div>
                    <div className={cx("reply")}>
                      <p>{answer}</p>
                      <div className={cx("output")}>
                        <span className={cx("file-icon")}><Icon className={cx("icon")} aria-hidden="true" /></span>
                        <div className={cx("file-details")}>
                          <div className={cx("filename")}>{file}</div>
                          <div className={cx("file-meta")}>{meta}</div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className={cx("delivered")}>
                <Check size={14} aria-hidden="true" />
                {t("Delivered in this conversation")}
              </div>
            </article>
          ))}
        </div>

        <div className={cx("available-channels")}>
          <p>{t("Connect through your team’s channels")}</p>
          <LandingChannelChips />
        </div>
      </section>
    </div>
  );
}
