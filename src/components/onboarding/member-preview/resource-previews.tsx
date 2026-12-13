"use client";

import { Check, FileText, Lightbulb } from "lucide-react";
import * as React from "react";

import {
  budgetTotal as totalAmount,
  lineTotal as rowAmount,
  type BudgetRow,
} from "./workbook";

type PreviewLocale = "en" | "ja" | "zh-CN";

const COPY = {
  en: {
    item: "Item",
    quantity: "Quantity",
    unitCost: "Unit cost",
    lineTotal: "Amount",
    total: "Total",
    currency: "USD",
    tableCaption: "Event budget. Edit the items, quantities, and unit costs.",
    editItem: "Item name, row {row}",
    editQuantity: "Quantity for {item}",
    editCost: "Unit cost in USD for {item}",
    unnamed: "Untitled item",
    tableHint:
      "Edit a cell to update the budget. Amounts are calculated automatically.",
    limits: "Quantity: 0–10,000 whole units. Unit cost: $0–$1,000,000.",
    estimatedTotal: "Estimated total",
    budgetBreakdown: "Budget breakdown",
    live: "Live from your table",
    emptyBudget: "Add a quantity and unit cost to see your budget take shape.",
    items: "{count} budget items",
    pageEyebrow: "Getting started · Page",
    pageTitle: "Your first project, together",
    pageLead:
      "Let’s plan a small team event. A simple budget is enough to see how your agents, files, and projects work together.",
    goalTitle: "The goal",
    goalBody:
      "Turn three budget items into a clear plan and a spreadsheet you can keep working with.",
    workflowTitle: "A few things to try",
    steps: [
      {
        title: "Make the budget yours",
        body: "Change an item, quantity, or unit cost in the Table. The App shows the same numbers as a live budget overview.",
      },
      {
        title: "Ask your Project Manager",
        body: "Talk through the plan here, or open a direct message when you want a focused conversation.",
      },
      {
        title: "Create a workbook",
        body: "Ask your Project Manager to have Office Nina turn the budget you choose into an Excel workbook. You can preview it and keep a copy in Drive.",
      },
    ],
    rolesTitle: "Your team for this first step",
    agentManager: "Agent Manager",
    agentManagerRole: "Helps you find your way and build your agent team.",
    projectManager: "Project Manager",
    projectManagerRole:
      "Helps turn your idea into a project and useful outputs.",
    note: "Pages hold the story. Tables hold the data. Apps make the data useful. Drive keeps your files in cloud storage.",
  },
  ja: {
    item: "項目",
    quantity: "数量",
    unitCost: "単価",
    lineTotal: "金額",
    total: "合計",
    currency: "USD",
    tableCaption: "イベント予算。項目、数量、単価を編集できます。",
    editItem: "{row} 行目の項目名",
    editQuantity: "{item}の数量",
    editCost: "{item}の単価（米ドル）",
    unnamed: "名前のない項目",
    tableHint: "セルを編集すると予算が更新されます。金額は自動で計算されます。",
    limits: "数量：0〜10,000の整数。単価：0〜1,000,000米ドル。",
    estimatedTotal: "予算の合計",
    budgetBreakdown: "予算の内訳",
    live: "テーブルと連動",
    emptyBudget: "数量と単価を入力すると、予算の内訳が表示されます。",
    items: "{count}件の予算項目",
    pageEyebrow: "はじめての一歩 · ページ",
    pageTitle: "最初のプロジェクトを、一緒に",
    pageLead:
      "小さなチームイベントを計画してみましょう。簡単な予算を使って、エージェント、ファイル、プロジェクトのつながりを体験できます。",
    goalTitle: "今回のゴール",
    goalBody:
      "3つの予算項目から、わかりやすい計画と、後から編集できるスプレッドシートを作ります。",
    workflowTitle: "試してみましょう",
    steps: [
      {
        title: "予算を自分の計画に合わせる",
        body: "テーブルの項目、数量、単価を変えてみましょう。アプリには、同じデータから予算の概要が表示されます。",
      },
      {
        title: "プロジェクトマネージャーに相談する",
        body: "このグループで計画を相談できます。じっくり話したいときは、個別のDMを開いてみましょう。",
      },
      {
        title: "ワークブックを作る",
        body: "プロジェクトマネージャーに頼んで、選んだ予算をOffice NinaにExcelワークブックにしてもらいましょう。プレビューで確認し、Driveにコピーを保存できます。",
      },
    ],
    rolesTitle: "最初の一歩を支えるチーム",
    agentManager: "エージェントマネージャー",
    agentManagerRole: "使い方の案内や、エージェントチーム作りを手伝います。",
    projectManager: "プロジェクトマネージャー",
    projectManagerRole:
      "アイデアをプロジェクトや使える成果物にするお手伝いをします。",
    note: "ページで考えをまとめ、テーブルでデータを整理し、アプリで活用。ファイルはDriveのクラウドストレージに保存できます。",
  },
  "zh-CN": {
    item: "项目",
    quantity: "数量",
    unitCost: "单价",
    lineTotal: "金额",
    total: "合计",
    currency: "USD",
    tableCaption: "活动预算。可编辑项目、数量和单价。",
    editItem: "第{row}行的项目名称",
    editQuantity: "{item}的数量",
    editCost: "{item}的单价（美元）",
    unnamed: "未命名项目",
    tableHint: "编辑单元格即可更新预算，金额会自动计算。",
    limits: "数量：0–10,000的整数。单价：0–1,000,000美元。",
    estimatedTotal: "预计总额",
    budgetBreakdown: "预算明细",
    live: "与表格实时同步",
    emptyBudget: "输入数量和单价，即可查看预算明细。",
    items: "{count}个预算项目",
    pageEyebrow: "开始使用 · 页面",
    pageTitle: "一起开始第一个项目",
    pageLead:
      "来策划一场小型团队活动吧。通过一份简单的预算，体验智能体、文件和项目如何协作。",
    goalTitle: "这次的目标",
    goalBody:
      "将三个预算项目整理成清晰的计划，以及一份可以继续编辑的电子表格。",
    workflowTitle: "试试这几步",
    steps: [
      {
        title: "调整预算",
        body: "修改表格中的项目、数量或单价。应用会使用同一份数据，实时展示预算概览。",
      },
      {
        title: "向项目经理提问",
        body: "可以在这个群组中讨论计划，也可以打开私聊，专注地讨论一个问题。",
      },
      {
        title: "创建工作簿",
        body: "请项目经理让Office Nina把你选定的预算制作成Excel工作簿。你可以预览它，并在Drive中保存一份副本。",
      },
    ],
    rolesTitle: "陪你迈出第一步的团队",
    agentManager: "智能体管理者",
    agentManagerRole: "介绍使用方法，帮助你组建智能体团队。",
    projectManager: "项目经理",
    projectManagerRole: "帮助你将想法整理成项目，产出实用的成果。",
    note: "页面记录想法，表格整理数据，应用让数据发挥作用。Drive通过云存储保存你的文件。",
  },
} as const;

