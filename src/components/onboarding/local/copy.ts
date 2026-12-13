import type { Locale } from "@/lib/i18n/locales";

/**
 * Everything the local edition's welcome says, one variant per language.
 *
 * It is kept here and not in the app's dictionary because the welcome is shown
 * before the person has a saved language: it speaks the Mac's language, which
 * the screen learns from `/api/local/identity`, while the dictionary follows
 * the saved one. Step 2 is shown after that language is saved, and keeps its
 * lines here too, so one test holds the whole welcome to the same wording.
 *
 * It says "this Mac" and "you". No teams, no invitations, no email address:
 * on a Mac there is one person and one agent computer (`copy.test.ts` holds
 * the wording to that, and the three variants to the same keys).
 */
export type LocalWelcomeCopy = {
  eyebrow: string;
  /** A line break here is kept on screen. */
  title: string;
  intro: string;
  /** Under the Mac's name on the card at the top. */
  thisMac: string;
  /** The small mark on that card: everything runs here. */
  onThisMac: string;
  nameLabel: string;
  /** Under the name box when macOS gave a name. */
  nameHint: string;
  /** Under the name box when macOS gave none and it must be typed. */
  nameHintEmpty: string;
  namePlaceholder: string;
  computerLabel: string;
  computerHint: string;
  note: string;
  noAccount: string;
  continue: string;
  nameRequired: string;
  /** Under the progress stages while the agent computer is created. */
  creatingNote: string;
  /** `{error}` is what the server said. */
  failed: string;

  // Step 2: a model. Shown after the agent computer exists, in the saved language.
  modelEyebrow: string;
  /** A line break here is kept on screen. */
  modelTitle: string;
  modelIntro: string;
  /** While Codex is being asked about itself. */
  looking: string;
  /** Codex is signed in to a ChatGPT plan: the one-click choice and the line above it. */
  planFound: string;
  usePlan: string;
  /** After the plan is chosen, or when it already was. */
  planOn: string;
  /** Codex is signed in with an API key, not a plan. */
  codexKeySignIn: string;
  codexSignedOut: string;
  codexNotInstalled: string;
  /** `{error}` is what Codex said, or nothing. */
  codexNotAnswering: string;
  /** The check itself failed. `{error}` is why. */
  checkFailed: string;
  checkAgain: string;
  /** Under each provider's name: whose models. The blocks below say how. */
  openaiSub: string;
  anthropicSub: string;
  /** The title of the block for the plan Codex is signed in to. */
  planTitle: string;
  /** Between the two providers. */
  or: string;
  /** The title of a provider's key block. */
  keyTitle: string;
  /** Under OpenAI's key box: billing, in one short line. */
  keyLabel: string;
  /** Under Anthropic's key box: billing, and what having only this key does. */
  anthropicKeyLabel: string;
  /** Under both cards, once: where a key is kept. */
  keyKept: string;
  /** Next to Continue, when a key is what the agents will run on. */
  runsOnOpenaiKey: string;
  runsOnAnthropicKey: string;
  /** Moving the agents onto Claude models failed. `{error}` is why. */
  switchFailed: string;
  later: string;
  /** Next to "Set up later", while no model is connected. Also on step 3 after it. */
  laterNote: string;
  /** Next to Continue, once a model is connected. */
  nextNote: string;

  // Step 3: the agents that are already here, and the ones that can be added.
  agentsEyebrow: string;
  /** A line break here is kept on screen. */
  agentsTitle: string;
  agentsIntro: string;
  startersHeading: string;
  agentManagerName: string;
  agentManagerLine: string;
  projectManagerName: string;
  projectManagerLine: string;
  /** Browser Ben, Codex Ada and Claude Code Cody take their names from the specialist templates. */
  browserLine: string;
  codexLine: string;
  /** Cody is added, not ready: it says what the person does first. */
  codyLine: string;
  /** Codex Ada or Claude Code Cody while it is being added. */
  starterAdding: string;
  specialistsHeading: string;
  specialistsHint: string;
  /** In the card a chosen specialist opens. */
  specialistDoes: string;
  specialistInstallNote: string;
  start: string;
  /** Next to Start when a model is connected: what opens next. */
  startNote: string;
};

