import type { Locale } from "@/lib/i18n/locales";
import { translate } from "@/lib/i18n/translate";
import { SPECIALIST_TEMPLATES } from "@/lib/specialists/templates";

export type LandingSpecialist = {
  slug: string;
  logo: string | null;
  names: Record<Locale, string>;
  descriptions: Record<Locale, string>;
  categories: Record<Locale, string>;
  areas: Record<Locale, string[]>;
};

const AREA_LABELS: Record<string, Record<Locale, string>> = {
  "HR / payroll": {
    "en": "HR & payroll",
    "ja": "人事・給与",
    "zh-CN": "人事与工资"
  },
  "Expenses": {
    "en": "Expenses",
    "ja": "経費",
    "zh-CN": "费用"
  },
  "Invoices": {
    "en": "Invoices",
    "ja": "請求書",
    "zh-CN": "发票"
  },
  "Attendance": {
    "en": "Attendance",
    "ja": "勤怠",
    "zh-CN": "考勤"
  },
  "Messenger": {
    "en": "Messaging",
    "ja": "メッセージ",
    "zh-CN": "消息"
  },
  "Sheets": {
    "en": "Spreadsheets",
    "ja": "スプレッドシート",
    "zh-CN": "电子表格"
  },
  "Mail": {
    "en": "Email",
    "ja": "メール",
    "zh-CN": "邮件"
  },
  "Slides": {
    "en": "Slides",
    "ja": "スライド",
    "zh-CN": "幻灯片"
  },
  "Contacts": {
    "en": "Contacts",
    "ja": "連絡先",
    "zh-CN": "联系人"
  },
  "Forms": {
    "en": "Forms",
    "ja": "フォーム",
    "zh-CN": "表单"
  },
  "xlsx": {
    "en": "Spreadsheets",
    "ja": "スプレッドシート",
    "zh-CN": "电子表格"
  },
  "docx": {
    "en": "Documents",
    "ja": "文書",
    "zh-CN": "文档"
  },
  "pptx": {
    "en": "Presentations",
    "ja": "プレゼンテーション",
    "zh-CN": "演示文稿"
  },
  "doc-to-markdown": {
    "en": "Document conversion",
    "ja": "文書の変換",
    "zh-CN": "文档转换"
  },
  "zengin": {
    "en": "Bank transfer files",
    "ja": "銀行振込ファイル",
    "zh-CN": "银行转账文件"
  },
  "Repositories": {
    "en": "Repositories",
    "ja": "リポジトリ",
    "zh-CN": "代码仓库"
  },
  "Issues": {
    "en": "Issues",
    "ja": "課題管理",
    "zh-CN": "问题管理"
  },
  "Pull requests": {
    "en": "Pull requests",
    "ja": "プルリクエスト",
    "zh-CN": "拉取请求"
  },
  "Code review": {
    "en": "Code review",
    "ja": "コードレビュー",
    "zh-CN": "代码审查"
  },
  "Git checkouts": {
    "en": "Code projects",
    "ja": "コードのプロジェクト",
    "zh-CN": "代码项目"
  },
  "deep-research": {
    "en": "Research reports",
    "ja": "調査レポート",
    "zh-CN": "研究报告"
  },
  "Workflows": {
    "en": "Workflows",
    "ja": "業務フロー",
    "zh-CN": "工作流程"
  },
  "Architecture": {
    "en": "Architecture",
    "ja": "システム構成",
    "zh-CN": "系统架构"
  },
  "Sequences": {
    "en": "Sequence diagrams",
    "ja": "シーケンス図",
    "zh-CN": "时序图"
  },
  "Data flows": {
    "en": "Data flows",
    "ja": "データの流れ",
    "zh-CN": "数据流"
  },
  "ERDs": {
    "en": "Database diagrams",
    "ja": "データベース構成図",
    "zh-CN": "数据库关系图"
  },
  "Timelines": {
    "en": "Timelines",
    "ja": "タイムライン",
    "zh-CN": "时间线"
  },
  "Migrations": {
    "en": "Migrations",
    "ja": "マイグレーション",
    "zh-CN": "数据库迁移"
  },
  "TypeScript types": {
    "en": "TypeScript types",
    "ja": "TypeScriptの型",
    "zh-CN": "TypeScript 类型"
  },
  "Deployments": {
    "en": "Deployments",
    "ja": "デプロイ",
    "zh-CN": "部署"
  },
  "Build logs": {
    "en": "Build logs",
    "ja": "ビルドログ",
    "zh-CN": "构建日志"
  },
  "Environment variables": {
    "en": "Environment variables",
    "ja": "環境変数",
    "zh-CN": "环境变量"
  },
  "Domains": {
    "en": "Domains",
    "ja": "ドメイン",
    "zh-CN": "域名"
  }
};

function areaLabel(locale: Locale, area: string) {
  return AREA_LABELS[area]?.[locale] ?? translate(locale, area);
}

/** Public copy only: prompts, tools, secrets and account configuration stay server-side. */
export const LANDING_SPECIALISTS: LandingSpecialist[] = SPECIALIST_TEMPLATES.map(({ slug, logo, copy, category, skills }) => ({
  slug,
  logo: logo ?? null,
  names: { en: copy.en.name, ja: copy.ja.name, "zh-CN": copy["zh-CN"].name },
  descriptions: { en: copy.en.description, ja: copy.ja.description, "zh-CN": copy["zh-CN"].description },
  categories: { en: category, ja: translate("ja", category), "zh-CN": translate("zh-CN", category) },
  areas: {
    en: (skills?.areas ?? []).map((area) => areaLabel("en", area)),
    ja: (skills?.areas ?? []).map((area) => areaLabel("ja", area)),
    "zh-CN": (skills?.areas ?? []).map((area) => areaLabel("zh-CN", area)),
  },
}));
