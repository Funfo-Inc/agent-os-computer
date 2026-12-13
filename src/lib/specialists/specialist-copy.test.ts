import assert from "node:assert/strict";
import { test } from "node:test";

import {
  AGENT_PROFILE_HTML_MAX_BYTES,
  profileHtmlByteLength,
} from "@/lib/agents/profile-html";
import { GBP_AGENT_COPY } from "@/lib/api/runtime-tools-gbp-copy";
import { LARK_AGENT_COPY } from "@/lib/api/runtime-tools-lark-copy";
import { SUPPORTED_LOCALES, type Locale } from "@/lib/i18n/locales";

import {
  browserAgentCopy,
  BROWSER_AGENT_COPY,
  BROWSER_AGENT_INSTRUCTIONS_EN,
} from "./browser-copy";
import {
  GITHUB_AGENT_COPY,
  GITHUB_AGENT_INSTRUCTIONS_EN,
  githubAgentCopy,
} from "./github-copy";
import {
  GOOGLE_ADS_AGENT_COPY,
  GOOGLE_ADS_AGENT_INSTRUCTIONS_EN,
  googleAdsAgentCopy,
} from "./google-ads-copy";
import {
  GOOGLE_ANALYTICS_AGENT_COPY,
  GOOGLE_ANALYTICS_AGENT_INSTRUCTIONS_EN,
  googleAnalyticsAgentCopy,
} from "./google-analytics-copy";
import { X_AGENT_COPY, X_AGENT_INSTRUCTIONS_EN, xAgentCopy } from "./x-copy";
import { FACEBOOK_AGENT_COPY, FACEBOOK_AGENT_INSTRUCTIONS_EN, facebookAgentCopy } from "./facebook-copy";
import { INSTAGRAM_AGENT_COPY, INSTAGRAM_AGENT_INSTRUCTIONS_EN, instagramAgentCopy } from "./instagram-copy";
import { META_ADS_AGENT_COPY, META_ADS_AGENT_INSTRUCTIONS_EN, metaAdsAgentCopy } from "./meta-ads-copy";
import {
  LINKEDIN_AGENT_COPY,
  LINKEDIN_AGENT_INSTRUCTIONS_EN,
  linkedinAgentCopy,
} from "./linkedin-copy";
import {
  YOUTUBE_AGENT_COPY,
  YOUTUBE_AGENT_INSTRUCTIONS_EN,
  youtubeAgentCopy,
} from "./youtube-copy";
import {
  TIKTOK_AGENT_COPY,
  TIKTOK_AGENT_INSTRUCTIONS_EN,
  tiktokAgentCopy,
} from "./tiktok-copy";
import { NOTE_AGENT_COPY, NOTE_AGENT_INSTRUCTIONS_EN, noteAgentCopy } from "./note-copy";
import {
  GWS_AGENT_COPY,
  GWS_AGENT_INSTRUCTIONS_EN,
  gwsAgentCopy,
} from "./gws-copy";
import {
  CLAUDE_CODE_AGENT_COPY,
  CLAUDE_CODE_AGENT_INSTRUCTIONS_EN,
  claudeCodeAgentCopy,
} from "./claude-code-copy";
import { CODEX_AGENT_COPY, CODEX_AGENT_INSTRUCTIONS_EN, codexAgentCopy } from "./codex-copy";
import {
  LINE_AGENT_COPY,
  LINE_AGENT_INSTRUCTIONS_EN,
  lineAgentCopy,
} from "./line-copy";
import {
  officeAgentCopy,
  OFFICE_AGENT_COPY,
  OFFICE_AGENT_INSTRUCTIONS_EN,
} from "./office-copy";
import {
  freeeAgentCopy,
  FREEE_AGENT_COPY,
  FREEE_AGENT_INSTRUCTIONS_EN,
} from "./freee-copy";
import {
  moneyforwardAgentCopy,
  MONEYFORWARD_AGENT_COPY,
  MONEYFORWARD_AGENT_INSTRUCTIONS_EN,
} from "./moneyforward-copy";
import {
  exaResearchAgentCopy,
  EXA_RESEARCH_AGENT_COPY,
  EXA_RESEARCH_AGENT_INSTRUCTIONS_EN,
} from "./exa-research-copy";
import {
  imageGenAgentCopy,
  IMAGE_GEN_AGENT_COPY,
  IMAGE_GEN_AGENT_INSTRUCTIONS_EN,
} from "./image-gen-copy";
import {
  videoGenAgentCopy,
  VIDEO_GEN_AGENT_COPY,
  VIDEO_GEN_AGENT_INSTRUCTIONS_EN,
} from "./video-gen-copy";
import {
  diagramAgentCopy,
  DIAGRAM_AGENT_COPY,
  DIAGRAM_AGENT_INSTRUCTIONS_EN,
} from "./diagram-copy";
import {
  meetingMinutesAgentCopy,
  MEETING_MINUTES_AGENT_COPY,
  MEETING_MINUTES_AGENT_INSTRUCTIONS_EN,
} from "./meeting-minutes-copy";
import { voiceAgentCopy, VOICE_AGENT_COPY, VOICE_AGENT_INSTRUCTIONS_EN } from "./voice-copy";
import {
  googleCalendarDocsAgentCopy,
  GOOGLE_CALENDAR_DOCS_AGENT_COPY,
  GOOGLE_CALENDAR_DOCS_AGENT_INSTRUCTIONS_EN,
} from "./google-calendar-docs-copy";
import {
  screenshotLibrarianAgentCopy,
  SCREENSHOT_LIBRARIAN_AGENT_COPY,
  SCREENSHOT_LIBRARIAN_AGENT_INSTRUCTIONS_EN,
} from "./screenshot-librarian-copy";
import {
  sentryAgentCopy,
  SENTRY_AGENT_COPY,
  SENTRY_AGENT_INSTRUCTIONS_EN,
} from "./sentry-copy";
import {
  zapierAgentCopy,
  ZAPIER_AGENT_COPY,
  ZAPIER_AGENT_INSTRUCTIONS_EN,
} from "./zapier-copy";
import {
  zenginAgentCopy,
  ZENGIN_AGENT_COPY,
  ZENGIN_AGENT_INSTRUCTIONS_EN,
} from "./zengin-copy";
import {
  demoAgentCopy,
  DEMO_AGENT_COPY,
  DEMO_AGENT_INSTRUCTIONS_EN,
} from "./demo-copy";
import {
  salesforceAgentCopy,
  SALESFORCE_AGENT_COPY,
  SALESFORCE_AGENT_INSTRUCTIONS_EN,
} from "./salesforce-copy";
import { AWS_AGENT_COPY, AWS_AGENT_INSTRUCTIONS_EN, awsAgentCopy } from "./aws-copy";
import {
  SUPABASE_AGENT_COPY,
  SUPABASE_AGENT_INSTRUCTIONS_EN,
  supabaseAgentCopy,
} from "./supabase-copy";
import { VERCEL_AGENT_COPY, VERCEL_AGENT_INSTRUCTIONS_EN, vercelAgentCopy } from "./vercel-copy";
import { LANDING_PAGE_COPY, LANDING_PAGE_INSTRUCTIONS_EN, landingPageCopy } from "./landing-page-copy";
import {
  RECEPTIONIST_AGENT_COPY,
  RECEPTIONIST_AGENT_INSTRUCTIONS_EN,
  receptionistAgentCopy,
} from "./receptionist-copy";
import type { SpecialistCopy } from "./types";

