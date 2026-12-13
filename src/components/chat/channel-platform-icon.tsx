import { Bird, Hash, Mail, MessageCircle, MessagesSquare, Phone, Users } from "lucide-react";
import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * Per-platform glyph for channel UI (hub Channels card, sidebar thread chip,
 * read-only channel banner). Lucide ships no brand icons, so these are
 * evocative stand-ins: the bird for Lark (a lark is a songbird), the hash
 * for Slack (channel symbol), a people glyph for Teams. Anything the UI
 * hasn't learned yet falls back to the generic chat bubbles.
 *
 * Prefer `ChannelPlatformLogo` wherever the mark is drawn at ~14 px or above —
 * these are the fallback for platforms we ship no brand asset for, and for the
 * sizes a raster logo turns to mush at.
 */
const PLATFORM_ICONS: Record<
  string,
  React.ComponentType<{ className?: string }>
> = {
  lark: Bird,
  slack: Hash,
  teams: Users,
  voice: Phone,
  imessage: MessageCircle,
  discord: MessagesSquare,
  wechat: MessageCircle,
  email: Mail,
};

/**
 * Official brand marks under /public/logo — unmodified, per vendor brand
 * guidelines, and the same files the settings Channels tab picks from. A
 * connected channel is a real external product, so its own mark reads better
 * (and is recognized faster) than a generic bird/hash.
 */
const PLATFORM_LOGOS: Record<string, string> = {
  lark: "/logo/lark.png",
  slack: "/logo/slack.jpg",
  line: "/logo/line.jpg",
  teams: "/logo/teams.png",
  voice: "/logo/phone.svg",
  // Drawn in-house in the Messages style (a white bubble on a green tile) so
  // it reads as iMessage at a glance. It is not Apple's icon artwork, which is
  // not licensed for third-party use.
  imessage: "/logo/imessage.svg",
  discord: "/logo/discord.svg",
  wechat: "/logo/wechat.svg",
  // AgentMail's own mark (their site's favicon, unmodified): this is the vendor
  // the operator connected. The public homepage shows a plain envelope instead.
  email: "/logo/agentmail.png",
};

export function ChannelPlatformIcon({
  platform,
  className,
}: {
  platform: string;
  className?: string;
}) {
  const Icon = PLATFORM_ICONS[platform] ?? MessagesSquare;
  return <Icon className={className} />;
}

/**
 * The platform's real logo, falling back to the lucide glyph for platforms we
 * ship no asset for (`web`, and anything added since). `className` carries the
 * size and applies to both branches, so a caller can also set a text colour
 * there for the fallback without affecting the image.
 */
export function ChannelPlatformLogo({
  platform,
  className,
}: {
  platform: string;
  className?: string;
}) {
  const src = PLATFORM_LOGOS[platform];
  if (!src) return <ChannelPlatformIcon platform={platform} className={className} />;
  return (
    <img // eslint-disable-line @next/next/no-img-element
      src={src}
      alt=""
      aria-hidden
      className={cn("rounded-[4px] object-cover", className)}
    />
  );
}
