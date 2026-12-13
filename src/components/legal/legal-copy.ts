import type { Locale } from "@/lib/i18n/locales";

/**
 * Shared shape and facts for the public legal pages, `/privacy` and `/terms`
 * (docs/legal-pages.md). Each document keeps one full variant per locale
 * (privacy-copy.ts, terms-copy.ts), like the seed prompts in AGENTS.md: edit
 * every locale in the same change. legal-copy.test.ts checks that the
 * sections, anchors, links and slots line up across the three.
 *
 * Text is plain prose with three small marks the page renders:
 *   [label](href)   a link: https://…, /privacy, /terms, or #section-id
 *   **words**       bold, for the lead-in of a list item
 *   {slot}          a fact from LEGAL_FACTS (email, address, representative,
 *                   effectiveDate), filled in at render time
 */

export type LegalBlock =
  | { kind: "p"; text: string }
  | { kind: "ul"; items: string[] }
  /** A sentence quoted as written; `lang` marks one quoted in another language (the English original). */
  | { kind: "quote"; text: string; lang?: Locale };

export type LegalSection = {
  /** The anchor. Pinned: reviewers' forms link to some of them (#data-deletion, #google-user-data). */
  id: string;
  heading: string;
  blocks: LegalBlock[];
};

export type LegalDocument = {
  title: string;
  /** Meta description and the line under the title. */
  description: string;
  sections: LegalSection[];
};

export type LegalDocumentKind = "privacy" | "terms";

export const LEGAL_PATHS: Record<LegalDocumentKind, string> = {
  privacy: "/privacy",
  terms: "/terms",
};

/**
 * The facts both documents print, as the owner gave them on 2026-11-10. Fill
 * them here once and every locale picks them up.
 * Any text revision also bumps LEGAL_VERSION in lib/auth/legal-agreement.ts,
 * including same-day revisions whose visible effective date stays the same.
 */
export const LEGAL_FACTS = {
  /** Where privacy requests, deletion requests and questions go. A person must read it. */
  contactEmail: "weichai.st@gmail.com",
  /** APPI Art. 32 asks for the representative's name. */
  representative: {
    en: "Hengyue Qiao",
    ja: "喬 恒越",
    "zh-CN": "喬 恒越（Hengyue Qiao）",
  } satisfies Record<Locale, string>,
  /** The day the current text takes effect. Change it when the text changes. */
  effectiveDate: {
    en: "December 4, 2026",
    ja: "2026年12月4日",
    "zh-CN": "2026年12月4日",
  } satisfies Record<Locale, string>,
  /** Head office, as the company page on the company's own site lists it. */
  address: {
    en: "4F Shijo Karasuma Central Building, 68-2 Tachiuri Nishimachi, Shimogyo-ku, Kyoto 600-8007, Japan",
    ja: "〒600-8007 京都府京都市下京区立売西町68番地2 四条烏丸セントラルビル4階",
    "zh-CN": "〒600-8007 日本京都府京都市下京区立売西町68番地2 四条烏丸セントラルビル4階",
  } satisfies Record<Locale, string>,
};

/**
 * The sentence the Google API Services User Data Policy asks for, verbatim.
 * The English page quotes it; the Japanese and Chinese pages quote their
 * translation and then this original.
 */
export const GOOGLE_LIMITED_USE_EN =
  "Agent OS's use and transfer to any other app of information received from Google APIs will adhere to the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements.";

/** The page frame around a document: navigation, labels, footer. */
export type LegalChrome = {
  documentTitle: Record<LegalDocumentKind, string>;
  contents: string;
  effective: string;
  language: string;
  home: string;
  originalEnglish: string;
  copyright: string;
};

export const LEGAL_CHROME: Record<Locale, LegalChrome> = {
  en: {
    documentTitle: { privacy: "Privacy Policy", terms: "Terms of Service" },
    contents: "Contents",
    effective: "Effective: {effectiveDate}",
    language: "Language",
    home: "Agent OS home",
    originalEnglish: "English original",
    copyright: "© 2026 Funfo Inc.",
  },
  ja: {
    documentTitle: { privacy: "プライバシーポリシー", terms: "利用規約" },
    contents: "目次",
    effective: "施行日：{effectiveDate}",
    language: "言語",
    home: "Agent OS ホーム",
    originalEnglish: "英語の原文",
    copyright: "© 2026 Funfo Inc.",
  },
  "zh-CN": {
    documentTitle: { privacy: "隐私政策", terms: "服务条款" },
    contents: "目录",
    effective: "生效日期：{effectiveDate}",
    language: "语言",
    home: "Agent OS 首页",
    originalEnglish: "英文原文",
    copyright: "© 2026 Funfo Inc.",
  },
};