// Guards locale parity for the managed specialist agents' seed copy, the same
// way runtime-tools-lark-copy.test.ts guards the Lark agent (see AGENTS.md →
// "Localized default-agent seed prompts"). Catches the "edited English, forgot
// ja/zh" mistake without asserting on translated prose.

import { VISIBILITY_COPY, VISIBILITY_INSTRUCTIONS_EN, visibilityAgentCopy } from "./ai-visibility-copy";

const LOCALES = SUPPORTED_LOCALES as readonly Locale[];

function blockCount(text: string): number {
  return text.split(/\n\n+/).length;
}

// Backtick-wrapped identifiers (tool ids, scope names, URLs) must be verbatim in
// every locale. Comparing the multiset catches one translated/dropped/renamed.
function codeTokens(text: string): string[] {
  return [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1]!).sort();
}

const CASES: {
  id: string;
  copy: Record<Locale, SpecialistCopy>;
  canonicalEn: string;
  resolve: (locale: Locale) => SpecialistCopy;
  productName: RegExp;
}[] = [
  {
    id: "freee",
    copy: FREEE_AGENT_COPY,
    canonicalEn: FREEE_AGENT_INSTRUCTIONS_EN,
    resolve: freeeAgentCopy,
    productName: /freee/,
  },
  {
    id: "moneyforward",
    copy: MONEYFORWARD_AGENT_COPY,
    canonicalEn: MONEYFORWARD_AGENT_INSTRUCTIONS_EN,
    resolve: moneyforwardAgentCopy,
    productName: /Money Forward|マネーフォワード/,
  },
  {
    id: "zapier",
    copy: ZAPIER_AGENT_COPY,
    canonicalEn: ZAPIER_AGENT_INSTRUCTIONS_EN,
    resolve: zapierAgentCopy,
    productName: /Zapier/,
  },
  {
    id: "browser",
    copy: BROWSER_AGENT_COPY,
    canonicalEn: BROWSER_AGENT_INSTRUCTIONS_EN,
    resolve: browserAgentCopy,
    productName: /Browser/,
  },
  {
    id: "gws",
    copy: GWS_AGENT_COPY,
    canonicalEn: GWS_AGENT_INSTRUCTIONS_EN,
    resolve: gwsAgentCopy,
    productName: /Google Workspace/,
  },
  {
    id: "google-calendar-docs",
    copy: GOOGLE_CALENDAR_DOCS_AGENT_COPY,
    canonicalEn: GOOGLE_CALENDAR_DOCS_AGENT_INSTRUCTIONS_EN,
    resolve: googleCalendarDocsAgentCopy,
    productName: /^Google (Calendar|カレンダー|日历)/,
  },
  {
    id: "github",
    copy: GITHUB_AGENT_COPY,
    canonicalEn: GITHUB_AGENT_INSTRUCTIONS_EN,
    resolve: githubAgentCopy,
    productName: /GitHub/,
  },
  {
    id: "ai-visibility",
    copy: VISIBILITY_COPY,
    canonicalEn: VISIBILITY_INSTRUCTIONS_EN,
    resolve: visibilityAgentCopy,
    productName: /AI Visibility|AI検索分析|AI 搜索分析/,
  },
  {
    id: "sentry",
    copy: SENTRY_AGENT_COPY,
    canonicalEn: SENTRY_AGENT_INSTRUCTIONS_EN,
    resolve: sentryAgentCopy,
    productName: /Sentry/,
  },
  {
    id: "line",
    copy: LINE_AGENT_COPY,
    canonicalEn: LINE_AGENT_INSTRUCTIONS_EN,
    resolve: lineAgentCopy,
    productName: /LINE/,
  },
  {
    id: "claude-code",
    copy: CLAUDE_CODE_AGENT_COPY,
    canonicalEn: CLAUDE_CODE_AGENT_INSTRUCTIONS_EN,
    resolve: claudeCodeAgentCopy,
    productName: /Claude Code/,
  },
  {
    id: "codex",
    copy: CODEX_AGENT_COPY,
    canonicalEn: CODEX_AGENT_INSTRUCTIONS_EN,
    resolve: codexAgentCopy,
    productName: /Codex/,
  },
  {
    id: "office",
    copy: OFFICE_AGENT_COPY,
    canonicalEn: OFFICE_AGENT_INSTRUCTIONS_EN,
    resolve: officeAgentCopy,
    productName: /Office/,
  },
  {
    id: "zengin",
    copy: ZENGIN_AGENT_COPY,
    canonicalEn: ZENGIN_AGENT_INSTRUCTIONS_EN,
    resolve: zenginAgentCopy,
    productName: /Zengin|全銀|全银/,
  },
  {
    id: "exa-research",
    copy: EXA_RESEARCH_AGENT_COPY,
    canonicalEn: EXA_RESEARCH_AGENT_INSTRUCTIONS_EN,
    resolve: exaResearchAgentCopy,
    // Named for the job, not the search provider: the key is Exa's, the work is
    // research, and the name is what a teammate scans the roster for.
    productName: /Research|リサーチ|研究/,
  },
  {
    id: "image-gen",
    copy: IMAGE_GEN_AGENT_COPY,
    canonicalEn: IMAGE_GEN_AGENT_INSTRUCTIONS_EN,
    resolve: imageGenAgentCopy,
    // Job-named: the deliverable is an IMAGE, whichever model makes it, so the
    // token that must survive is the job word — "Image" / 画像 / 图像.
    productName: /Image|画像|图像/,
  },
  {
    id: "receptionist",
    copy: RECEPTIONIST_AGENT_COPY,
    canonicalEn: RECEPTIONIST_AGENT_INSTRUCTIONS_EN,
    resolve: receptionistAgentCopy,
    // Job-named: the job is answering the phone, whatever number it is on —
    // "Receptionist" / 受付 / 前台.
    productName: /Receptionist|受付|前台/,
  },
  {
    id: "video-gen",
    copy: VIDEO_GEN_AGENT_COPY,
    canonicalEn: VIDEO_GEN_AGENT_INSTRUCTIONS_EN,
    resolve: videoGenAgentCopy,
    // Job-named like image-gen: the deliverable is a VIDEO, whichever model
    // shoots it — "Video" / 動画 / 视频. (Demo Video Mia's name carries the
    // same words, but each case only checks its own copy.)
    productName: /Video|動画|视频/,
  },
  {
    id: "diagram",
    copy: DIAGRAM_AGENT_COPY,
    canonicalEn: DIAGRAM_AGENT_INSTRUCTIONS_EN,
    resolve: diagramAgentCopy,
    // Job-named: the deliverable is a DIAGRAM, whatever renders it — "Diagram"
    // / 図解 / 图解.
    productName: /Diagram|図解|图解/,
  },
  {
    id: "meeting-minutes",
    copy: MEETING_MINUTES_AGENT_COPY,
    canonicalEn: MEETING_MINUTES_AGENT_INSTRUCTIONS_EN,
    resolve: meetingMinutesAgentCopy,
    // Job-named: the deliverable is the MINUTES — "Meeting Minutes" / 議事録 /
    // 会议纪要.
    productName: /Meeting Minutes|議事録|会议纪要/,
  },
  {
    id: "voice",
    copy: VOICE_AGENT_COPY,
    canonicalEn: VOICE_AGENT_INSTRUCTIONS_EN,
    resolve: voiceAgentCopy,
    // Job-named: the deliverable is a VOICE recording, whatever it's for —
    // "Voice" / 音声 / 配音.
    productName: /Voice|音声|配音/,
  },
  {
    id: "screenshot-librarian",
    copy: SCREENSHOT_LIBRARIAN_AGENT_COPY,
    canonicalEn: SCREENSHOT_LIBRARIAN_AGENT_INSTRUCTIONS_EN,
    resolve: screenshotLibrarianAgentCopy,
    // Job-named like the others now that every specialist has a persona: the
    // token that must survive is the JOB (screenshots), and the persona is
    // locale-native like everyone else's (Bob / しおり / 小书 — see the
    // persona test below).
    productName: /Screenshot|スクリーンショット|截图/,
  },
  {
    id: "demo",
    copy: DEMO_AGENT_COPY,
    canonicalEn: DEMO_AGENT_INSTRUCTIONS_EN,
    resolve: demoAgentCopy,
    // Job-named like exa-research (there is no product behind it), so the
    // token differs per locale: "Demo Video" / デモ動画 / 演示视频. The word
    // that must survive translation is the deliverable — a VIDEO, not a
    // script someone else has to voice.
    productName: /Demo Video|デモ動画|演示视频/,
  },
  {
    id: "salesforce",
    copy: SALESFORCE_AGENT_COPY,
    canonicalEn: SALESFORCE_AGENT_INSTRUCTIONS_EN,
    resolve: salesforceAgentCopy,
    productName: /Salesforce/,
  },
  {
    id: "aws",
    copy: AWS_AGENT_COPY,
    canonicalEn: AWS_AGENT_INSTRUCTIONS_EN,
    resolve: awsAgentCopy,
    productName: /AWS/,
  },
  {
    id: "supabase",
    copy: SUPABASE_AGENT_COPY,
    canonicalEn: SUPABASE_AGENT_INSTRUCTIONS_EN,
    resolve: supabaseAgentCopy,
    productName: /Supabase/,
  },
  {
    id: "landing-page",
    copy: LANDING_PAGE_COPY,
    canonicalEn: LANDING_PAGE_INSTRUCTIONS_EN,
    resolve: landingPageCopy,
    productName: /Landing Page|ランディングページ|落地页/,
  },
  {
    id: "vercel",
    copy: VERCEL_AGENT_COPY,
    canonicalEn: VERCEL_AGENT_INSTRUCTIONS_EN,
    resolve: vercelAgentCopy,
    productName: /Vercel/,
  },
  {
    id: "google-ads",
    copy: GOOGLE_ADS_AGENT_COPY,
    canonicalEn: GOOGLE_ADS_AGENT_INSTRUCTIONS_EN,
    resolve: googleAdsAgentCopy,
    // Google's own Japanese brand is "Google 広告"; en and zh-CN keep the
    // English product name.
    productName: /Google Ads|Google 広告/,
  },
  {
    id: "google-analytics",
    copy: GOOGLE_ANALYTICS_AGENT_COPY,
    canonicalEn: GOOGLE_ANALYTICS_AGENT_INSTRUCTIONS_EN,
    resolve: googleAnalyticsAgentCopy,
    // Google's own Japanese brand is "Google アナリティクス"; en and zh-CN keep
    // the English product name. "Search Console" is the same everywhere.
    productName: /Google Analytics|Google アナリティクス/,
  },
  {
    id: "x",
    copy: X_AGENT_COPY,
    canonicalEn: X_AGENT_INSTRUCTIONS_EN,
    resolve: xAgentCopy,
    productName: /^X /,
  },
  {
    id: "facebook",
    copy: FACEBOOK_AGENT_COPY,
    canonicalEn: FACEBOOK_AGENT_INSTRUCTIONS_EN,
    resolve: facebookAgentCopy,
    productName: /^Facebook /,
  },
  {
    id: "instagram",
    copy: INSTAGRAM_AGENT_COPY,
    canonicalEn: INSTAGRAM_AGENT_INSTRUCTIONS_EN,
    resolve: instagramAgentCopy,
    productName: /^Instagram /,
  },
  {
    id: "meta-ads",
    copy: META_ADS_AGENT_COPY,
    canonicalEn: META_ADS_AGENT_INSTRUCTIONS_EN,
    resolve: metaAdsAgentCopy,
    // Meta's own name for the product in each language: "Meta Ads" /
    // "Meta 広告" / "Meta 广告".
    productName: /^Meta (?:Ads|広告|广告) /,
  },
  {
    id: "linkedin",
    copy: LINKEDIN_AGENT_COPY,
    canonicalEn: LINKEDIN_AGENT_INSTRUCTIONS_EN,
    resolve: linkedinAgentCopy,
    productName: /^LinkedIn /,
  },
  {
    id: "youtube",
    copy: YOUTUBE_AGENT_COPY,
    canonicalEn: YOUTUBE_AGENT_INSTRUCTIONS_EN,
    resolve: youtubeAgentCopy,
    productName: /^YouTube /,
  },
  {
    id: "tiktok",
    copy: TIKTOK_AGENT_COPY,
    canonicalEn: TIKTOK_AGENT_INSTRUCTIONS_EN,
    resolve: tiktokAgentCopy,
    productName: /^TikTok /,
  },
  {
    id: "note",
    copy: NOTE_AGENT_COPY,
    canonicalEn: NOTE_AGENT_INSTRUCTIONS_EN,
    resolve: noteAgentCopy,
    productName: /^note /,
  },
];

