/**
 * The product's outward-facing name and punch line — the single source for
 * every surface a person sees before they are signed in: metadata / link
 * previews, and the transactional emails. In-app copy goes through i18n; the
 * punch line keeps one variant per locale here instead (metadata never renders
 * through `useT`), following the seed-copy pattern from AGENTS.md — edit every
 * locale together, `branding.test.ts` enforces parity.
 *
 * The logo counterpart lives in `@/components/agent-art/blob` (`BRAND_BADGE`,
 * the "OS" the brand mark wears) — change the name here and the badge there
 * together.
 */

import { normalizeLocale, type Locale } from "@/lib/i18n/locales";

/** Deliberately not localized: the product name is the same in every script. */
export const PRODUCT_NAME = "Agent OS";

/**
 * The public origin — canonical URLs, share cards, the sitemap. The Vercel
 * project answers on this domain; the preview/production split in
 * docs/environments.md does not change it.
 */
export const SITE_URL = "https://www.agent-os.sh";

/**
 * Agent OS turns a cloud computer into an agent computer for the team and
 * its AI agents. The team keeps its knowledge and results. English is
 * canonical; every locale carries the same positioning.
 */
export const PUNCH_LINE_EN =
  "Agent OS turns a cloud computer into an agent computer where your team and AI agents work together. Your team’s knowledge and results stay yours.";

export const PUNCH_LINE_COPY: Record<Locale, string> = {
  en: PUNCH_LINE_EN,
  ja: "Agent OSは、クラウドコンピューターを、人とAIエージェントがともに働くエージェントコンピューターに変えます。知識や成果は、チームの資産として残ります。",
  "zh-CN": "Agent OS 将云电脑变成团队与 AI 智能体共同工作的智能体电脑。知识与成果始终属于你们。",
};

/** The punch line in `locale`, defaulting like every other locale surface. */
export function punchLine(locale?: unknown): string {
  return PUNCH_LINE_COPY[normalizeLocale(locale)];
}
