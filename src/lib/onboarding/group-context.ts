import type { Locale } from "@/lib/i18n/locales";
import { onboardingSkill } from "./skill-copy";

export type OnboardingGroupContext = {
  step: string;
  locale?: Locale;
  setup_state?: string;
  guided_actions_enabled?: boolean;
  project_id: string | null;
  table_id: string | null;
  agent_manager_slug: string | null;
  project_manager_slug: string | null;
  office_agent_slug: string | null;
};

/** Per-run coaching context; never written into an agent's shared profile. */
export function onboardingGroupContext(
  locale: Locale,
  context: OnboardingGroupContext,
): string {
  // The attached skill follows the saved onboarding locale; the current UI
  // locale can change independently and still controls this turn's prose.
  const skillId = onboardingSkill(context.locale ?? locale).id;
  const guidance = {
    en: `This is the member’s personal welcome group. When guiding onboarding, the Agent Manager must load the \`${skillId}\` skill. Answer the member’s current question first, keep the reply short, and offer one next step at a time; do not restart the tour or turn an unrelated question into onboarding. The Agent Manager helps choose agents and the Project Manager helps organize projects. Use the saved resource identities below to inspect real content: a reserved identifier is not proof that a project, Table, dashboard, or file exists or is accessible. Only link resources after a successful read, and only report an agent added or work completed after verifying the saved result. A null identity means no onboarding binding is recorded; inspect existing agents and projects rather than assuming the member has none. Office can make Excel files without a Microsoft connection. This group is members-only; generic descriptions of public HQ groups do not change its actual audience. Keep this group’s fixed private audience: do not add Office or anyone else to the group or grant them the whole project. Do not send external messages or share files unless the member asks.`,
    ja: `ここはメンバー専用のウェルカムグループです。エージェントマネージャーは、オンボーディングを案内するときに \`${skillId}\` スキルを読み込んでください。まず今の質問に短く答え、次の一歩を一つずつ案内します。ガイドを最初から繰り返したり、無関係な質問をオンボーディングに変えたりしないでください。エージェントマネージャーはエージェント選びを、プロジェクトマネージャーはプロジェクトの整理を手伝います。下の保存済み識別子で実際の内容を確認してください。識別子の予約だけでは、プロジェクト・テーブル・ダッシュボード・ファイルの存在やアクセス権を証明できません。読み取りに成功したリソースだけを案内し、エージェントの追加や作業の完了は保存結果を確認してから伝えてください。null の識別子はオンボーディングとの紐付けが未記録という意味です。メンバーに何もないと決めつけず、既存のエージェントやプロジェクトを確認してください。Office での Excel ファイル作成には Microsoft への接続は不要です。このグループはメンバー限定です。HQ の公開グループについての一般的な説明が、実際の閲覧範囲を変えることはありません。このグループの非公開の参加者は固定です。Office や他の参加者を追加したり、プロジェクト全体の権限を付与したりしないでください。メンバーから依頼がなければ、外部へのメッセージ送信やファイル共有は行いません。`,
    "zh-CN":
      `这是成员的个人欢迎群组。智能体经理在引导入门时必须加载 \`${skillId}\` 技能。先简短回答成员当前的问题，每次只提出一个下一步；不要重新开始导览，也不要把无关问题变成入门流程。智能体经理帮助选择智能体，项目经理帮助整理项目。请用下方已保存的标识检查真实内容：预留标识并不代表项目、表格、仪表盘或文件已存在或可访问。仅在读取成功后提供资源链接；只有核实保存结果后，才能声称已添加智能体或完成工作。null 标识表示尚未记录入门资源绑定；请检查已有智能体和项目，不要据此认为成员没有这些资源。Office 制作 Excel 文件无需连接 Microsoft。这个群组仅成员可见；对 HQ 公开群组的一般说明不会改变实际受众。这个私密群组的参与者固定：不要添加 Office 或其他参与者，也不要授予他们整个项目的权限。未经成员要求，不要发送外部消息或分享文件。`,
  };
  const guidedExcelAvailable = context.guided_actions_enabled === true &&
    context.setup_state === "ready" && !!context.project_id &&
    !!context.table_id && !!context.office_agent_slug;
  const actionGuidance = guidedExcelAvailable ? {
    en: "The saved guided setup is ready. Read its project and Table to confirm they remain available before offering the group’s existing Excel action. That action uses a selected Table snapshot; the finished workbook is not a live Table sync.",
    ja: "保存済みのガイドは準備完了です。プロジェクトとテーブルを読み取り、現在も利用できることを確認してから、グループ内の既存の Excel 作成アクションを案内してください。このアクションは選択されたテーブルのスナップショットを使い、完成したファイルはテーブルと自動同期されません。",
    "zh-CN": "已保存的引导设置已就绪。先读取项目和表格，确认仍可访问，再介绍群组中现有的 Excel 创建操作。该操作使用选定表格的快照，完成的工作簿不会与表格实时同步。",
  } : {
    en: "The guided Excel action is not confirmed available. Do not direct the member to an Excel creation button. Continue through chat, inspect what already exists, and offer one supported next step without inventing projects, Tables, files, or actions. While the guided tour is off, the saved `step` and `setup_state` below do not advance; take progress from the conversation.",
    ja: "ガイドの Excel 作成アクションは利用可能と確認されていません。Excel 作成ボタンへ誘導しないでください。チャットで進め、既存の内容を確認し、実際にできる次の一歩を一つ案内します。プロジェクト・テーブル・ファイル・アクションを作り話で補わないでください。ガイド付きツアーが無効の間、下の `step` と `setup_state` は進みません。進捗は会話から判断してください。",
    "zh-CN": "尚未确认引导式 Excel 创建操作可用。不要让成员点击 Excel 创建按钮。请继续通过聊天，检查已有内容，每次提出一个实际支持的下一步，不要虚构项目、表格、文件或操作。引导式导览关闭期间，下方的 `step` 和 `setup_state` 不会推进；请从对话中判断进度。",
  };
  // Project and Table ids are reserved before anything exists behind them.
  // Until setup has read every resource back, the model gets nulls, not ids
  // it might link to.
  const ready = context.setup_state === "ready";
  const shared: OnboardingGroupContext = {
    ...context,
    project_id: ready ? context.project_id : null,
    table_id: ready ? context.table_id : null,
  };
  return `${guidance[locale]}\n${actionGuidance[locale]}\n${JSON.stringify(shared)}`;
}