for (const c of CASES) {
  test(`${c.id}: English copy matches the exported canonical instructions`, () => {
    assert.equal(c.resolve("en").instructions, c.canonicalEn);
  });

  test(`${c.id}: every locale has non-empty name, description, and instructions`, () => {
    for (const locale of LOCALES) {
      const copy = c.copy[locale];
      assert.ok(copy, `${locale}: copy entry must exist`);
      assert.ok(copy.name.trim().length > 0, `${locale}: name must not be empty`);
      assert.ok(copy.description.trim().length > 0, `${locale}: description must not be empty`);
      assert.ok(copy.instructions.trim().length > 0, `${locale}: instructions must not be empty`);
    }
  });

  test(`${c.id}: ja/zh instructions are actually translated (differ from en)`, () => {
    const en = c.copy.en.instructions;
    for (const locale of LOCALES) {
      if (locale === "en") continue;
      assert.notEqual(
        c.copy[locale].instructions,
        en,
        `${locale}: instructions look untranslated (identical to en)`,
      );
    }
  });

  test(`${c.id}: instructions have the same block count in every locale`, () => {
    const expected = blockCount(c.copy.en.instructions);
    for (const locale of LOCALES) {
      assert.equal(
        blockCount(c.copy[locale].instructions),
        expected,
        `${locale}: instructions have a different paragraph-block count than en`,
      );
    }
  });

  test(`${c.id}: instructions use identical code identifiers in every locale`, () => {
    const expected = codeTokens(c.copy.en.instructions);
    for (const locale of LOCALES) {
      assert.deepEqual(
        codeTokens(c.copy[locale].instructions),
        expected,
        `${locale}: backtick-wrapped identifiers differ from en — keep tool ids and URLs verbatim`,
      );
    }
  });

  test(`${c.id}: the product name stays consistent in every locale's display name`, () => {
    for (const locale of LOCALES) {
      assert.match(
        c.copy[locale].name,
        c.productName,
        `${locale}: agent name must keep its product name`,
      );
    }
  });

  test(`${c.id}: copy resolver falls back to the default locale for unknown input`, () => {
    assert.equal(c.resolve("xx" as Locale).instructions, c.copy.ja.instructions);
  });

  // Template-shipped agent profiles (SpecialistCopy.profileHtml) are optional,
  // but follow the same parity rule as the rest of the copy: either every
  // locale ships one, or none do — and a shipped profile must be non-empty,
  // self-contained (no external resources sneak past the render CSP anyway),
  // and within the 64 KB write cap.
  test(`${c.id}: profileHtml is locale-consistent and within the 64 KB cap when present`, () => {
    const withProfile = LOCALES.filter(
      (locale) => typeof c.copy[locale].profileHtml === "string",
    );
    assert.ok(
      withProfile.length === 0 || withProfile.length === LOCALES.length,
      `profileHtml must be shipped for every locale or none (present in: ${withProfile.join(", ") || "none"})`,
    );
    for (const locale of withProfile) {
      const profile = c.copy[locale].profileHtml!;
      assert.ok(profile.trim().length > 0, `${locale}: profileHtml must not be empty`);
      assert.ok(
        profileHtmlByteLength(profile) <= AGENT_PROFILE_HTML_MAX_BYTES,
        `${locale}: profileHtml exceeds the ${AGENT_PROFILE_HTML_MAX_BYTES}-byte cap`,
      );
    }
  });
}

