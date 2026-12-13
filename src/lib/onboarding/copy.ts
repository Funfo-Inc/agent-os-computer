import type { Locale } from "@/lib/i18n/locales";
import { ONBOARDING_APP_PATH, ONBOARDING_PAGE_PATH } from "./types";

// The group's automatic welcome is not here: it names the member's own two
// managers as mention tokens, so `groupWelcomeBody` renders it per member.
export type OnboardingCopy = {
  groupName: string;
  groupPurpose: string;
  projectName: string;
  projectDescription: string;
  introTitle: string;
  introBody: string;
  tableTitle: string;
  item: string;
  quantity: string;
  unitCost: string;
  amount: string;
  total: string;
  appTitle: string;
  waiting: string;
  caption: string;
  rows: readonly string[];
};

export const ONBOARDING_COPY: Record<Locale, OnboardingCopy> = {
  en: {
    groupName: "Your welcome group",
    groupPurpose:
      "Your private starting place with your Agent Manager and Project Manager.",
    projectName: "My first event budget",
    projectDescription:
      "Plan a small team event with a live budget, a project page, and an Excel workbook.",
    introTitle: "Plan your first event",
    introBody:
      "# Your first event budget\n\nThis is your own editable project. Your Project Manager can help organize it; your Agent Manager can read it to help you find the right specialist.\n\n## Set the budget\n\nChange an item, quantity, or unit cost in the Table. All amounts are in USD.\n\n[Event budget](table:{{tableId}})\n\n## See it live\n\nThis dashboard reads the same Table. Its total changes when you edit the budget.\n\n[Budget overview](html:{{appPath}}?table={{tableId}})\n\n## Make an Excel workbook\n\nAdd Office Nina from the talent pool, then ask her to create an Excel workbook using this project’s current budget. The workbook should include a Budget sheet, a Summary sheet, formulas, and cached totals. Save the finished file to your Drive. You can also open a direct message with either manager whenever you need help.",
    tableTitle: "Event budget",
    item: "Item",
    quantity: "Quantity",
    unitCost: "Unit cost (USD)",
    amount: "Amount (USD)",
    total: "Total (USD)",
    appTitle: "Budget overview",
    waiting: "Waiting for the budget Table…",
    caption: "Live data from your project Table · USD",
    rows: ["Venue", "Refreshments", "Materials"],
  },
  ja: {
    groupName: "はじめてのグループ",
    groupPurpose:
      "あなたとエージェントマネージャー、プロジェクトマネージャーだけのスタート地点です。",
    projectName: "はじめてのイベント予算",
    projectDescription:
      "予算テーブル、プロジェクトページ、Excel ファイルで小さなチームイベントを計画します。",
    introTitle: "はじめてのイベントを計画する",
    introBody:
      "# はじめてのイベント予算\n\n自由に編集できる、あなた専用のプロジェクトです。プロジェクトマネージャーが整理を手伝い、エージェントマネージャーは内容を確認して適切なスペシャリストを提案できます。\n\n## 予算を決める\n\nテーブルの項目、数量、単価を編集してください。通貨はすべて USD です。\n\n[イベント予算](table:{{tableId}})\n\n## 変化を確認する\n\nこのダッシュボードは同じテーブルを読み込みます。予算を編集すると合計も変わります。\n\n[予算の概要](html:{{appPath}}?table={{tableId}})\n\n## Excel ファイルを作る\n\nタレントプールから Office Nina を追加して、このプロジェクトの現在の予算から Excel ファイルを作成するよう依頼してください。予算シート、サマリーシート、数式、計算済みの値を含め、完成したファイルをあなたの Drive に保存します。困ったときは、どちらのマネージャーにも DM で相談できます。",
    tableTitle: "イベント予算",
    item: "項目",
    quantity: "数量",
    unitCost: "単価 (USD)",
    amount: "金額 (USD)",
    total: "合計 (USD)",
    appTitle: "予算の概要",
    waiting: "予算テーブルを読み込んでいます…",
    caption: "プロジェクトのテーブルと連動 · USD",
    rows: ["会場", "飲食", "備品"],
  },
  "zh-CN": {
    groupName: "你的入门群组",
    groupPurpose: "你与专属智能体经理、项目经理的私密起点。",
    projectName: "我的第一个活动预算",
    projectDescription:
      "用实时预算、项目页面和 Excel 工作簿规划一场小型团队活动。",
    introTitle: "规划你的第一场活动",
    introBody:
      "# 你的第一个活动预算\n\n这是你自己的可编辑项目。项目经理可以帮你整理项目；智能体经理可以阅读项目，帮你找到合适的专家。\n\n## 设置预算\n\n修改表格中的项目、数量或单价。所有金额均为 USD。\n\n[活动预算](table:{{tableId}})\n\n## 查看实时变化\n\n这个仪表盘读取同一份表格。编辑预算后，合计也会更新。\n\n[预算概览](html:{{appPath}}?table={{tableId}})\n\n## 生成 Excel 工作簿\n\n从人才库添加 Office Nina，再请她使用项目中的当前预算生成 Excel 工作簿。工作簿应包含预算表、汇总表、公式和缓存计算结果，并将完成的文件保存到你的 Drive。需要帮助时，随时给任一经理发私信。",
    tableTitle: "活动预算",
    item: "项目",
    quantity: "数量",
    unitCost: "单价 (USD)",
    amount: "金额 (USD)",
    total: "合计 (USD)",
    appTitle: "预算概览",
    waiting: "正在读取预算表格…",
    caption: "来自项目表格的实时数据 · USD",
    rows: ["场地", "餐饮", "物料"],
  },
};

