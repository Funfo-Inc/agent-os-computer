"use client";

import * as React from "react";
import {
  ArrowRight,
  Check,
  CheckCircle2,
  FileSpreadsheet,
  Loader2,
  MessageCircle,
} from "lucide-react";
import toast from "react-hot-toast";

import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import {
  MessageResourceCard,
  type MessageResourceRef,
} from "@/components/discussion/message-resource-card";
import { useFeedMentionables } from "@/components/feed/feed-hooks";
import { updateShellUrl } from "@/components/shell/navigation";
import { Button } from "@/components/ui/button";
import { useWorkspacePath } from "@/lib/api/workspace-fetch";
import { useLocale } from "@/lib/i18n";

import {
  useMemberOnboarding,
  type MemberOnboardingAction,
} from "./member-onboarding-hooks";
import { MemberOnboardingSetupError } from "./member-onboarding-setup-error";

const COPY = {
  en: {
    title: "Let’s make your first Excel.",
    lead: "A small project. A helpful agent. Something you can keep.",
    start: "Create my first Excel",
    skip: "Dismiss tour",
    resume: "Continue walkthrough",
    finished: "Your first small win.",
    finishedBody:
      "Your project, agent, and workbook are yours to keep. You can return to this group whenever you need help.",
    office: "Office Nina",
    officeRole: "Your document specialist",
    officeDescription:
      "Turn an idea or a few rows of data into spreadsheets, documents, and presentations.",
    add: "Add to my agents",
    added: "On your team",
    adding: "Adding your Office agent…",
    noConnection: "No Microsoft or Google connection needed",
    teamHint:
      "Your Office agent joins My agents. This group stays you and your two managers.",
    explore: "Explore the project",
    projectIntro:
      "Try your project: read its Page, edit a value in the Table, and see the dashboard update. Then make a workbook you can keep.",
    page: "Start here",
    table: "Event budget",
    app: "Budget overview",
    generationHint:
      "The selected budget data goes to your Office agent. The workbook is saved to your Drive.",
    generate: "Create Excel with {agent}",
    generateAgain: "Generate updated Excel",
    generating: "Your Office agent is creating the workbook…",
    generated:
      "Your workbook is saved to Drive. Preview it here or download the Excel file.",
    snapshot:
      "This workbook is an export. Further Table edits do not change it; generate an updated Excel when you’re ready.",
    dm: "Open a one-to-one chat",
    finish: "Finish walkthrough",
    setup: "Preparing your personal project…",
    setupFailed:
      "Your welcome group is here, but the project is not ready yet.",
    retry: "Try again",
    failure: "That action could not finish. Please try again.",
    generationFailed:
      "Your workbook could not be completed. Your project data is safe; you can try again.",
    files:
      "Your agent’s Files panel shows its local working files. Finished files in Agent OS Drive use cloud storage.",
  },
  ja: {
    title: "はじめての Excel を作ろう。",
    lead: "小さなプロジェクトから、使えるファイルをひとつ。",
    start: "はじめての Excel を作る",
    skip: "ガイドを閉じる",
    resume: "ガイドを続ける",
    finished: "最初の成果ができました。",
    finishedBody:
      "プロジェクト、エージェント、Excel はこのまま使えます。困ったときは、いつでもこのグループに戻れます。",
    office: "Office Nina",
    officeRole: "文書作成のスペシャリスト",
    officeDescription:
      "アイデアや数行のデータから、スプレッドシート、文書、プレゼン資料を作ります。",
    add: "マイエージェントに追加",
    added: "追加済み",
    adding: "Office エージェントを追加中…",
    noConnection: "Microsoft や Google への接続は不要",
    teamHint:
      "Office エージェントはマイエージェントに加わります。このグループは、あなたと2人のマネージャーのままです。",
    explore: "プロジェクトを見てみる",
    projectIntro:
      "ページを読み、テーブルの数値を変えると、ダッシュボードにも反映されます。最後に、使える Excel に仕上げましょう。",
    page: "ここから始めよう",
    table: "イベント予算",
    app: "予算の概要",
    generationHint:
      "選択した予算データを Office エージェントに渡し、Excel をあなたのドライブに保存します。",
    generate: "{agent} と Excel を作る",
    generateAgain: "最新の Excel を作る",
    generating: "Office エージェントが Excel を作成しています…",
    generated:
      "Excel をドライブに保存しました。ここで確認するか、ダウンロードしてお使いください。",
    snapshot:
      "この Excel は書き出した時点の内容です。テーブルを変更した後は、必要に応じて最新の Excel を作成してください。",
    dm: "1対1のチャットを開く",
    finish: "ガイドを完了",
    setup: "あなた専用のプロジェクトを準備中…",
    setupFailed:
      "グループは利用できますが、プロジェクトの準備が完了していません。",
    retry: "再試行",
    failure: "操作を完了できませんでした。再試行してください。",
    generationFailed:
      "Excel の作成を完了できませんでした。プロジェクトのデータは残っています。再試行できます。",
    files:
      "エージェントの「ファイル」にはローカルの作業ファイルがあります。Agent OS ドライブの成果物はクラウドストレージに保存されます。",
  },
  "zh-CN": {
    title: "制作你的第一份 Excel。",
    lead: "从一个小项目开始，做出一份能用的文件。",
    start: "创建第一份 Excel",
    skip: "关闭导览",
    resume: "继续导览",
    finished: "第一份成果完成了。",
    finishedBody:
      "项目、智能体和工作簿都可以继续使用。需要帮助时，随时回到这个群组。",
    office: "Office Nina",
    officeRole: "你的文档专家",
    officeDescription: "把一个想法或几行数据，变成电子表格、文档和演示文稿。",
    add: "添加到我的智能体",
    added: "已加入团队",
    adding: "正在添加 Office 智能体…",
    noConnection: "无需连接 Microsoft 或 Google",
    teamHint: "Office 智能体加入我的智能体。这个群组仍然只有你和两位经理。",
    explore: "探索项目",
    projectIntro:
      "阅读页面，修改表格中的数字，查看仪表盘同步更新。然后制作一份可以继续使用的 Excel。",
    page: "从这里开始",
    table: "活动预算",
    app: "预算概览",
    generationHint:
      "选中的预算数据会发送给你的 Office 智能体，工作簿会保存到你的云盘。",
    generate: "和 {agent} 创建 Excel",
    generateAgain: "生成更新的 Excel",
    generating: "你的 Office 智能体正在创建工作簿…",
    generated: "工作簿已保存到云盘。可以在这里预览，也可以下载 Excel。",
    snapshot:
      "这份工作簿是导出时的快照。修改表格不会改变它；准备好后，可以重新生成 Excel。",
    dm: "打开一对一聊天",
    finish: "完成导览",
    setup: "正在准备你的个人项目…",
    setupFailed: "群组已经可以使用，但项目尚未准备好。",
    retry: "重试",
    failure: "无法完成操作，请重试。",
    generationFailed: "工作簿未能完成。项目数据仍然保留，可以重试。",
    files:
      "智能体的“文件”面板显示本地工作文件。保存到 Agent OS 云盘的成果使用云存储。",
  },
};