// --- personas ------------------------------------------------------------------
//
// Every specialist is named `<job> <persona>` (docs/specialists.md → "Naming"):
// the persona is ONE given name in every locale (only the job word
// localizes), written in the script of the service's home — hiragana for a
// Japanese service (freee ふみ), Latin for everything else (Office Nina) —
// and unique across the roster, so no two specialists on one team share a
// first name. The Lark and Google Business Profile copies live outside CASES
// but are part of the roster.

const PERSONA = /^(?:[A-Z][a-z]+|[ぁ-ゖー]+)$/;

const ROSTER_COPIES: Record<string, Record<Locale, { name: string }>> = {
  ...Object.fromEntries(CASES.map((c) => [c.id, c.copy])),
  lark: LARK_AGENT_COPY,
  reviews: GBP_AGENT_COPY,
};

test("every specialist carries one persona in every locale, unique across the roster", () => {
  const seen = new Map<string, string>();
  for (const [id, copy] of Object.entries(ROSTER_COPIES)) {
    const personas = new Set(
      LOCALES.map((locale) => {
        const name = copy[locale].name;
        assert.ok(name.includes(" "), `${id}: ${JSON.stringify(name)} has no job word before the persona`);
        return name.split(" ").at(-1) ?? "";
      }),
    );
    assert.equal(personas.size, 1, `${id}: the persona differs between locales: ${[...personas].join(", ")}`);
    const persona = [...personas][0]!;
    assert.match(persona, PERSONA, `${id}: ${persona} is neither a Latin nor a Japanese given name`);
    assert.ok(!seen.has(persona), `${id} and ${seen.get(persona)} share the persona ${persona}`);
    seen.set(persona, id);
  }
});