export const LOCAL_WELCOME_COPY: Record<Locale, LocalWelcomeCopy> = {
  en: {
    eyebrow: "Welcome",
    title: "Your agents, on your Mac.",
    intro: "This Mac is your agent computer. Your projects and history are kept on it.",
    thisMac: "This Mac",
    onThisMac: "On this Mac",
    nameLabel: "Your name",
    nameHint: "From your Mac account. Change it if you prefer another name.",
    nameHintEmpty: "What your agents call you.",
    namePlaceholder: "Your name",
    computerLabel: "Agent computer name",
    computerHint: "From this Mac's name. Changing it here doesn't rename your Mac.",
    note: "Both names are used only inside Agent OS, and they stay on this Mac.",
    noAccount: "No account needed.",
    continue: "Continue",
    nameRequired: "Enter your name to continue.",
    creatingNote: "This takes a few seconds.",
    failed: "That didn't work: {error}",
    modelEyebrow: "Step 2 of 3",
    modelTitle: "Choose a model for your agents.",
    modelIntro: "Your agents need a model to think with. Use your ChatGPT plan through Codex, or an API key from OpenAI or Anthropic.",
    looking: "Looking for Codex on this Mac…",
    planFound: "Codex is signed in to a ChatGPT plan on this Mac. Agent OS uses that sign-in as it is, and never copies or stores it.",
    usePlan: "Use this ChatGPT plan",
    planOn: "Your agents run on this ChatGPT plan.",
    codexKeySignIn: "Codex is signed in with an API key, not a ChatGPT plan. To use that key here, enter it below. To use a plan, sign in to Codex with ChatGPT, then check again.",
    codexSignedOut: "Codex is installed but signed out. Sign in from Terminal, then check again.",
    codexNotInstalled: "Codex is not installed on this Mac. Install it from Terminal and sign in, then check again.",
    codexNotAnswering: "Codex did not answer. {error}",
    checkFailed: "The check did not finish: {error}",
    checkAgain: "Check again",
    openaiSub: "GPT models",
    anthropicSub: "Claude models",
    planTitle: "ChatGPT plan",
    or: "or",
    keyTitle: "API key",
    keyLabel: "Billed per use by OpenAI.",
    anthropicKeyLabel: "Billed per use by Anthropic. With only this key, your agents run on Claude models.",
    keyKept: "API keys stay on this Mac. You can change them in Settings → Providers.",
    runsOnOpenaiKey: "Your agents will run on GPT models, with your OpenAI API key.",
    runsOnAnthropicKey: "Your agents will run on Claude models, with your Anthropic API key.",
    switchFailed: "Your agents could not be moved onto Claude models: {error}",
    later: "Set up later",
    laterNote: "Your agents can't reply until a model is connected. You can connect one any time in Settings → Providers.",
    nextNote: "Next, meet the agents that are already on this Mac.",
    agentsEyebrow: "Step 3 of 3",
    agentsTitle: "Meet your agents.",
    agentsIntro: "Select an agent in the chart to see what it does. You can add more agents below.",
    startersHeading: "Your agents",
    agentManagerName: "Agent Manager",
    agentManagerLine: "Builds agents for your work and keeps them in shape. Tell it what you do.",
    projectManagerName: "Project Manager",
    projectManagerLine: "Runs your Projects: plans the work, keeps the Pages and Tables, and moves tasks along.",
    browserLine: "Uses a web browser for you: opens sites, fills in forms and downloads files.",
    codexLine: "Writes and fixes code with Codex, on your ChatGPT plan.",
    codyLine: "Writes and fixes code with Claude Code. Connect your Claude account on its chat page before its first job.",
    starterAdding: "Being added. Ready in about a minute.",
    specialistsHeading: "More agents, ready to add",
    specialistsHint: "Choose an agent to see what it can do and add it here.",
    specialistDoes: "What this agent can do",
    specialistInstallNote: "Adding this agent also installs the tools it needs on your agent computer.",
    start: "Start",
    startNote: "Next, your Agent Manager asks about your work and sets up agents for it.",
  },
  ja: {
    eyebrow: "ようこそ",
    title: "あなたのエージェントを、\nあなたのMacで。",
    intro: "このMacがあなたのエージェントコンピューターです。プロジェクトと履歴はこのMacに保存されます。",
    thisMac: "このMac",
    onThisMac: "このMac上",
    nameLabel: "あなたの名前",
    nameHint: "Macのアカウントから取得しました。別の名前に変更できます。",
    nameHintEmpty: "エージェントがあなたを呼ぶときの名前です。",
    namePlaceholder: "あなたの名前",
    computerLabel: "エージェントコンピューター名",
    computerHint: "このMacの名前から取得しました。ここで変更してもMacの名前は変わりません。",
    note: "どちらの名前もAgent OSの中だけで使われ、このMacの外には出ません。",
    noAccount: "アカウントは不要です。",
    continue: "続ける",
    nameRequired: "続けるには名前を入力してください。",
    creatingNote: "数秒で終わります。",
    failed: "うまくいきませんでした: {error}",
    modelEyebrow: "ステップ 2 / 3",
    modelTitle: "エージェントが使うモデルを\n選びましょう。",
    modelIntro: "エージェントが考えるにはモデルが必要です。Codexを通じたChatGPTプランか、OpenAIまたはAnthropicのAPIキーを使えます。",
    looking: "このMacのCodexを確認しています…",
    planFound: "このMacのCodexはChatGPTプランにサインイン済みです。Agent OSはそのサインインをそのまま使い、コピーも保存もしません。",
    usePlan: "このChatGPTプランを使う",
    planOn: "エージェントはこのChatGPTプランで動きます。",
    codexKeySignIn: "CodexはChatGPTプランではなくAPIキーでサインインしています。そのキーを使うには下に入力してください。プランを使うには、CodexにChatGPTでサインインし直してから、もう一度確認してください。",
    codexSignedOut: "Codexはインストール済みですが、サインアウトしています。ターミナルでサインインしてから、もう一度確認してください。",
    codexNotInstalled: "このMacにCodexがインストールされていません。ターミナルでインストールしてサインインしてから、もう一度確認してください。",
    codexNotAnswering: "Codexが応答しませんでした。{error}",
    checkFailed: "確認を完了できませんでした: {error}",
    checkAgain: "もう一度確認",
    openaiSub: "GPTのモデル",
    anthropicSub: "Claudeのモデル",
    planTitle: "ChatGPTプラン",
    or: "または",
    keyTitle: "APIキー",
    keyLabel: "使った分だけOpenAIから請求されます。",
    anthropicKeyLabel: "使った分だけAnthropicから請求されます。このキーだけの場合、エージェントはClaudeのモデルで動きます。",
    keyKept: "APIキーはこのMacに保存され、「設定 → プロバイダー」で変更できます。",
    runsOnOpenaiKey: "エージェントはOpenAIのAPIキーを使い、GPTのモデルで動きます。",
    runsOnAnthropicKey: "エージェントはAnthropicのAPIキーを使い、Claudeのモデルで動きます。",
    switchFailed: "エージェントをClaudeのモデルに切り替えられませんでした: {error}",
    later: "あとで設定",
    laterNote: "モデルを接続するまで、エージェントは返信できません。「設定 → プロバイダー」でいつでも接続できます。",
    nextNote: "次に、このMacにすでにいるエージェントを紹介します。",
    agentsEyebrow: "ステップ 3 / 3",
    agentsTitle: "あなたのエージェントを\n紹介します。",
    agentsIntro: "エージェントのカードを選ぶと、どんな仕事を頼めるか分かります。下の一覧から新しいエージェントも追加できます。",
    startersHeading: "あなたのエージェント",
    agentManagerName: "エージェントマネージャー",
    agentManagerLine: "あなたの仕事に合わせてエージェントを作り、調整します。まずは仕事の内容を伝えてください。",
    projectManagerName: "プロジェクトマネージャー",
    projectManagerLine: "プロジェクトを進めます。計画を立て、ページとテーブルを整え、タスクを前に進めます。",
    browserLine: "あなたの代わりにブラウザを操作します。サイトを開き、フォームに入力し、ファイルをダウンロードします。",
    codexLine: "あなたのChatGPTプランでCodexを使い、コードを書いて修正します。",
    codyLine: "Claude Codeでコードを書いて修正します。最初に使う前に、チャット画面でClaudeのアカウントを接続してください。",
    starterAdding: "追加しています。1分ほどで使えるようになります。",
    specialistsHeading: "追加できるエージェント",
    specialistsHint: "エージェントを選ぶと、できることを確認して、その場で追加できます。",
    specialistDoes: "このエージェントにできること",
    specialistInstallNote: "追加すると、このエージェントに必要なツールもエージェントコンピューターにインストールされます。",
    start: "はじめる",
    startNote: "このあと、エージェントマネージャーがあなたの仕事について質問し、それに合わせてエージェントをセットアップします。",
  },
  "zh-CN": {
    eyebrow: "欢迎",
    title: "你的智能体，就在你的 Mac 上。",
    intro: "这台 Mac 就是你的智能体电脑。你的项目和历史记录都保存在这台 Mac 上。",
    thisMac: "这台 Mac",
    onThisMac: "在这台 Mac 上",
    nameLabel: "你的名字",
    nameHint: "取自你的 Mac 账户。可以改成你喜欢的名字。",
    nameHintEmpty: "智能体会这样称呼你。",
    namePlaceholder: "你的名字",
    computerLabel: "智能体电脑名称",
    computerHint: "取自这台 Mac 的名称。在这里修改不会更改 Mac 的名称。",
    note: "这两个名称只在 Agent OS 中使用，不会离开这台 Mac。",
    noAccount: "无需账户。",
    continue: "继续",
    nameRequired: "请输入你的名字后继续。",
    creatingNote: "只需几秒钟。",
    failed: "没有成功：{error}",
    modelEyebrow: "第 2 步，共 3 步",
    modelTitle: "为你的智能体选择模型。",
    modelIntro: "智能体需要模型来思考。可以通过 Codex 使用你的 ChatGPT 套餐，或使用 OpenAI 或 Anthropic 的 API 密钥。",
    looking: "正在查找这台 Mac 上的 Codex…",
    planFound: "这台 Mac 上的 Codex 已登录 ChatGPT 套餐。Agent OS 直接使用该登录，不会复制或保存。",
    usePlan: "使用这个 ChatGPT 套餐",
    planOn: "你的智能体使用这个 ChatGPT 套餐运行。",
    codexKeySignIn: "Codex 是用 API 密钥登录的，不是 ChatGPT 套餐。要在这里使用该密钥，请在下方输入。要使用套餐，请用 ChatGPT 重新登录 Codex，然后再检查一次。",
    codexSignedOut: "Codex 已安装但未登录。请在终端中登录，然后再检查一次。",
    codexNotInstalled: "这台 Mac 上没有安装 Codex。请在终端中安装并登录，然后再检查一次。",
    codexNotAnswering: "Codex 没有响应。{error}",
    checkFailed: "检查没有完成：{error}",
    checkAgain: "再检查一次",
    openaiSub: "GPT 模型",
    anthropicSub: "Claude 模型",
    planTitle: "ChatGPT 套餐",
    or: "或",
    keyTitle: "API 密钥",
    keyLabel: "由 OpenAI 按用量计费。",
    anthropicKeyLabel: "由 Anthropic 按用量计费。只有这个密钥时，智能体会使用 Claude 模型运行。",
    keyKept: "API 密钥保存在这台 Mac 上，可以在「设置 → 提供商」中更改。",
    runsOnOpenaiKey: "智能体将使用你的 OpenAI API 密钥，以 GPT 模型运行。",
    runsOnAnthropicKey: "智能体将使用你的 Anthropic API 密钥，以 Claude 模型运行。",
    switchFailed: "无法将智能体切换到 Claude 模型：{error}",
    later: "稍后设置",
    laterNote: "连接模型之前，智能体无法回复。可以随时在「设置 → 提供商」中连接。",
    nextNote: "接下来，认识一下这台 Mac 上已有的智能体。",
    agentsEyebrow: "第 3 步，共 3 步",
    agentsTitle: "认识你的智能体。",
    agentsIntro: "选择图中的智能体，了解它负责的工作。你也可以从下方列表添加更多智能体。",
    startersHeading: "你的智能体",
    agentManagerName: "智能体经理",
    agentManagerLine: "根据你的工作创建并调整智能体。先告诉它你做什么。",
    projectManagerName: "项目经理",
    projectManagerLine: "负责你的项目：制定计划，维护页面和表格，并推动任务前进。",
    browserLine: "替你操作浏览器：打开网站、填写表单、下载文件。",
    codexLine: "使用你的 ChatGPT 套餐，通过 Codex 编写和修复代码。",
    codyLine: "通过 Claude Code 编写和修复代码。第一次使用前，请在它的聊天页面连接你的 Claude 账户。",
    starterAdding: "正在添加，大约一分钟后可用。",
    specialistsHeading: "可以添加的智能体",
    specialistsHint: "选择一个智能体，了解它能做什么，也可以直接添加。",
    specialistDoes: "这个智能体能做什么",
    specialistInstallNote: "添加此智能体时，它所需的工具也会安装到你的智能体电脑上。",
    start: "开始",
    startNote: "接下来，智能体经理会询问你的工作，并据此设置智能体。",
  },
};