function formatMoney(value: number, locale: PreviewLocale) {
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "USD",
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

function NumericCell({
  value,
  onChange,
  integer,
  label,
  hintId,
}: {
  value: number;
  onChange: (value: number) => void;
  integer?: boolean;
  label: string;
  hintId: string;
}) {
  const [draft, setDraft] = React.useState(String(value));
  const focused = React.useRef(false);
  const max = integer ? 10_000 : 1_000_000;

  React.useEffect(() => {
    if (!focused.current) setDraft(String(value));
  }, [value]);

  function normalized(raw: string): number | null {
    if (!raw.trim() || !/^\d*(?:\.\d*)?$/.test(raw)) return null;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return null;
    const bounded = Math.min(max, Math.max(0, parsed));
    return integer ? Math.trunc(bounded) : Math.round(bounded * 100) / 100;
  }

  function commit() {
    const next = normalized(draft) ?? value;
    setDraft(String(next));
    if (next !== value) onChange(next);
  }

  return (
    <input
      type="text"
      inputMode={integer ? "numeric" : "decimal"}
      aria-label={label}
      aria-describedby={hintId}
      value={draft}
      maxLength={18}
      onFocus={() => {
        focused.current = true;
      }}
      onChange={(event) => {
        const raw = event.target.value;
        setDraft(raw);
        const next = normalized(raw);
        if (next !== null && next !== value) onChange(next);
      }}
      onBlur={() => {
        focused.current = false;
        commit();
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") {
          setDraft(String(value));
          event.stopPropagation();
        }
      }}
      className="h-9 w-full min-w-0 rounded-md border border-transparent bg-transparent px-2 text-right text-sm tabular-nums outline-none transition-colors hover:bg-muted/60 focus:border-ring focus:bg-background focus:ring-2 focus:ring-ring/15"
    />
  );
}