/** The walkthrough lives inside the real group, beside its real conversation. */
export function MemberOnboardingGuide({
  channelId,
  readOnly = false,
}: {
  channelId: string;
  readOnly?: boolean;
}) {
  const { locale } = useLocale();
  const c = COPY[locale];
  const path = useWorkspacePath();
  const { onboarding, action, ensure, pending } = useMemberOnboarding();
  const { mentionables } = useFeedMentionables();
  const [startedHere, setStartedHere] = React.useState(false);
  const [exploring, setExploring] = React.useState(false);
  const [actionError, setActionError] = React.useState(false);
  if (!onboarding || onboarding.channel_id !== channelId) return null;
  const paused =
    onboarding.step === "completed" || onboarding.step === "dismissed";
  const visible = !paused || startedHere;
  const office = onboarding.office_agent_slug;
  const officeName =
    mentionables.agents.find((agent) => agent.slug === office)?.name ||
    c.office;
  const started = startedHere || !!office || onboarding.step !== "welcome";
  const generation = onboarding.generation;
  const generating =
    generation?.status === "queued" || generation?.status === "running";
  const refs = onboarding.resource_refs ?? [];
  const projectRefs = refs.filter((ref) => ref.kind !== "drive_file");
  const fileRefs = refs.filter((ref) => ref.kind === "drive_file");
  const outputId = generation?.output_object_id;
  const outputRefs: MessageResourceRef[] = outputId
    ? [{ version: 1, kind: "drive_file", objectId: outputId }]
    : fileRefs;
  const preparing =
    onboarding.setup_state === "pending" ||
    onboarding.setup_state === "preparing";
  const failedSetup = onboarding.setup_state === "error";
  const titleFor = (ref: MessageResourceRef) =>
    ref.kind === "project_page"
      ? c.page
      : ref.kind === "project_table"
        ? c.table
        : ref.kind === "project_app"
          ? c.app
          : undefined;

  async function run(name: MemberOnboardingAction) {
    setActionError(false);
    try {
      await action(name);
      if (name === "finish" || name === "dismiss") setStartedHere(false);
    } catch {
      setActionError(true);
      toast.error(c.failure);
    }
  }
  async function retrySetup() {
    try {
      await ensure();
    } catch {
      toast.error(c.failure);
    }
  }

  return (
    <section
      className="mx-3 my-5 rounded-2xl border bg-muted/15 p-4 sm:mx-5 sm:p-5"
      aria-label={c.title}
    >
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-background ring-1 ring-border">
          {onboarding.step === "completed" ? (
            <CheckCircle2 className="size-5 text-emerald-600" />
          ) : (
            <FileSpreadsheet className="size-5 text-muted-foreground" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold tracking-tight">
            {onboarding.step === "completed" ? c.finished : c.title}
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            {onboarding.step === "completed" ? c.finishedBody : c.lead}
          </p>
        </div>
        {visible && !readOnly && (
          <Button
            variant="ghost"
            size="sm"
            disabled={!!pending}
            onClick={() => void run("dismiss")}
            className="shrink-0"
          >
            {c.skip}
          </Button>
        )}
      </div>
      {!visible && (
        <Button
          variant="outline"
          size="sm"
          className="mt-4"
          onClick={() => setStartedHere(true)}
        >
          {c.resume}
          <ArrowRight className="size-3.5" />
        </Button>
      )}
      {visible && (
        <div className="mt-5 space-y-5">
          {!started && (
            <Button onClick={() => setStartedHere(true)}>
              {c.start}
              <ArrowRight className="size-4" />
            </Button>
          )}
          {started && (
            <>
              <div className="overflow-hidden rounded-xl border bg-background">
                <div className="flex items-start gap-4 p-4">
                  <AgentAvatar
                    slug={office || "office"}
                    templateId="office"
                    name={officeName}
                    px={56}
                    className="size-14 shrink-0"
                  />
                  <div>
                    <h3 className="text-base font-semibold">{officeName}</h3>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {c.officeRole}
                    </p>
                    <p className="mt-2 text-sm leading-relaxed">
                      {c.officeDescription}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3 border-t bg-muted/15 px-4 py-3">
                  <span className="text-xs text-muted-foreground">
                    {c.noConnection}
                  </span>
                  {office ? (
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                      <Check className="size-3.5" />
                      {c.added}
                    </span>
                  ) : (
                    <Button
                      size="sm"
                      disabled={!!pending || readOnly || preparing}
                      onClick={() => void run("add_office")}
                    >
                      {pending === "add_office" && (
                        <Loader2 className="size-3.5 animate-spin" />
                      )}
                      {pending === "add_office" ? c.adding : c.add}
                      <ArrowRight className="size-3.5" />
                    </Button>
                  )}
                </div>
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {c.teamHint}
              </p>
              {!office && !exploring && projectRefs.length > 0 && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setExploring(true)}
                >
                  {c.explore}
                  <ArrowRight className="size-3.5" />
                </Button>
              )}
            </>
          )}
          {preparing && (
            <p
              role="status"
              className="flex items-center gap-2 text-sm text-muted-foreground"
            >
              <Loader2 className="size-4 animate-spin" />
              {c.setup}
            </p>
          )}
          {failedSetup && (
            <div className="rounded-lg border p-3">
              <MemberOnboardingSetupError
                code={onboarding.error_code}
                busy={!!pending || readOnly}
                onRetry={() => void retrySetup()}
              />
            </div>
          )}
          {(office || exploring) && projectRefs.length > 0 && (
            <div className="space-y-3">
              <p className="text-sm leading-relaxed">{c.projectIntro}</p>
              {projectRefs.map((resource, index) => (
                <MessageResourceCard
                  key={`${onboarding.id}:${resource.kind}:${index}`}
                  resource={resource}
                  title={titleFor(resource)}
                  defaultOpen={resource.kind === "project_table"}
                />
              ))}
            </div>
          )}
          {office && onboarding.setup_state === "ready" && (
            <div className="space-y-2">
              <Button
                disabled={!!pending || generating || readOnly}
                onClick={() => void run("generate_workbook")}
                className="max-w-full whitespace-normal"
              >
                {generating || pending === "generate_workbook" ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <FileSpreadsheet className="size-4" />
                )}
                {generating || pending === "generate_workbook"
                  ? c.generating
                  : generation?.status === "succeeded"
                    ? c.generateAgain
                    : c.generate.replace("{agent}", officeName)}
              </Button>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {c.generationHint}
              </p>
            </div>
          )}
          {(actionError || generation?.status === "failed") && (
            <p role="alert" className="text-sm text-destructive">
              {generation?.status === "failed" ? c.generationFailed : c.failure}
            </p>
          )}
          {outputRefs.length > 0 && (office || exploring) && (
            <div className="space-y-3">
              {generation?.status === "succeeded" && (
                <p className="text-sm">{c.generated}</p>
              )}
              {outputRefs.map((resource) => (
                <MessageResourceCard
                  key={
                    resource.kind === "drive_file"
                      ? resource.objectId
                      : resource.kind
                  }
                  resource={resource}
                  defaultOpen
                />
              ))}
              {generation?.status === "succeeded" && (
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {c.snapshot}
                </p>
              )}
            </div>
          )}
          {office && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    updateShellUrl(
                      `${path("/hq/direct-messages")}?agent=${encodeURIComponent(office)}`,
                    )
                  }
                >
                  <MessageCircle className="size-4" />
                  {c.dm}
                </Button>
                {!readOnly && generation?.status === "succeeded" && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={!!pending}
                    onClick={() => void run("finish")}
                  >
                    {c.finish}
                    <Check className="size-3.5" />
                  </Button>
                )}
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {c.files}
              </p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
