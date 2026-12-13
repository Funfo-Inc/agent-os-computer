"use client";

import { BrandMark } from "@/components/agent-art/agent-avatar";
import { ChannelPlatformLogo } from "@/components/chat/channel-platform-icon";
import { cn } from "@/lib/utils";

import { useLandingT } from "./locale";

type Channel = "agent-os" | "lark" | "line" | "slack" | "teams" | "discord" | "imessage" | "wechat" | "voice" | "email";

/** App channel marks, plus a local copy of the Messages icon. */
export function LandingChannelLogo({ platform, className }: { platform: Channel; className?: string }) {
  const classes = cn("size-6 shrink-0 rounded-[6px] object-contain", className);
  if (platform === "agent-os") return <BrandMark px={24} className={classes} />;
  // Visitors don't know the vendor behind an address: a plain envelope, in-house.
  if (platform === "email") {
    return (
      <img // eslint-disable-line @next/next/no-img-element
        src="/logo/email.svg"
        alt=""
        aria-hidden="true"
        width={64}
        height={64}
        className={classes}
      />
    );
  }
  if (platform === "imessage") {
    return (
      <img // eslint-disable-line @next/next/no-img-element
        src="/logo/messages.png"
        alt=""
        aria-hidden="true"
        width={64}
        height={64}
        className={classes}
      />
    );
  }
  return <ChannelPlatformLogo platform={platform} className={classes} />;
}

export function LandingChannelChips() {
  const t = useLandingT();
  const channels: { platform: Channel; label: string }[] = [
    { platform: "agent-os", label: "Agent OS" },
    { platform: "lark", label: "Lark / Feishu" },
    { platform: "line", label: "LINE" },
    { platform: "slack", label: "Slack" },
    { platform: "teams", label: "Microsoft Teams" },
    { platform: "discord", label: "Discord" },
    { platform: "imessage", label: "iMessage" },
    { platform: "wechat", label: "WeChat" },
    { platform: "voice", label: t("Phone calls") },
  ];
  return (
    <div className="lp-channel-chips mt-5 flex flex-wrap gap-2">
      {channels.map(({ platform, label }) => (
        <span key={platform} className="inline-flex items-center gap-2 rounded-full border border-border bg-background px-3.5 py-2 text-[13.5px] font-medium text-foreground/80">
          <span aria-hidden="true"><LandingChannelLogo platform={platform} /></span>
          {label}
        </span>
      ))}
    </div>
  );
}
