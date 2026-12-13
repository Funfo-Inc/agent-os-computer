import { DEFAULT_LOCALE, type Locale } from "@/lib/i18n/locales";

/**
 * The first message of a personal setup chat, sent as the person's own
 * (visible) words when the owner finishes the setup wizard. Anyone else gets
 * the same conversation by asking their Agent Manager in their own words.
 * Every Agent Manager carries the `personal-setup` skill
 * (apps/mastra-runtime/default-skills/personal-setup), which this request is
 * written to trigger. One variant per locale, kept in lockstep.
 */
export const PERSONAL_SETUP_KICKOFF: Record<Locale, string> = {
  en: "Help me set up Agent OS for my work.",
  ja: "私の仕事に合わせて Agent OS をセットアップして。",
  "zh-CN": "帮我根据我的工作设置 Agent OS。",
};

export function personalSetupKickoff(locale: Locale): string {
  return PERSONAL_SETUP_KICKOFF[locale] ?? PERSONAL_SETUP_KICKOFF[DEFAULT_LOCALE];
}