export function BudgetTablePreview({
  locale,
  rows,
  onChange,
}: {
  locale: PreviewLocale;
  rows: BudgetRow[];
  onChange: (rows: BudgetRow[]) => void;
}) {
  const copy = COPY[locale];
  const hintId = React.useId();
  const update = (index: number, patch: Partial<BudgetRow>) => {
    onChange(
      rows.map((row, rowIndex) =>
        rowIndex === index ? { ...row, ...patch } : row,
      ),
    );
  };

  return (
    <div className="min-w-0">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[390px] table-fixed border-collapse text-left text-sm">
          <caption className="sr-only">{copy.tableCaption}</caption>
          <colgroup>
            <col className="w-[38%]" />
            <col className="w-[17%]" />
            <col className="w-[22%]" />
            <col className="w-[23%]" />
          </colgroup>
          <thead>
            <tr className="border-b bg-muted/35 text-xs text-muted-foreground">
              <th scope="col" className="px-3 py-2.5 font-medium">
                {copy.item}
              </th>
              <th scope="col" className="px-2 py-2.5 text-right font-medium">
                {copy.quantity}
              </th>
              <th scope="col" className="px-2 py-2.5 text-right font-medium">
                {copy.unitCost}{" "}
                <span className="text-[10px]">({copy.currency})</span>
              </th>
              <th scope="col" className="px-3 py-2.5 text-right font-medium">
                {copy.lineTotal}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr
                key={row.id}
                className="border-b border-border/65 last:border-b-0"
              >
                <td className="py-1.5 pl-1.5 pr-1">
                  <input
                    type="text"
                    aria-label={copy.editItem.replace(
                      "{row}",
                      String(index + 1),
                    )}
                    value={row.item}
                    maxLength={160}
                    placeholder={copy.unnamed}
                    onChange={(event) =>
                      update(index, {
                        item: event.target.value.replace(
                          /[\u0000-\u001f\u007f]/g,
                          "",
                        ),
                      })
                    }
                    className="h-9 w-full min-w-0 rounded-md border border-transparent bg-transparent px-1.5 text-sm outline-none transition-colors hover:bg-muted/60 focus:border-ring focus:bg-background focus:ring-2 focus:ring-ring/15"
                  />
                </td>
                <td className="px-0.5 py-1.5">
                  <NumericCell
                    value={row.quantity}
                    onChange={(quantity) => update(index, { quantity })}
                    integer
                    label={copy.editQuantity.replace(
                      "{item}",
                      row.item || copy.unnamed,
                    )}
                    hintId={hintId}
                  />
                </td>
                <td className="px-0.5 py-1.5">
                  <NumericCell
                    value={row.unitCost}
                    onChange={(unitCost) => update(index, { unitCost })}
                    label={copy.editCost.replace(
                      "{item}",
                      row.item || copy.unnamed,
                    )}
                    hintId={hintId}
                  />
                </td>
                <td className="px-3 py-1.5 text-right tabular-nums">
                  {formatMoney(rowAmount(row), locale)}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t bg-muted/20">
              <th
                scope="row"
                colSpan={3}
                className="px-3 py-3 text-xs font-medium"
              >
                {copy.total}{" "}
                <span className="ml-1 text-[10px] font-normal text-muted-foreground">
                  {copy.currency}
                </span>
              </th>
              <td className="px-3 py-3 text-right font-semibold tabular-nums">
                {formatMoney(totalAmount(rows), locale)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="px-3 py-2.5 text-[11px] leading-5 text-muted-foreground">
        {copy.tableHint}
      </p>
      <p id={hintId} className="sr-only">
        {copy.limits}
      </p>
    </div>
  );
}

export function BudgetAppPreview({
  locale,
  rows,
}: {
  locale: PreviewLocale;
  rows: BudgetRow[];
}) {
  const copy = COPY[locale];
  const total = totalAmount(rows);

  return (
    <div className="px-4 py-4 sm:px-5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <p>
          {copy.estimatedTotal}{" "}
          <span className="ml-1 text-[10px]">{copy.currency}</span>
        </p>
        <span className="inline-flex items-center gap-1.5 text-[10px]">
          <span
            className="size-1.5 rounded-full bg-foreground/50"
            aria-hidden="true"
          />
          {copy.live}
        </span>
      </div>
      <p
        className="mt-1 text-[30px] leading-tight font-semibold tracking-tight tabular-nums"
        aria-live="polite"
        aria-atomic="true"
      >
        {formatMoney(total, locale)}
      </p>
      <p className="mt-1 text-[11px] text-muted-foreground">
        {copy.items.replace("{count}", String(rows.length))}
      </p>
      <div
        className="mt-5 space-y-3.5"
        role="list"
        aria-label={copy.budgetBreakdown}
      >
        {rows.map((row) => {
          const amount = rowAmount(row);
          const percentage =
            total > 0 ? Math.min(100, Math.max(0, (amount / total) * 100)) : 0;
          return (
            <div key={row.id} role="listitem">
              <div className="mb-1.5 flex items-baseline justify-between gap-4 text-xs">
                <span className="min-w-0 truncate">
                  {row.item || copy.unnamed}
                </span>
                <span className="shrink-0 tabular-nums text-muted-foreground">
                  {formatMoney(amount, locale)}
                </span>
              </div>
              <div
                className="h-1.5 overflow-hidden rounded-full bg-muted"
                aria-hidden="true"
              >
                <div
                  className="h-full rounded-full bg-primary/75 transition-[width] duration-200 motion-reduce:transition-none"
                  style={{ width: `${percentage}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>
      {total === 0 && (
        <p className="mt-4 text-xs leading-5 text-muted-foreground">
          {copy.emptyBudget}
        </p>
      )}
    </div>
  );
}

export function IntroPagePreview({ locale }: { locale: PreviewLocale }) {
  const copy = COPY[locale];
  return (
    <article className="space-y-5 px-5 py-5 text-sm leading-relaxed sm:px-7 sm:py-6">
      <header>
        <p className="mb-3 flex items-center gap-1.5 text-[10px] font-medium text-muted-foreground">
          <FileText className="size-3" aria-hidden="true" />
          {copy.pageEyebrow}
        </p>
        <h2 className="text-xl leading-snug font-semibold tracking-tight">
          {copy.pageTitle}
        </h2>
        <p className="mt-2 text-[13px] leading-6 text-muted-foreground">
          {copy.pageLead}
        </p>
      </header>
      <section>
        <h3 className="mb-1.5 text-xs font-semibold">{copy.goalTitle}</h3>
        <p className="text-[13px] leading-6">{copy.goalBody}</p>
      </section>
      <section>
        <h3 className="mb-3 text-xs font-semibold">{copy.workflowTitle}</h3>
        <ol className="space-y-3.5">
          {copy.steps.map((step, index) => (
            <li key={index} className="flex gap-3">
              <span
                className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-medium tabular-nums"
                aria-hidden="true"
              >
                {index + 1}
              </span>
              <div>
                <p className="text-[13px] font-medium">{step.title}</p>
                <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
                  {step.body}
                </p>
              </div>
            </li>
          ))}
        </ol>
      </section>
      <section className="border-t pt-4">
        <h3 className="mb-2.5 text-xs font-semibold">{copy.rolesTitle}</h3>
        <dl className="space-y-2.5 text-xs">
          <div>
            <dt className="flex items-center gap-2 font-medium">
              <Check
                className="size-3 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
              {copy.agentManager}
            </dt>
            <dd className="mt-0.5 pl-5 leading-5 text-muted-foreground">
              {copy.agentManagerRole}
            </dd>
          </div>
          <div>
            <dt className="flex items-center gap-2 font-medium">
              <Check
                className="size-3 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
              {copy.projectManager}
            </dt>
            <dd className="mt-0.5 pl-5 leading-5 text-muted-foreground">
              {copy.projectManagerRole}
            </dd>
          </div>
        </dl>
      </section>
      <aside className="flex gap-2 border-l-2 border-border py-1 pl-3 text-xs leading-5 text-muted-foreground">
        <Lightbulb className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
        <p>{copy.note}</p>
      </aside>
    </article>
  );
}