export function onboardingIntroBody(locale: Locale, tableId: string): string {
  return ONBOARDING_COPY[locale].introBody
    .replaceAll("{{tableId}}", tableId)
    .replaceAll("{{appPath}}", ONBOARDING_APP_PATH);
}

export function onboardingBudgetRows(locale: Locale) {
  const copy = ONBOARDING_COPY[locale];
  return copy.rows.map((item, index) => ({
    id: `onboarding-budget-${index + 1}`,
    cells: {
      [copy.item]: item,
      [copy.quantity]: [1, 12, 12][index],
      [copy.unitCost]: [240, 18, 4][index],
    },
  }));
}

function html(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** A real Project dashboard: no baked-in data; its host supplies the persisted Table. */
export function onboardingBudgetApp(locale: Locale, tableId: string): string {
  const copy = ONBOARDING_COPY[locale];
  const config = JSON.stringify({
    tableId,
    item: copy.item,
    quantity: copy.quantity,
    unitCost: copy.unitCost,
    locale,
  }).replaceAll("<", "\\u003c");
  return `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${html(copy.appTitle)}</title><style>body{margin:0;padding:24px;font:14px system-ui;color:#202124;background:#fff}h1{font-size:16px;margin:0 0 20px}.total{font-size:34px;font-weight:650;margin:8px 0 24px;letter-spacing:-1px}p{color:#71717a}table{width:100%;border-collapse:collapse}td{padding:12px 0;border-top:1px solid #e4e4e7}td:last-child{text-align:right;font-variant-numeric:tabular-nums}.caption{font-size:12px;margin-top:20px}</style></head><body><h1>${html(copy.appTitle)}</h1><p>${html(copy.total)}</p><div class="total" id="total">—</div><p id="waiting">${html(copy.waiting)}</p><table><tbody id="rows"></tbody></table><p class="caption">${html(copy.caption)}</p><script>"use strict";const config=${config};const money=new Intl.NumberFormat(config.locale,{style:"currency",currency:"USD"});window.addEventListener("message",function(event){if(event.source!==window.parent)return;const data=event.data;if(!data||data.type!=="funfo:embed-data"||!Array.isArray(data.tables))return;const table=data.tables.find(t=>t&&t.id===config.tableId);if(!table||!Array.isArray(table.rows))return;const body=document.getElementById("rows");body.textContent="";let cents=0;for(const row of table.rows){const cells=row.cells||{};const quantity=Number(cells[config.quantity]);const unitCost=Number(cells[config.unitCost]);const value=Number.isFinite(quantity)&&Number.isFinite(unitCost)?Math.round(Math.round(quantity*100)*Math.round(unitCost*100)/100):0;cents+=value;const tr=document.createElement("tr");const item=document.createElement("td");item.textContent=String(cells[config.item]??"");const amount=document.createElement("td");amount.textContent=money.format(value/100);tr.append(item,amount);body.append(tr);}document.getElementById("total").textContent=money.format(cents/100);document.getElementById("waiting").hidden=true;});if(window.parent!==window)window.parent.postMessage({type:"funfo:embed-ready"},"*");</script></body></html>`;
}

// Keep these paths discoverable for the Office brief without rewriting copy.
export const ONBOARDING_CONTENT_PATHS = {
  page: ONBOARDING_PAGE_PATH,
  app: ONBOARDING_APP_PATH,
};
