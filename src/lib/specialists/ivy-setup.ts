import type { DashboardSetupOptions } from "./types";

export const IVY_PLAN_STEPS = [
  {
    id: "brand",
    title: { en: "Brand and website", ja: "ブランドと公式サイト", "zh-CN": "品牌与官网" },
    hint: {
      en: "Give Ivy your brand name, alternate spellings, and official domains.",
      ja: "ブランド名、別名・表記ゆれ、公式サイトのドメインを伝えます。",
      "zh-CN": "提供品牌名称、别名或其他拼写，以及官网域名。",
    },
  },
  {
    id: "competitors",
    title: { en: "Competitors to compare", ja: "比較する競合", "zh-CN": "要对比的竞品" },
    hint: {
      en: "Name competitors and their websites, or start with just your brand.",
      ja: "競合名と公式サイトを伝えます。自社ブランドだけでも始められます。",
      "zh-CN": "列出竞品及其官网，也可以先只跟踪自家品牌。",
    },
  },
  {
    id: "questions",
    title: { en: "Search questions", ja: "検索で使う質問", "zh-CN": "要跟踪的搜索问题" },
    hint: {
      en: "Choose the exact questions buyers ask and which matter most.",
      ja: "購入を検討する人が検索で使う質問を、その文面と優先度まで決めます。",
      "zh-CN": "确定买家会问哪些问题，保留原文，并指出哪些最重要。",
    },
  },
  {
    id: "market",
    title: { en: "Market and language", ja: "対象市場と言語", "zh-CN": "目标市场和语言" },
    hint: {
      en: "Pick the country or region and the language of the answers.",
      ja: "調べる国・地域と回答の言語を選びます。",
      "zh-CN": "选择要监测的国家或地区，以及回答的语言。",
    },
  },
  {
    id: "plan",
    title: { en: "Measurement plan", ja: "計測プラン", "zh-CN": "监测方案" },
    hint: {
      en: "Agree on the AI search engines, repeats per question, sample count, and Project.",
      ja: "AI検索サービス、質問ごとの計測回数、合計件数、保存先のプロジェクトを確認します。",
      "zh-CN": "确认 AI 搜索平台、每题重复次数、总采样数，以及保存结果的项目。",
    },
  },
] as const;

export const IVY_DASHBOARD_SETUP = {
  namespacePrefix: "ivy",
  steps: IVY_PLAN_STEPS,
  heading: "Tracking setup",
  dashboardTitle: "Tracking dashboard",
  dashboardHint: "Your Project Manager creates the dashboard and tables for questions, results, and drafts.",
  note: "Paid measurements start only after you approve the sample count.",
} satisfies DashboardSetupOptions;
