import type { Locale } from "@/lib/i18n/locales";

/**
 * Every string the landing page shows, in the two non-English locales the
 * product ships. English is the key — the components write `t("English
 * sentence")` and the sentence itself is the canonical copy, the same shape
 * as the app dictionary (src/lib/i18n/dictionary.ts) — but the landing keeps
 * its own table: marketing copy changes on its own cadence and should never
 * collide with an in-app string that happens to share the English.
 *
 * The reasoning behind each line is in docs/marketing/landing-page-copy.md.
 * Edit every locale together (AGENTS.md → "Localized default-agent seed
 * prompts"): nothing re-translates, and copy.test.ts fails the build when a
 * string a component uses is missing from either table.
 *
 * A `{slot}` in a string is filled by `tx()` (locale.tsx) with a React node,
 * so a name or a bold word can sit at a different position per locale.
 * Product names (Lark, Slack, freee…) and identifiers stay English in every
 * locale, as they do everywhere else.
 */
export type LandingDictionary = Record<string, string>;

export const LANDING_COPY: Record<Exclude<Locale, "en">, LandingDictionary> = {
  ja: {
    "1 agent": "1 エージェント",
    "3 agents working": "3体のエージェントが作業中",
    "Your whole team, on one computer.": "チーム全員が、一台のコンピューターで。",
    "Team members sign in and work alongside their agents.": "メンバーがログインし、それぞれのエージェントと協働します。",
    "People and agents, working together": "人とエージェントが協働する",
    "Show your team": "チームを表示",
    "One computer for people and agents": "人とエージェントが使う、一台のコンピューター",
    "3 members · 3 agents": "メンバー3人 · エージェント3体",
    "3 members signed in": "3人がログイン中",
    "Working": "作業中",
    "Your team": "あなたのチーム",
    "Yui": "ユイ",
    "Ken": "ケン",
    "You": "あなた",
    "Your agent's working history.": "エージェントの仕事の履歴。",
    "Share what your agents create.": "エージェントの成果を共有する。",
    "Your agent uses saved passwords and API keys to access services.": "保存済みのパスワードやAPIキーで、エージェントがサービスを使います。",
    "Review your agent's actions, timing, and results.": "エージェントの操作・時刻・結果を振り返れます。",
    "Preview HTML reports and pages, then share a link with your team.": "HTMLレポートやページをプレビューし、リンクでチームに共有します。",
    "Agent working history": "エージェントの作業履歴",
    "Share HTML, pages, and files": "HTML・ページ・ファイルを共有",
    "Passwords and API keys, encrypted and ready to use.": "パスワードやAPIキーを暗号化して保管。",
    "API key": "APIキー",
    "See each action, when it happened, and its result.": "いつ、何をして、どうなったかを確認。",
    "Share HTML reports and pages with your team.": "HTMLレポートやページをチームに共有。",
    "Monthly report": "月次レポート",
    "Share": "共有",
    "Project update": "プロジェクト報告",
    "Page": "ページ",
    "Copy link": "リンクをコピー",
    "Link copied": "コピーしました",
    "Your agent signs into services and fills in forms.": "エージェントがサービスにログインし、フォームを入力します。",
    "Email address": "メールアドレス",
    "Password": "パスワード",
    "New contact": "連絡先を追加",
    "Contact name": "氏名",
    "Contact saved": "連絡先を保存しました",
    "Save contact": "連絡先を保存",
    "Month": "月",
    "Sales": "売上",
    "Saved login": "保存済みのログイン情報",
    "Open website": "Webサイトを開く",
    "Run script": "スクリプトを実行",
    "Write file": "ファイルを書き込む",
    "Step details": "ステップの詳細",
    "Input": "入力",
    "Output": "出力",
    "File saved": "保存しました",
    "Shared with your team": "チームで共有",
    "Customer research": "顧客リサーチ",
    "Meeting notes": "ミーティングの記録",
    "Decisions": "決定事項",
    "Launch checklist": "公開チェックリスト",
    "Saved to project": "プロジェクトに保存",
    "Project": "プロジェクト",
    "Product launch": "製品の公開",
    "About this project": "このプロジェクトについて",
    "Search by name": "名前で検索",
    "Links to": "リンク先",
    "Mentioned in": "参照元",
    "Customer directory": "顧客データベース",
    "SQLite · 24 records": "SQLite・24件のデータ",
    "Read a file": "ファイルを読む",
    "Write a new file": "新しいファイルを書く",
    "Files, ready to use.": "ファイルを読み書きする。",
    "Credentials, safely stored.": "認証情報を、安全に。",
    "Your project's knowledge, connected.": "プロジェクトの知識が、つながる。",
    "Your agent reads, writes, and organizes files.": "エージェントがファイルを読み、書き、整理します。",
    "See how Pages and Tables connect within one Project.": "同じプロジェクト内のページとテーブルのつながりを見渡せます。",
    "Explore links within a Project": "プロジェクト内のリンクを見る",

    "File system": "ファイルシステム",
    "Traces": "トレース",
    "Shared knowledge": "共有ナレッジ",
    "Open and interact with websites": "Webサイトを操作",
    "Run commands and scripts": "コマンドやスクリプトを実行",
    "Read and write local files": "ローカルのファイルを読み書き",
    "Encrypted passwords and keys": "パスワードやキーを暗号化",
    "Reading 3 notes...":
      "3件のノートを読み込み中…",
    "Writing summary.md...":
      "summary.mdを書き込み中…",
    "Done. File saved.":
      "完了。ファイルを保存しました。",
    "Saved on this computer":
      "このコンピューターに保存",
    "A real browser.":
      "本物のブラウザーを使う。",
    "A real terminal.":
      "本物のターミナルを使う。",
    "Your agent runs commands, scripts, and tools.":
      "エージェントがコマンドやスクリプト、ツールを実行します。",
    "Agent computer tools":
      "エージェントコンピューターのツール",

    "Browser":
      "ブラウザー",

    "Open-source transparency": "オープンソースによる透明性",
    "See how it works. Choose where it runs.": "仕組みが見える。運用する場所も選べる。",
    "Agent OS is going open source soon. Once released, you’ll be able to inspect how it handles data and run it in your own cloud environment.": "Agent OSは、まもなくオープンソースとして公開予定です。公開後は、コードでデータの扱いを確認し、お客様のクラウド環境で運用できます。",
    "Inspect the source code": "ソースコードを確認",
    "Run in your own cloud": "自分たちのクラウドで運用",
    "Agent computer disk": "エージェントコンピューターのディスク",
    "The agent computer’s disk capacity can be increased, but cannot be reduced later.": "エージェントコンピューターのディスク容量は増やせますが、後から減らすことはできません。",
    "{gb} GB agent computer disk": "エージェントコンピューターのディスク {gb} GB",
    "Configuration": "構成",
    "Included people are your team members; agents don’t count toward this number. A larger computer lets more agents work at the same time.": "利用人数はチームのメンバー数です。エージェントは含みません。より大きなコンピューターを選ぶと、同時に動かせるエージェントの数が増えます。",
    "{vcpu} vCPU · {memory} GB memory": "{vcpu} vCPU・メモリ{memory} GB",
    "Proposed computer plans from {price}/month · Model usage billed separately": "ホスティングプランは月額{price}から（予定）・AIモデルの利用料は別途",
    "For a small team putting its first agents to work.": "少人数のチームで、エージェントに仕事を任せはじめるプラン。",
    "Extra person": "メンバーの追加",
    "per person / month": "1人あたり／月",
    "per {gb} GB / month": "{gb} GBあたり／月",
    "Cloud storage": "クラウドストレージ",
    "Always on": "24時間稼働",
    "per month · Starter / Team": "月額・スターター／チーム",
    "All prices in USD": "価格はすべて米ドル表記です",
    "{gb} GB cloud storage": "クラウドストレージ {gb} GB",
    "Working-hours window: up to {hours} h/day": "常時稼働する時間帯：1日最大{hours}時間",
    "Every channel, including phone calls": "電話を含む、すべてのチャネルに対応",
    "Scheduled tasks can run at any hour": "スケジュールしたタスクは、時間帯を問わず実行",
    "{seats} people included · {price} per extra person": "{seats}人まで利用可・追加は1人あたり{price}",
    "Always on, included in your plan": "24時間稼働を含みます",
    "Always on: {price} / computer / month": "24時間稼働なら {price}／台・月",
    "Every channel. Every plan.": "どのプランでも、すべてのチャネルを。",
    "Browser integration is included on every plan, too.": "ブラウザー連携も、すべてのプランで利用できます。",
    "Choose when your computer stays awake": "常時稼働する時間帯を選ぶ",
    "On Starter and Team, choose a daily working-hours window in your computer’s time zone. It stays awake during that window and sleeps when idle outside it. This is not a daily usage cap.": "スターターとチームでは、コンピューターのタイムゾーンに合わせて毎日の稼働時間帯を設定できます。その間は常時稼働し、時間外は使っていないときにスリープします。1日の利用時間を制限するものではありません。",
    "The Agent OS web app, LINE, Slack, Teams and scheduled tasks can wake it at any hour.": "Agent OSのWebアプリ、LINE・Slack・Teamsのメッセージや、スケジュールしたタスクで、時間帯を問わず起動できます。",
    "Need replies around the clock?": "いつでも応答できるようにするには",
    "Lark, Discord, WeChat and phone calls only respond while the computer is awake. Choose always-on for round-the-clock availability on these channels.": "Lark・Discord・WeChat・電話は、コンピューターの稼働中に応答できます。これらのチャネルでいつでも応答するには、24時間稼働をお選びください。",
    "Phone calls use your own Twilio account. Twilio usage is billed separately.": "電話には、お客様のTwilioアカウントを接続します。Twilioの利用料は別途かかります。",
    "More room as your team grows": "チームに合わせて、必要な分を追加。",
    "Optional additions to your monthly plan": "月額プランに追加できるオプション",
    "Computer upgrades": "コンピューターのアップグレード",
    "Keep your plan and upgrade its computer. The amounts below are added to your monthly plan price; working hours stay the same.": "プランを変えずに、コンピューターをアップグレードできます。下記は月額プランへの追加料金です。稼働時間帯の条件は変わりません。",
    "Monthly computer upgrade prices in USD": "コンピューターのアップグレード月額料金（米ドル）",
    "Below included size": "プランに含まれる構成より小さいため選択不可",
    "Included": "標準構成",
    "Work with the same agent, reuse a proven skill, or remix an agent for a new role.": "同じエージェントをチームで使う。役立つスキルを広げる。リミックスして、新しい仕事に合わせる。",
    "Agent sharing": "エージェントの共有",
    "One agent. Your whole team.": "ひとりのエージェントを、チームで。",
    "Give people access to your agent, with permission to chat or edit.": "メンバーごとに、エージェントと話せる権限や、設定を編集できる権限を選べます。",
    "Share with selected people or everyone in your agent computer.": "選んだメンバーにも、エージェントコンピューターの全員にも共有できます。",
    "Skill sharing": "スキルの共有",
    "One skill. Many agents.": "ひとつのスキルを、複数のエージェントへ。",
    "Turn your team’s know-how into instructions multiple agents can use.": "チームのノウハウをスキルにまとめ、複数のエージェントで使えます。",
    "Compare costs": "コストを比較",
    "Check renewal terms": "更新条件を確認",
    "Recommend next steps": "次のアクションを提案",
    "Agents using this skill": "このスキルを使うエージェント",
    "Remix": "リミックス",
    "A proven agent. A new role.": "エージェントをもとに、新しい一員を。",
    "Start from an existing agent and make a separate agent for your work.": "既存の指示・ツール・スキルを引き継ぎ、自分の仕事に合わせたエージェントをつくれます。",
    "Original agent": "元のエージェント",
    "Instructions, tools & skills": "指示・ツール・スキルを引き継ぐ",
    "New agent": "新しいエージェント",
    "ken’s Mori": "ken の Mori",
    "Adapted for procurement": "調達チームの仕事に合わせて調整",
    "Connect your own accounts": "自分のアカウントを接続",
    "The original agent stays as it is.": "元のエージェントはそのまま。",
    "Connected accounts and chat history aren’t copied to the new agent.": "接続済みアカウントや会話の履歴は、新しいエージェントに引き継がれません。",
    "You can allow remix in sharing settings. Agents shared with everyone can always be remixed.": "共有設定でリミックスを許可できます。全員に共有したエージェントは、常にリミックスできます。",
    "Your agent works where your team does.": "チームのいつもの場所で、エージェントも働く。",
    "Ask in Slack, Lark, Teams, or wherever your team talks. The same agent gets to work and delivers results right in the conversation.": "Slack、Lark、Teamsなど、チームが使うチャネルから依頼。いつものエージェントが、その会話に仕事の成果を届けます。",
    "Example conversations": "会話の例",
    "Team group": "チームのグループ",
    "Summarize what we need to discuss with the vendor tomorrow.": "明日のベンダー打ち合わせの確認事項をまとめて。",
    "I’ve put the agenda and questions into a short brief for the team.": "議題と確認事項を、チームで読めるメモにまとめました。",
    "Meeting brief · Markdown": "打ち合わせメモ · Markdown",
    "Delivered in this conversation": "この会話にお届け",
    "Connect through your team’s channels": "チームが使うチャネルでつながる",
    "Choose an agent to see what they can do.": "エージェントを選ぶと、できることがわかります。",
    "View agent details": "できることを見る",
    "What this agent can do": "このエージェントができること",
    "Areas of expertise": "得意な分野",
    "Make this agent part of your team": "あなたのチームに加えるには",
    "Add it from the Talent pool, then connect the accounts and model access it needs. Your Agent Manager can help with setup.": "タレントプールから追加し、必要なアカウントやAIモデルを接続します。設定はエージェントマネージャーにも相談できます。",
    "We’re ready to work with you.": "一緒に働く準備はできています。",
    "Meet every specialist": "エージェントたちをご紹介",
    "Pause animation": "アニメーションを一時停止",
    "Play animation": "アニメーションを再生",
    "Tell Sana what you’d like agents to do for your team. Sana will explain how it could work and, with your permission, pass your request to our team.": "エージェントに任せたい仕事をSanaにお聞かせください。Sanaが実現方法をご案内し、ご了承いただければリクエストを私たちのチームにお伝えします。",
    "Using Agent OS for my team": "チームでのAgent OSの利用について",
    "Hi Sana,": "Sanaさん、こんにちは。",
    "Here’s what I’d like agents to do for my team:": "チームでエージェントに任せたい仕事は次のとおりです：",
    "Email Sana": "Sanaにメールする",
    "Customer support": "カスタマーサポート",
    "Your invitation to Agent OS": "Agent OSへの招待",
    "Talk to our team.": "私たちのチームメンバーと話して、",
    "Request your invitation.": "Agent OSの招待をリクエスト。",
    "Tell Rosa or Sana about your team and the work you’d like agents to help with. They’ll guide you through requesting an invitation to Agent OS.": "チームのことや、エージェントに任せたい仕事をRosaやSanaにお聞かせください。Agent OSへの招待についてご案内します。",
    "Tell Rosa, Sana or Lin about your team and the work you’d like agents to help with. They’ll guide you through requesting an invitation to Agent OS.": "チームのことや、エージェントに任せたい仕事をRosa、Sana、Linにお聞かせください。Agent OSへの招待についてご案内します。",
    "Add Lin on LINE and say what you’d like agents to do for your team. Lin will explain how it could work and, with your permission, pass your request to our team.": "LINEでLinを友だち追加して、エージェントに任せたい仕事をお聞かせください。Linが実現方法をご案内し、ご了承いただければリクエストを私たちのチームにお伝えします。",
    "LINE agent": "LINEエージェント",
    "Requests opening soon": "まもなく受付開始",
    "Call Rosa to discuss your team’s needs and request an invitation to Agent OS.": "Rosaに電話であなたのチームのことや任せたい仕事をお聞かせください。Agent OSへの招待をリクエストできます。",
    "Reception agent": "受付エージェント",
    "Call Rosa": "Rosaに電話する",
    "Chat on LINE": "LINEで話す",
    "Coming soon": "近日公開",
    "We’re preparing invitation requests by phone and messaging. These contact options will open here soon.": "電話とメッセージでの招待受付を準備しています。受付開始後、このページからご連絡いただけます。",
    "Your own agent computer.": "専用のコンピューターで、",
    "Protection for data and secrets.": "データと秘密を守る。",
    "A dedicated environment for your team, command sandboxing, and encrypted credential storage help protect the computer you manage.": "チーム専用の実行環境、コマンドサンドボックス、認証情報を暗号化するキーチェーン。あなたが管理するコンピューターを守るための仕組みです。",
    "Security architecture": "セキュリティを支える仕組み",
    "Architecture illustration": "構成のイメージ",
    "Isolated agent computer": "独立したエージェントコンピューター",
    "A dedicated environment for your team": "チーム専用の実行環境",
    "Your agent computer": "あなたのエージェントコンピューター",
    "Dedicated local storage": "専用のローカルストレージ",
    "Files and projects": "ファイルとプロジェクト",
    "Local trace database": "ローカルの実行履歴DB",
    "Detailed execution history": "詳しい実行履歴",
    "Local data persists while the computer sleeps.": "スリープ中も、ローカルデータは保持されます。",
    "Each agent computer has its own execution environment and persistent volume. Detailed traces are stored in its local database.": "エージェントコンピューターごとに、実行環境と永続ストレージを用意。詳しい実行履歴は、そのコンピューター内のDBに保存されます。",
    "Agent command sandbox": "エージェントのコマンドサンドボックス",
    "Boundaries around agent commands": "コマンドが触れる範囲を制限",
    "Command sandbox": "コマンドサンドボックス",
    "On by default": "初期設定で有効",
    "Own files": "自身のファイル",
    "Permitted projects": "アクセス可能なプロジェクト",
    "Outside the sandbox": "サンドボックスの外側",
    "Other agents’ files · trace database": "他のエージェントのファイル・実行履歴DB",
    "Every agent’s commands run inside this boundary": "エージェントのコマンドはすべて、この境界の内側で動きます",
    "The sandbox hides other agents’ folders and the trace database from commands. The agent can work with its own files and permitted projects.": "サンドボックスは、コマンドから他のエージェントのフォルダや実行履歴DBを隠します。自身のファイルとアクセス可能なプロジェクトでは、仕事を進められます。",
    "Encrypted Keychain": "暗号化されたキーチェーン",
    "Credentials stored encrypted": "認証情報を暗号化して保存",
    "Keychain encrypts saved website passwords and model API keys on your agent computer. Saved website passwords can be filled directly into sign-in forms.": "WebサイトのパスワードやモデルのAPIキーを、エージェントコンピューター上で暗号化して保存。保存済みのパスワードは、サインインフォームへ直接入力できます。",
    "Local storage is on your cloud agent computer. Trace archives can also be kept in cloud storage.": "ローカルストレージは、クラウド上のエージェントコンピューターにあります。実行履歴のアーカイブは、クラウドストレージにも保存できます。",
    "Keychain": "キーチェーン",
    "Encrypted storage": "暗号化して保存",
    "Saved password is masked": "保存済みのパスワードは非表示",
    "Filled directly in the browser": "ブラウザへ直接入力",
    "Saved passwords are filled directly without appearing in chat.": "保存済みのパスワードを、チャットに載せずに入力します。",
    "Shows data from {table} · read-only": "テーブル「{table}」のデータを表示 · 読み取り専用",
    "Renewal month": "更新月",
    "Yearly total": "年額の合計",
    "Monthly total": "月額の合計",
    "We compared three contracts. Start with Northwind, which renews first, and check what the team still uses.": "3社の契約を比較しました。最も早く更新を迎えるNorthwindから、利用状況を確認しましょう。",
    "Contract costs": "契約コスト",
    "Work with AI.": "AIと進めた仕事を、",
    "Build assets your team owns.": "チームの資産に。",
    "Bring text, Tables and Dashboards together on one page. Its Markdown source and the underlying data stay on your cloud agent computer.": "文章も、テーブルも、ダッシュボードも、ひとつのページに。ページのもとになるMarkdownも、データも、クラウド上のあなたのエージェントコンピューターに残ります。",
    "Table": "テーブル",
    "Dashboard": "ダッシュボード",
    "Cost period": "コストの表示期間",
    "Yearly": "年額",
    "Monthly": "月額",
    "Markdown connects the work": "Markdownで、成果をつなぐ",
    "Page → Table": "ページ → テーブル",
    "Contract records are stored in a local database.": "契約のデータは、ローカルデータベースに保存。",
    "Page → Dashboard": "ページ → ダッシュボード",
    "Visualizes data from the same Table.": "同じテーブルのデータをグラフで表示。",
    "Next steps": "次のステップ",
    "Markdown files": "Markdownファイル",
    "HTML files": "HTMLファイル",
    "A local database": "ローカルデータベース",
    "Saved on your agent computer": "あなたのエージェントコンピューターに保存",
    "The page your team reads": "チームが読むページ",
    "Written by your Project Manager": "プロジェクトマネージャーが作成",
    "Completed": "完了",
    "Page history keeps the changes visible": "変更の記録は、ページの履歴に",
    "The file you own": "あなたの手元に残るファイル",
    "Markdown source": "Markdownソース",
    "A real file. The same content.": "同じ内容が、そのままファイルに。",
    "Download this .md example": "この見本を.mdでダウンロード",
    "Open agent computer": "エージェントコンピューターを開く",
    "Shared agents & skills": "エージェントとスキルの共有",
    "Share people’s access and agents’ know-how": "人にはアクセスを、エージェントにはノウハウを共有",
    "Share agents. Reuse your team’s know-how.": "エージェントを共有。チームのノウハウを、みんなで活用。",
    "Agent and skill sharing example": "エージェントとスキルの共有例",
    "People and permissions": "メンバーと権限",
    "Can chat": "チャット可",
    "Vendor comparison": "ベンダー比較",
    "Update the shared skill once. Every agent using it gets the improved instructions.": "共有スキルを更新すると、利用中のエージェントすべてに新しい手順が届きます。",
    "Talent pool": "タレントプール",
    "Talent pool preview": "タレントプールのプレビュー",
    "Add a specialist to your team": "仕事に合うエージェントをチームに追加",
    "Choose a specialist with tools and skills for its role. Add it to your team, then connect any accounts it needs.": "仕事に合ったツールとスキルを持つエージェントを選び、チームに追加。必要なアカウントを接続すれば、準備が整います。",
    "Find your next teammate": "次のチームメイトを見つける",
    "Built for the work you do": "あなたの仕事に合うエージェント",
    "{count} specialists": "{count}人のエージェント",
    "Builds spreadsheets, documents and slides, and reads PDFs.": "スプレッドシート・文書・スライドを作成し、PDFを読み取ります。",
    "Works across Gmail, Calendar, Drive and Docs.": "Gmail、カレンダー、Drive、ドキュメントを横断して働きます。",
    "Handles Lark / Feishu messages, Docs, Base and Calendar.": "Lark / Feishu のメッセージ・Docs・Base・カレンダーを扱います。",
    "Writes code, fixes bugs and prepares GitHub pull requests.": "コードを書き、バグを直し、GitHubのプルリクエストを作成します。",
    "Browser Ben": "Browser Ben",
    "Browses websites, fills forms and downloads files.": "ウェブサイトを操作し、フォームへの入力やファイルのダウンロードを行います。",
    "Files receipts and helps with attendance and expenses.": "領収書を登録し、勤怠や経費の処理をサポートします。",
    "A selection from the Talent pool. Your Agent Manager can find the right specialist or help build what’s missing.": "タレントプールの一部をご紹介しています。エージェントマネージャーが、仕事に合うエージェントを探したり、足りないエージェントをつくったりできます。",
    "People and agents, in the same project.": "同じプロジェクトで、人もエージェントも。",
    "Pages, data and conversations. Your team and agents move work forward together.": "ページも、データも、会話も。チームとエージェントが同じ場所で進めます。",
    "Organize contracts and quotes as a team": "契約と見積もりを、チームで整理",
    "Keep work together": "成果をひとつの場所に",
    "Project outputs": "プロジェクトの成果",
    "Contract review / Shared page": "契約レビュー / 共有ページ",
    "What to check before renewal.": "更新前に、確認すること。",
    "Organize contract terms and usage so your team can decide what to renew.": "契約条件と利用状況を整理して、次の更新をチームで判断します。",
    "Compare the three contracts": "3社の契約条件を整理",
    "Check cancellation notice periods": "解約通知の期限を確認",
    "Shared table": "共有テーブル",
    "Mori updated 3 contract records": "Mori が更新 · 3件の契約データ",
    "A view of the Table’s data": "テーブルのデータを表示",
    "Mori created this from Vendor contracts": "Mori が作成 · ベンダー契約一覧をもとに表示",
    "Monthly vendor costs": "ベンダーごとの月額コスト",
    "{amount} / month": "{amount} / 月",
    "Discussion on this page": "このページのディスカッション",
    "Discussion on this table": "このテーブルのディスカッション",
    "Discussion on this dashboard": "このダッシュボードのディスカッション",
    "Just now": "たった今",
    "Update the contract table and create a cost comparison dashboard.": "契約一覧を更新して、コスト比較のダッシュボードも作って。",
    "I’ve updated the three contracts and created a dashboard to compare their costs.": "3社の契約データを更新し、コストを比較できるダッシュボードを作成しました。",
    "Mori’s work": "Mori の作業結果",
    "Open the vendor contracts updated by Mori": "Mori が更新したベンダー契約一覧を開く",
    "Open the cost comparison dashboard created by Mori": "Mori が作成した契約コスト比較を開く",
    "Table · Updated": "テーブル · 更新済み",
    "Dashboard · Created": "ダッシュボード · 作成済み",
    "@mention to update and create": "@メンションで、更新・作成まで",
    "People and agents as members": "人もエージェントも、メンバーに",
    "Project members": "プロジェクトのメンバー",
    "Can edit": "編集可",
    "Members can read the same project and join its conversations.": "同じプロジェクトを読み、その中の会話に参加できます。",
    "Invite a teammate to share the conversation so far and pick up where you left off with the same agent.": "メンバーを招待すると、これまでの会話を共有し、同じエージェントと続きから話せます。",
    "Compare the three vendor quotes.": "3社の見積もりを比較して",
    "Northwind costs the least — a difference of $8,400 a year.": "Northwind が最安です — 年間 $8,400 の差があります。",
    "See who said what": "誰の発言か、ひと目で",
    "What is the cancellation notice period?": "解約通知の期限はいつですか？",
    "I’ll check the cancellation terms in the three contracts we just compared.": "さっき比較した3社の契約書から、解約条件も確認します。",
    "Same agent. Shared context.": "同じエージェントと、続きから",
    "Choose who can join": "共有する相手を選ぶ",
    "Added members can read this thread and chat with the agent.": "追加したメンバーはこのスレッドを閲覧し、エージェントと会話できます。",
    "The creator remains the owner.": "オーナーは作成者のままです。",
    "Shared conversation example": "共有スレッドの会話例",
    "Thread access example": "スレッドのアクセス設定例",
    "Terminal": "ターミナル",
    "Mon": "月",
    "Tue": "火",
    "Wed": "水",
    "Thu": "木",
    "Fri": "金",
    "Sat": "土",
    "Sun": "日",
    "A browser, a terminal, files, and scheduled tasks. Give your agents a computer where work can move forward.": "ブラウザ、ターミナル、ファイル、定期実行。チームのエージェントに、仕事を進めるための一台を。",
    "Invoices": "請求書",
    "Signed in": "サインイン済み",
    "Overdue": "延滞",
    "Days overdue": "延滞日数",
    "14d": "14日",
    "9d": "9日",
    "3d": "3日",
    "A real browser": "本物のブラウザ",
    "Sign in through the keychain. Agents work on websites without seeing the password.": "キーチェーンでサインイン。パスワードを見せずに、サイトで仕事を進めます。",
    "3 reminders drafted": "催促メール 3 通を下書き",
    "Run commands": "コマンドを実行",
    "CLI tools, scripts, and code. Agents can run the tools the job needs.": "CLIツールも、スクリプトも、コードも。必要な処理をその場で実行します。",
    "Local storage": "ローカルストレージ",
    "Saved": "保存済み",
    "Files that stay": "仕事が残るファイル",
    "Keep work in local storage. The next task starts from what’s already there.": "ローカルストレージに成果物を保存。次の仕事も、続きから始められます。",
    "Tasks": "タスク",
    "Review overdue invoices": "未払い請求を確認する",
    "Every Monday · repeats": "毎週月曜日・繰り返し実行",
    "Work on a schedule": "定期的な仕事を任せる",
    "Set the time and let an agent handle the recurring task.": "決めた時間にエージェントが実行。繰り返す仕事を、タスクとして任せられます。",
    "Personal and conversation files stay separate, with access scoped to the people involved.": "個人と会話ごとのファイルは、アクセス権に沿って分けて保管されます。",
    "Browser dashboard at portal.example/invoices, signed in through the keychain. Sample invoice summary: 12 invoices, 3 overdue. Bar chart: Acme Billing 14 days overdue, Globex Support 9 days, Northwind CRM 3 days.": "ブラウザのダッシュボード例。請求書12件のうち延滞は3件。Acmeは14日、Globexは9日、Northwindは3日の延滞。",
    "Terminal preview running a script and drafting three reminders": "ターミナルでスクリプトを実行し、催促メールを3通下書きする例。",
    "Local storage preview with chase-overdue.md, a Markdown file, alongside a Python script, an invoice CSV, and saved reminder drafts": "ローカルストレージにMarkdownファイル、Pythonスクリプト、CSV、催促メールの下書きを保存する例。",
    "Task preview scheduled for every Monday at nine in the morning": "毎週月曜の午前9時に実行するタスクの例。",
    "Selected people": "選択した人",
    "Hosted plans · Proposed pricing":
      "ホスティングプラン · 料金案",
    "Enterprise":
      "エンタープライズ",
    "For larger teams or specific deployment needs. Talk with us about computer capacity, storage, onboarding and support.":
      "大規模なチームや、個別の導入要件がある組織向け。コンピューターの構成、ストレージ、導入支援、サポートについてご相談ください。",
    "Custom pricing":
      "個別お見積もり",
    "Contact us":
      "お問い合わせ",
    "Open source & self-hosting":
      "オープンソースとセルフホスト",
    "Release in preparation":
      "公開準備中",
    "Agent OS is going open source soon. Once released, you’ll be able to run it in your own cloud environment.":
      "Agent OSは、まもなくオープンソースとして公開予定です。公開後は、お客様のクラウド環境でもご利用いただけます。",
    "Projects":
      "プロジェクト",
    "Dashboards":
      "ダッシュボード",
    "Example project":
      "プロジェクトの例",
    "2 people + 1 agent":
      "2人 + 1エージェント",
    "Contract review notes":
      "契約見直しメモ",
    "Vendor contracts":
      "契約一覧",
    "Compare contract costs":
      "契約コストを比較",
    "Confirm which tools the team still uses before renewing.":
      "更新の前に、チームが使っているツールを確認する。",
    "Monthly cost":
      "月額",
    "Computer":
      "コンピューター",
    "Swipe to explore features":
      "スワイプして機能を見る",
    "Previous feature":
      "前の機能",
    "Next feature":
      "次の機能",
    "Product":
      "プロダクト",
    "Security":
      "セキュリティ",
    "Pricing":
      "料金",
    "Request an invite":
      "招待をリクエスト",
    // The Mac app (mac.tsx, and the hero and closing section while the download is on).
    "Download for Mac": "Mac版をダウンロード",
    "Free Mac app for Apple silicon, macOS 26 or later · Proposed Cloud plans from {price}/month":
      "Macアプリは無料（Appleシリコン、macOS 26以降）・ホスティングプランは月額{price}から（予定）",
    "Agent OS for Mac · Free": "Agent OS for Mac・無料",
    "Turn your Mac": "あなたのMacを、",
    "The Mac app is all of Agent OS in one download. Your agents, chats and files are kept on your Mac.":
      "Macアプリは、Agent OSのすべてをひとつのダウンロードにまとめたものです。エージェントもチャットもファイルも、あなたのMacに保存されます。",
    "Free to use. You bring the AI model, with your own API key.":
      "無料で使えます。AIモデルは、ご自身のAPIキーで用意します。",
    "Your agents work while the app is running on your Mac.":
      "エージェントは、Macでアプリが動いている間に働きます。",
    "Talk to your agents from Slack, Lark, Discord and WeChat.":
      "Slack・Lark・Discord・WeChatから、エージェントに話しかけられます。",
    "Agent OS Cloud is for teams: one agent computer everyone signs in to, with LINE, email and phone as well.":
      "チームで使うならAgent OS Cloud。全員がログインする一台のエージェントコンピューターで、LINE・メール・電話にも対応します。",
    "Apple silicon · macOS 26 or later · The first start downloads about 2 GB":
      "Appleシリコン・macOS 26以降・初回起動時に約2 GBをダウンロードします",
    "Menu":
      "メニュー",
    // The zero-width space is the one place a phone may break the compound
    // noun: auto-phrase keeps エージェントコンピューター whole, and whole it is
    // wider than a phone, so Chrome falls back to breaking mid-word.
    "Turn a cloud computer":
      "クラウド\u200Bコンピューターを、",
    "into an agent computer.":
      "エージェント\u200Bコンピューターに。",
    "Awake":
      "稼働中",
    "Agent OS powers a computer where your team and AI agents work together—with a browser, files, tools, and shared knowledge.":
      "Agent OSは、人とAIエージェントがともに働く、\nエージェントコンピューターのためのOSです。\nブラウザー、ファイル、ツール、知識を備え、チームの仕事を支えます。",
    "Admin Agent":
      "管理者",
    "Project Manager":
      "プロジェクト\u200Bマネージャー",
    "Agent Manager":
      "エージェントマネージャー",
    "The agent computer":
      "エージェントコンピューター",
    "One computer for your team’s agents.":
      "チームのエージェントが使う、一台のコンピューター。",
    "12 invoices · 3 overdue":
      "請求書 12 件 · 延滞 3 件",
    "Everywhere your team works":
      "チームがいる、すべての場所で",
    "Share the latest vendor report.":
      "最新のベンダーレポートを共有して。",
    "Here’s the report, refreshed with this morning’s numbers.":
      "今朝の数字を反映したレポートです。",
    "Vendor review · PDF":
      "ベンダーレビュー · PDF",
    "Put our vendor costs into a comparison table.":
      "ベンダーの費用を比較表にして。",
    "I’ve organized the costs by vendor, with monthly and yearly totals.":
      "ベンダーごとに費用を整理し、月額と年額をまとめました。",
    "Cost comparison · CSV":
      "費用の比較 · CSV",
    "Phone calls":
      "電話",
    "Vendor research":
      "ベンダー調査",
    "Pages":
      "ページ",
    "Tables":
      "テーブル",
    "Vendor":
      "ベンダー",
    "Renewal":
      "更新日",
    "Owner":
      "オーナー",
    "A computer for your team.":
      "チームに合う、一台を。",
    "Choose how you pay for AI.":
      "AIの利用方法は、自由に。",
    "These plans are for Agent OS Cloud, our managed hosting service. Each includes one dedicated agent computer and Agent OS. AI model usage is billed separately.":
      "こちらは、私たちが運用するAgent OS Cloudのホスティングプランです。各プランに専用のエージェントコンピューター1台とAgent OSが含まれます。AIモデルの利用料は別途です。",
    "Starter":
      "スターター",
    "/computer/month":
      "／台・月",
    "Most teams":
      "人気",
    "Team":
      "チーム",
    "For putting agents in the channels your team already lives in.":
      "チームがすでにいるチャネルに、エージェントを置くためのプラン。",
    "Always-on agent computer":
      "常時稼働のエージェントコンピューター",
    "Scale":
      "スケール",
    "For a team whose agents run throughout the day.":
      "一日の多くをエージェントと働くチームに。",
    "AI model usage, billed separately":
      "AIモデルの利用料は、別途",
    "Use your own API keys":
      "お持ちのAPIキーで利用",
    "Connect an API key from a supported provider. Your provider bills you directly for model usage.":
      "対応するプロバイダーのAPIキーを接続。モデルの利用料は、プロバイダーへ直接お支払いいただきます。",
    "Agent OS model credits":
      "Agent OSのAIクレジット",
    "Planned option":
      "提供予定",
    "We plan to offer prepaid model usage through Agent OS, without your own API key. Supported models and rates will be confirmed before purchase.":
      "APIキーを用意せず、Agent OSでAIの利用分を購入できるよう準備しています。対応モデルと料金は、ご購入前にご案内します。",
    "Start with four agents.":
      "4つのエージェントと、",
    "Put them to work.":
      "仕事を始めよう。",
    "We’re welcoming a few teams at a time. Four built-in agents help you get started and keep work moving.":
      "少しずつチームをご案内しています。4つの役割を持つエージェントが、立ち上げから日々の仕事まで支えます。",
    "Your personal agent":
      "あなた専用",
    "For your agent computer":
      "コンピューター全体をサポート",
    "Edits Pages, manages Tables and creates Dashboards to move your projects forward.":
      "ページの編集やテーブルの管理、ダッシュボードの作成で、プロジェクトを進めます。",
    "Creates new agents, evaluates and improves existing ones, and configures their tools and skills for the job.":
      "新しいエージェントの作成や既存のエージェントの評価・改善、仕事に合ったツールやスキルの設定をサポートします。",
    "Helps check agent activity, storage and your computer’s operation.":
      "エージェントの稼働状況やストレージを確認し、コンピューターの運用を支えます。",
    "Company":
      "会社",
    "Agent OS is developed by {company}, where more than 100 agents support the team.":
      "Agent OSは{company}が開発しています。社内では、100を超えるエージェントがチームを支えています。",
    "Funfo Inc.":
      "ファンフォ株式会社",
    "Company info":
      "会社情報",
    "© 2026 Funfo Inc.":
      "© 2026 Funfo Inc.",
    "Privacy Policy":
      "プライバシーポリシー",
    "Terms of Service":
      "利用規約",
    "Sign in":
      "サインイン",
    "See how it works":
      "仕組みを見る",
    "Language":
      "言語",
    "Close":
      "閉じる",
    "For people and AI to work as a team":
      "人とAIが、チームで動くために。",
    "A browser, terminal and files that stay":
      "ブラウザ・ターミナル・保存したファイル",
    "Chat, Lark, LINE, Slack, Teams, phone":
      "チャット・Lark・LINE・Slack・Teams・電話",
    "Message Mori…":
      "Mori にメッセージ…",
    "Vendor consolidation quotes":
      "ベンダー統合の見積もり",
    "Shared":
      "共有中",
    "ken joined this thread":
      "ken がこのスレッドに参加しました",
    "Access":
      "アクセス",
    "Search members":
      "メンバーを検索",
    "Vendor consolidation":
      "ベンダー統合",
    "Members":
      "メンバー",
    "People":
      "人",
    "Agents":
      "エージェント",
    "Agent":
      "エージェント",
    "Shared threads":
      "スレッドの共有",
    "Add a teammate; they get the same agent":
      "メンバーを追加すれば、同じエージェントに",
    "Shared projects":
      "プロジェクトの共有",
    "People and agents in one member list":
      "人もエージェントも、ひとつのメンバー一覧に",
    "Share conversations and knowledge, and move Projects forward together. Reach your agents from your usual chat tools, with one agent computer supporting your team’s work.":
      "会話と知識を共有し、プロジェクトを一緒に進める。いつものチャットツールからエージェントに依頼でき、一台のエージェントコンピューターがチームの仕事を支えます。",
    "People and agents, in the same thread.":
      "同じスレッドで、人もエージェントも。",
    "Add an agent that already knows the job":
      "仕事を知っている人材を、チームに追加",
    "Productivity":
      "生産性",
    "Communication":
      "コミュニケーション",
    "Coding":
      "コーディング",
    "Back office":
      "バックオフィス",
    "Google Workspace Sam":
      "Google Workspace Sam",
    "Office Nina":
      "Office Nina",
    "Lark Leo":
      "Lark Leo",
    "Codex Ada":
      "Codex Ada",
    "freee ふみ":
      "freee ふみ",
  },
  "zh-CN": {
    "1 agent": "1 个智能体",
    "3 agents working": "3 个智能体正在工作",
    "Your whole team, on one computer.": "整个团队，共用一台电脑。",
    "Team members sign in and work alongside their agents.": "成员登录后，与各自的智能体协作。",
    "People and agents, working together": "人与智能体共同协作",
    "Show your team": "查看团队",
    "One computer for people and agents": "人与智能体共用的一台电脑",
    "3 members · 3 agents": "3 位成员 · 3 个智能体",
    "3 members signed in": "3 位成员已登录",
    "Working": "工作中",
    "Your team": "你的团队",
    "Yui": "小唯",
    "Ken": "阿健",
    "You": "你",
    "Your agent's working history.": "智能体的工作记录。",
    "Share what your agents create.": "分享智能体的工作成果。",
    "Your agent uses saved passwords and API keys to access services.": "智能体使用保存的密码和API密钥访问服务。",
    "Review your agent's actions, timing, and results.": "查看智能体的操作、时间和结果。",
    "Preview HTML reports and pages, then share a link with your team.": "预览HTML报告和页面，通过链接与团队分享。",
    "Agent working history": "智能体的工作记录",
    "Share HTML, pages, and files": "分享HTML、页面和文件",
    "Passwords and API keys, encrypted and ready to use.": "加密保存密码和API密钥，随时可用。",
    "API key": "API密钥",
    "See each action, when it happened, and its result.": "查看每次操作、发生时间和结果。",
    "Share HTML reports and pages with your team.": "与团队分享HTML报告和页面。",
    "Monthly report": "月度报告",
    "Share": "分享",
    "Project update": "项目进展",
    "Page": "页面",
    "Copy link": "复制链接",
    "Link copied": "链接已复制",
    "Your agent signs into services and fills in forms.": "智能体登录服务，填写表单。",
    "Email address": "邮箱地址",
    "Password": "密码",
    "New contact": "添加联系人",
    "Contact name": "姓名",
    "Contact saved": "联系人已保存",
    "Save contact": "保存联系人",
    "Month": "月份",
    "Sales": "销售额",
    "Saved login": "已保存的登录信息",
    "Open website": "打开网站",
    "Run script": "运行脚本",
    "Write file": "写入文件",
    "Step details": "步骤详情",
    "Input": "输入",
    "Output": "输出",
    "File saved": "文件已保存",
    "Shared with your team": "与团队共享",
    "Customer research": "客户调研",
    "Meeting notes": "会议记录",
    "Decisions": "决策记录",
    "Launch checklist": "发布检查清单",
    "Saved to project": "已保存到项目",
    "Project": "项目",
    "Product launch": "产品发布",
    "About this project": "关于此项目",
    "Search by name": "按名称搜索",
    "Links to": "链接到",
    "Mentioned in": "被提及于",
    "Customer directory": "客户数据库",
    "SQLite · 24 records": "SQLite · 24 条记录",
    "Read a file": "读取文件",
    "Write a new file": "写入新文件",
    "Files, ready to use.": "读写文件，随时可用。",
    "Credentials, safely stored.": "安全保存登录凭据。",
    "Your project's knowledge, connected.": "让项目的知识连接起来。",
    "Your agent reads, writes, and organizes files.": "智能体读取、写入并整理文件。",
    "See how Pages and Tables connect within one Project.": "查看同一项目内页面与表格之间的关联。",
    "Explore links within a Project": "查看项目内的链接",

    "File system": "文件系统",
    "Traces": "追踪",
    "Shared knowledge": "共享知识",
    "Open and interact with websites": "打开并操作网站",
    "Run commands and scripts": "运行命令和脚本",
    "Read and write local files": "读写本地文件",
    "Encrypted passwords and keys": "加密保存密码和密钥",
    "Reading 3 notes...":
      "正在读取3份笔记…",
    "Writing summary.md...":
      "正在写入summary.md…",
    "Done. File saved.":
      "完成。文件已保存。",
    "Saved on this computer":
      "保存在这台电脑上",
    "A real browser.":
      "使用真正的浏览器。",
    "A real terminal.":
      "使用真正的终端。",
    "Your agent runs commands, scripts, and tools.":
      "智能体运行命令、脚本和工具。",
    "Agent computer tools":
      "智能体电脑的工具",

    "Browser":
      "浏览器",

    "Open-source transparency": "开源带来的透明度",
    "See how it works. Choose where it runs.": "看得见运行原理，也能选择部署环境。",
    "Agent OS is going open source soon. Once released, you’ll be able to inspect how it handles data and run it in your own cloud environment.": "Agent OS即将开源。发布后，你可以通过源代码了解数据的处理方式，并在自己的云环境中部署和运行。",
    "Inspect the source code": "查看源代码",
    "Run in your own cloud": "在自己的云环境中运行",
    "Agent computer disk": "智能体电脑磁盘",
    "The agent computer’s disk capacity can be increased, but cannot be reduced later.": "智能体电脑的磁盘容量可以增加，但之后无法缩减。",
    "{gb} GB agent computer disk": "智能体电脑磁盘 {gb} GB",
    "Configuration": "配置",
    "Included people are your team members; agents don’t count toward this number. A larger computer lets more agents work at the same time.": "包含人数指团队成员，智能体不计入其中。更大的电脑可以让更多智能体同时工作。",
    "{vcpu} vCPU · {memory} GB memory": "{vcpu} vCPU · {memory} GB 内存",
    "Proposed computer plans from {price}/month · Model usage billed separately": "托管方案每月 {price} 起（拟定）· 模型用量另行计费",
    "For a small team putting its first agents to work.": "适合开始让智能体参与工作的小团队。",
    "Extra person": "增加成员",
    "per person / month": "每人 / 月",
    "per {gb} GB / month": "每 {gb} GB / 月",
    "Cloud storage": "云存储",
    "Always on": "全天运行",
    "per month · Starter / Team": "每月 · 入门版 / 团队版",
    "All prices in USD": "所有价格均以美元计价",
    "{gb} GB cloud storage": "云存储 {gb} GB",
    "Working-hours window: up to {hours} h/day": "每天可设定最长 {hours} 小时的持续运行时段",
    "Every channel, including phone calls": "支持所有渠道，包括电话",
    "Scheduled tasks can run at any hour": "定时任务可在任意时段运行",
    "{seats} people included · {price} per extra person": "含 {seats} 位成员 · 每增加 1 人 {price}",
    "Always on, included in your plan": "已包含全天运行",
    "Always on: {price} / computer / month": "全天运行：{price} / 台 / 月",
    "Every channel. Every plan.": "每个方案，都支持所有渠道。",
    "Browser integration is included on every plan, too.": "所有方案也都支持浏览器集成。",
    "Choose when your computer stays awake": "选择电脑持续运行的时段",
    "On Starter and Team, choose a daily working-hours window in your computer’s time zone. It stays awake during that window and sleeps when idle outside it. This is not a daily usage cap.": "入门版和团队版可按电脑的时区设置每日持续运行时段。时段内保持运行，时段外空闲时休眠。这不是每日使用时长上限。",
    "The Agent OS web app, LINE, Slack, Teams and scheduled tasks can wake it at any hour.": "Agent OS 网页应用、LINE、Slack、Teams 消息以及定时任务都可随时唤醒电脑。",
    "Need replies around the clock?": "需要随时响应？",
    "Lark, Discord, WeChat and phone calls only respond while the computer is awake. Choose always-on for round-the-clock availability on these channels.": "Lark、Discord、WeChat 和电话仅在电脑运行时响应。如需这些渠道随时响应，请选择全天运行。",
    "Phone calls use your own Twilio account. Twilio usage is billed separately.": "电话使用你自己的 Twilio 账户，Twilio 用量另行计费。",
    "More room as your team grows": "随团队成长，按需扩展。",
    "Optional additions to your monthly plan": "可添加到月度方案的选项",
    "Computer upgrades": "电脑升级",
    "Keep your plan and upgrade its computer. The amounts below are added to your monthly plan price; working hours stay the same.": "保留现有方案，升级电脑配置。以下金额为月度方案的附加费用，运行时段规则保持不变。",
    "Monthly computer upgrade prices in USD": "电脑升级月费（美元）",
    "Below included size": "低于方案包含的配置，不可选",
    "Included": "已包含",
    "Work with the same agent, reuse a proven skill, or remix an agent for a new role.": "与团队使用同一个智能体，复用实用技能，或通过 Remix 为新工作创建智能体。",
    "Agent sharing": "共享智能体",
    "One agent. Your whole team.": "同一个智能体，全队一起用。",
    "Give people access to your agent, with permission to chat or edit.": "让团队成员使用你的智能体，并分别设置对话或编辑权限。",
    "Share with selected people or everyone in your agent computer.": "可以分享给指定成员，也可以分享给智能体电脑中的所有人。",
    "Skill sharing": "共享技能",
    "One skill. Many agents.": "一份技能，多个智能体使用。",
    "Turn your team’s know-how into instructions multiple agents can use.": "将团队经验整理为技能，让多个智能体共同使用。",
    "Compare costs": "比较费用",
    "Check renewal terms": "检查续约条款",
    "Recommend next steps": "建议下一步行动",
    "Agents using this skill": "使用此技能的智能体",
    "Remix": "Remix",
    "A proven agent. A new role.": "以现有智能体为起点，创造新成员。",
    "Start from an existing agent and make a separate agent for your work.": "继承现有智能体的指令、工具和技能，创建适合自己工作的新智能体。",
    "Original agent": "原始智能体",
    "Instructions, tools & skills": "继承指令、工具和技能",
    "New agent": "新智能体",
    "ken’s Mori": "ken 的 Mori",
    "Adapted for procurement": "为采购团队调整",
    "Connect your own accounts": "连接自己的账号",
    "The original agent stays as it is.": "原始智能体保持不变。",
    "Connected accounts and chat history aren’t copied to the new agent.": "已连接的账号和聊天记录不会复制到新智能体。",
    "You can allow remix in sharing settings. Agents shared with everyone can always be remixed.": "可在共享设置中允许 Remix。向所有人共享的智能体始终可以被 Remix。",
    "Your agent works where your team does.": "团队在哪里工作，智能体就在哪里协作。",
    "Ask in Slack, Lark, Teams, or wherever your team talks. The same agent gets to work and delivers results right in the conversation.": "在 Slack、Lark、Teams 等团队常用的渠道里提出需求。同一个智能体会完成工作，并在原来的对话中交付成果。",
    "Example conversations": "对话示例",
    "Team group": "团队群聊",
    "Summarize what we need to discuss with the vendor tomorrow.": "整理一下明天与供应商开会时需要确认的问题。",
    "I’ve put the agenda and questions into a short brief for the team.": "已将议程和待确认的问题整理成一份团队简报。",
    "Meeting brief · Markdown": "会议简报 · Markdown",
    "Delivered in this conversation": "已在此对话中交付",
    "Connect through your team’s channels": "通过团队常用的渠道协作",
    "Choose an agent to see what they can do.": "选择一个智能体，了解它能做什么。",
    "View agent details": "查看智能体详情",
    "What this agent can do": "这个智能体能做什么",
    "Areas of expertise": "擅长领域",
    "Make this agent part of your team": "让它加入你的团队",
    "Add it from the Talent pool, then connect the accounts and model access it needs. Your Agent Manager can help with setup.": "从人才库添加智能体后，连接它需要的账号和 AI 模型。智能体管理员也可以协助你完成设置。",
    "We’re ready to work with you.": "我们准备好与你一起工作了。",
    "Meet every specialist": "认识所有专业智能体",
    "Pause animation": "暂停动画",
    "Play animation": "播放动画",
    "Tell Sana what you’d like agents to do for your team. Sana will explain how it could work and, with your permission, pass your request to our team.": "告诉 Sana 你希望智能体为团队做什么。Sana 会介绍实现方式，并在征得你同意后，把你的申请转交给我们的团队。",
    "Using Agent OS for my team": "在团队中使用 Agent OS",
    "Hi Sana,": "你好，Sana：",
    "Here’s what I’d like agents to do for my team:": "我希望智能体为团队做这些工作：",
    "Email Sana": "发邮件给 Sana",
    "Customer support": "客户支持",
    "Your invitation to Agent OS": "申请 Agent OS 邀请",
    "Talk to our team.": "与我们的团队聊聊，",
    "Request your invitation.": "申请你的邀请。",
    "Tell Rosa or Sana about your team and the work you’d like agents to help with. They’ll guide you through requesting an invitation to Agent OS.": "向 Rosa 或 Sana 介绍你的团队，以及希望智能体协助的工作。他们会引导你申请 Agent OS 邀请。",
    "Tell Rosa, Sana or Lin about your team and the work you’d like agents to help with. They’ll guide you through requesting an invitation to Agent OS.": "向 Rosa、Sana 或 Lin 介绍你的团队，以及希望智能体协助的工作。他们会引导你申请 Agent OS 邀请。",
    "Add Lin on LINE and say what you’d like agents to do for your team. Lin will explain how it could work and, with your permission, pass your request to our team.": "在 LINE 上添加 Lin，告诉 Lin 你希望智能体为团队做什么。Lin 会介绍实现方式，并在征得你同意后，把你的申请转交给我们的团队。",
    "LINE agent": "LINE 智能体",
    "Requests opening soon": "即将开放申请",
    "Call Rosa to discuss your team’s needs and request an invitation to Agent OS.": "给 Rosa 打电话，聊聊团队的需求，并申请 Agent OS 邀请。",
    "Reception agent": "接待智能体",
    "Call Rosa": "致电 Rosa",
    "Chat on LINE": "通过 LINE 聊天",
    "Coming soon": "即将推出",
    "We’re preparing invitation requests by phone and messaging. These contact options will open here soon.": "我们正在准备通过电话和消息接收邀请申请，这些联系方式即将在此开放。",
    "Your own agent computer.": "团队专属的智能体电脑。",
    "Protection for data and secrets.": "守护数据与凭据。",
    "A dedicated environment for your team, command sandboxing, and encrypted credential storage help protect the computer you manage.": "团队专属的运行环境、命令沙箱和加密凭据存储，共同保护你管理的智能体电脑。",
    "Security architecture": "安全架构",
    "Architecture illustration": "架构示意",
    "Isolated agent computer": "独立的智能体电脑",
    "A dedicated environment for your team": "团队专属的运行环境",
    "Your agent computer": "你的智能体电脑",
    "Dedicated local storage": "专属本地存储",
    "Files and projects": "文件与项目",
    "Local trace database": "本地运行记录数据库",
    "Detailed execution history": "详细运行记录",
    "Local data persists while the computer sleeps.": "电脑休眠时，本地数据仍会保留。",
    "Each agent computer has its own execution environment and persistent volume. Detailed traces are stored in its local database.": "每台智能体电脑都有自己的运行环境和持久存储。详细运行记录保存在该电脑的本地数据库中。",
    "Agent command sandbox": "智能体命令沙箱",
    "Boundaries around agent commands": "限制命令可访问的范围",
    "Command sandbox": "命令沙箱",
    "On by default": "默认开启",
    "Own files": "自身文件",
    "Permitted projects": "获准访问的项目",
    "Outside the sandbox": "沙箱之外",
    "Other agents’ files · trace database": "其他智能体的文件 · 运行记录数据库",
    "Every agent’s commands run inside this boundary": "智能体的所有命令都在这个边界内运行",
    "The sandbox hides other agents’ folders and the trace database from commands. The agent can work with its own files and permitted projects.": "沙箱让其他智能体的文件夹和运行记录数据库对命令不可见。智能体仍可使用自身文件和获准访问的项目开展工作。",
    "Encrypted Keychain": "加密钥匙串",
    "Credentials stored encrypted": "凭据加密保存",
    "Keychain encrypts saved website passwords and model API keys on your agent computer. Saved website passwords can be filled directly into sign-in forms.": "网站密码和模型 API 密钥加密保存在智能体电脑上。已保存的网站密码可以直接填入登录表单。",
    "Local storage is on your cloud agent computer. Trace archives can also be kept in cloud storage.": "本地存储位于你的云端智能体电脑中。运行记录归档也可以保存在云存储中。",
    "Keychain": "钥匙串",
    "Encrypted storage": "加密保存",
    "Saved password is masked": "已保存的密码不显示",
    "Filled directly in the browser": "直接填入浏览器",
    "Saved passwords are filled directly without appearing in chat.": "直接填入已保存的密码，无需在聊天中显示。",
    "Shows data from {table} · read-only": "显示“{table}”表格的数据 · 只读",
    "Renewal month": "续约月份",
    "Yearly total": "年度合计",
    "Monthly total": "月度合计",
    "We compared three contracts. Start with Northwind, which renews first, and check what the team still uses.": "已比较三份合同。从最先续约的 Northwind 开始，确认团队仍在使用哪些服务。",
    "Contract costs": "合同费用",
    "Work with AI.": "与 AI 完成的工作，",
    "Build assets your team owns.": "成为团队的资产。",
    "Bring text, Tables and Dashboards together on one page. Its Markdown source and the underlying data stay on your cloud agent computer.": "将文字、表格和仪表盘放在同一个页面中。页面的 Markdown 源文件和底层数据都保存在你的云端智能体电脑上。",
    "Table": "表格",
    "Dashboard": "仪表盘",
    "Cost period": "费用显示周期",
    "Yearly": "每年",
    "Monthly": "每月",
    "Markdown connects the work": "用 Markdown 串联成果",
    "Page → Table": "页面 → 表格",
    "Contract records are stored in a local database.": "合同数据保存在本地数据库中。",
    "Page → Dashboard": "页面 → 仪表盘",
    "Visualizes data from the same Table.": "以图表展示同一份表格数据。",
    "Next steps": "下一步",
    "Markdown files": "Markdown 文件",
    "HTML files": "HTML 文件",
    "A local database": "本地数据库",
    "Saved on your agent computer": "保存在你的智能体电脑上",
    "The page your team reads": "团队阅读的页面",
    "Written by your Project Manager": "由你的项目经理撰写",
    "Completed": "已完成",
    "Page history keeps the changes visible": "页面历史记录保留每次变更",
    "The file you own": "属于你的文件",
    "Markdown source": "Markdown 源文件",
    "A real file. The same content.": "同样的内容，真实的文件。",
    "Download this .md example": "下载此 .md 示例",
    "Open agent computer": "打开智能体电脑",
    "Shared agents & skills": "共享智能体与技能",
    "Share people’s access and agents’ know-how": "与成员共享访问权限，让智能体复用经验",
    "Share agents. Reuse your team’s know-how.": "共享智能体，复用团队经验。",
    "Agent and skill sharing example": "智能体与技能共享示例",
    "People and permissions": "成员与权限",
    "Can chat": "可对话",
    "Vendor comparison": "供应商比较",
    "Update the shared skill once. Every agent using it gets the improved instructions.": "更新一次共享技能，所有使用它的智能体都会收到改进后的指令。",
    "Talent pool": "人才库",
    "Talent pool preview": "人才库预览",
    "Add a specialist to your team": "将专业智能体加入团队",
    "Choose a specialist with tools and skills for its role. Add it to your team, then connect any accounts it needs.": "选择具备相应工具和技能的专业智能体，加入团队后，再连接它需要的账号。",
    "Find your next teammate": "寻找下一位团队伙伴",
    "Built for the work you do": "为你的工作而准备",
    "{count} specialists": "{count} 位专业智能体",
    "Builds spreadsheets, documents and slides, and reads PDFs.": "制作电子表格、文档和幻灯片，并阅读 PDF。",
    "Works across Gmail, Calendar, Drive and Docs.": "协同处理 Gmail、日历、Drive 和文档。",
    "Handles Lark / Feishu messages, Docs, Base and Calendar.": "处理 Lark / Feishu 消息、文档、多维表格和日历。",
    "Writes code, fixes bugs and prepares GitHub pull requests.": "编写代码、修复问题，并准备 GitHub 拉取请求。",
    "Browser Ben": "Browser Ben",
    "Browses websites, fills forms and downloads files.": "浏览网站、填写表单并下载文件。",
    "Files receipts and helps with attendance and expenses.": "登记收据，协助处理考勤和费用。",
    "A selection from the Talent pool. Your Agent Manager can find the right specialist or help build what’s missing.": "这里展示了人才库的一部分。智能体管理员可以找到合适的专业智能体，也可以帮你创建所缺少的智能体。",
    "People and agents, in the same project.": "人与智能体，在同一个项目里。",
    "Pages, data and conversations. Your team and agents move work forward together.": "页面、数据和对话。团队与智能体在同一个地方推进工作。",
    "Organize contracts and quotes as a team": "与团队一起整理合同与报价",
    "Keep work together": "工作成果，集中一处",
    "Project outputs": "项目成果",
    "Contract review / Shared page": "合同审查 / 共享页面",
    "What to check before renewal.": "续约前，需要确认什么。",
    "Organize contract terms and usage so your team can decide what to renew.": "整理合同条款和使用情况，让团队一起决定是否续约。",
    "Compare the three contracts": "整理三家供应商的合同条款",
    "Check cancellation notice periods": "确认解约通知期限",
    "Shared table": "共享表格",
    "Mori updated 3 contract records": "Mori 已更新 · 3条合同记录",
    "A view of the Table’s data": "展示表格中的数据",
    "Mori created this from Vendor contracts": "Mori 已创建 · 展示供应商合同表中的数据",
    "Monthly vendor costs": "各供应商的月度费用",
    "{amount} / month": "{amount} / 月",
    "Discussion on this page": "此页面的讨论",
    "Discussion on this table": "此表格的讨论",
    "Discussion on this dashboard": "此仪表盘的讨论",
    "Just now": "刚刚",
    "Update the contract table and create a cost comparison dashboard.": "更新合同表，再创建一个比较费用的仪表盘。",
    "I’ve updated the three contracts and created a dashboard to compare their costs.": "已更新三家供应商的合同数据，并创建了比较费用的仪表盘。",
    "Mori’s work": "Mori 的工作成果",
    "Open the vendor contracts updated by Mori": "打开 Mori 更新的供应商合同表",
    "Open the cost comparison dashboard created by Mori": "打开 Mori 创建的费用比较仪表盘",
    "Table · Updated": "表格 · 已更新",
    "Dashboard · Created": "仪表盘 · 已创建",
    "@mention to update and create": "@提及，即可更新和创建",
    "People and agents as members": "人与智能体，都是成员",
    "Project members": "项目成员",
    "Can edit": "可编辑",
    "Members can read the same project and join its conversations.": "成员可以阅读同一个项目，并参与其中的讨论。",
    "Invite a teammate to share the conversation so far and pick up where you left off with the same agent.": "邀请同事加入，共享已有的对话，与同一个智能体接着聊。",
    "Compare the three vendor quotes.": "比较这三家供应商的报价。",
    "Northwind costs the least — a difference of $8,400 a year.": "Northwind最便宜，每年相差8,400美元。",
    "See who said what": "一眼看清谁说了什么",
    "What is the cancellation notice period?": "需要提前多久通知解约？",
    "I’ll check the cancellation terms in the three contracts we just compared.": "我会从刚才比较的三份合同中继续确认解约条款。",
    "Same agent. Shared context.": "与同一个智能体接着聊",
    "Choose who can join": "选择与谁共享",
    "Added members can read this thread and chat with the agent.": "加入的成员可以阅读此话题，并与智能体对话。",
    "The creator remains the owner.": "创建者仍是所有者。",
    "Shared conversation example": "共享话题对话示例",
    "Thread access example": "话题访问权限示例",
    "Terminal": "终端",
    "Mon": "一",
    "Tue": "二",
    "Wed": "三",
    "Thu": "四",
    "Fri": "五",
    "Sat": "六",
    "Sun": "日",
    "A browser, a terminal, files, and scheduled tasks. Give your agents a computer where work can move forward.": "浏览器、终端、文件和定时任务。为团队的智能体提供一台能推进工作的电脑。",
    "Invoices": "账单",
    "Signed in": "已登录",
    "Overdue": "逾期",
    "Days overdue": "逾期天数",
    "14d": "14天",
    "9d": "9天",
    "3d": "3天",
    "A real browser": "真实的浏览器",
    "Sign in through the keychain. Agents work on websites without seeing the password.": "通过钥匙串登录。智能体可以在网站上工作，无需看到密码。",
    "3 reminders drafted": "已拟好3封催款提醒",
    "Run commands": "运行命令",
    "CLI tools, scripts, and code. Agents can run the tools the job needs.": "CLI工具、脚本和代码。让智能体运行工作所需的工具。",
    "Local storage": "本地存储",
    "Saved": "已保存",
    "Files that stay": "留下工作的文件",
    "Keep work in local storage. The next task starts from what’s already there.": "将成果保存在本地存储中。下一项工作，从已有进度继续。",
    "Tasks": "任务",
    "Review overdue invoices": "检查逾期账单",
    "Every Monday · repeats": "每周一 · 重复执行",
    "Work on a schedule": "把定期工作交给智能体",
    "Set the time and let an agent handle the recurring task.": "设定时间，让智能体按计划执行重复任务。",
    "Personal and conversation files stay separate, with access scoped to the people involved.": "个人和会话文件分别保存，访问权限限定在相关成员范围内。",
    "Browser dashboard at portal.example/invoices, signed in through the keychain. Sample invoice summary: 12 invoices, 3 overdue. Bar chart: Acme Billing 14 days overdue, Globex Support 9 days, Northwind CRM 3 days.": "浏览器看板示例：12张账单中有3张逾期。Acme逾期14天，Globex逾期9天，Northwind逾期3天。",
    "Terminal preview running a script and drafting three reminders": "终端运行脚本并拟好3封催款提醒的示例。",
    "Local storage preview with chase-overdue.md, a Markdown file, alongside a Python script, an invoice CSV, and saved reminder drafts": "在本地存储中保存Markdown文件、Python脚本、CSV和催款草稿的示例。",
    "Task preview scheduled for every Monday at nine in the morning": "每周一上午9点执行任务的示例。",
    "Selected people": "指定成员",
    "Hosted plans · Proposed pricing":
      "托管方案 · 拟议定价",
    "Enterprise":
      "企业版",
    "For larger teams or specific deployment needs. Talk with us about computer capacity, storage, onboarding and support.":
      "适合大型团队或有特定部署需求的组织。欢迎与我们讨论电脑配置、存储、部署协助和支持。",
    "Custom pricing":
      "定制报价",
    "Contact us":
      "联系我们",
    "Open source & self-hosting":
      "开源与自行部署",
    "Release in preparation":
      "发布筹备中",
    "Agent OS is going open source soon. Once released, you’ll be able to run it in your own cloud environment.":
      "Agent OS即将开源。发布后，你可以在自己的云环境中部署和使用。",
    "Projects":
      "项目",
    "Dashboards":
      "仪表盘",
    "Example project":
      "示例项目",
    "2 people + 1 agent":
      "2人 + 1个智能体",
    "Contract review notes":
      "合同评估笔记",
    "Vendor contracts":
      "供应商合同",
    "Compare contract costs":
      "比较合同费用",
    "Confirm which tools the team still uses before renewing.":
      "续约前，确认团队仍在使用哪些工具。",
    "Monthly cost":
      "月费",
    "Computer":
      "电脑",
    "Swipe to explore features":
      "左右滑动查看功能",
    "Previous feature":
      "上一个功能",
    "Next feature":
      "下一个功能",
    "Product":
      "产品",
    "Security":
      "安全",
    "Pricing":
      "价格",
    "Request an invite":
      "申请邀请",
    // The Mac app (mac.tsx, and the hero and closing section while the download is on).
    "Download for Mac": "下载 Mac 版",
    "Free Mac app for Apple silicon, macOS 26 or later · Proposed Cloud plans from {price}/month":
      "Mac 应用免费（Apple 芯片，macOS 26 或更高版本）· 托管方案每月 {price} 起（拟定）",
    "Agent OS for Mac · Free": "Agent OS for Mac · 免费",
    "Turn your Mac": "把你的 Mac",
    "The Mac app is all of Agent OS in one download. Your agents, chats and files are kept on your Mac.":
      "Mac 应用把完整的 Agent OS 装进一次下载。智能体、对话和文件都保存在你的 Mac 上。",
    "Free to use. You bring the AI model, with your own API key.":
      "免费使用。AI 模型由你自备，使用你自己的 API 密钥。",
    "Your agents work while the app is running on your Mac.":
      "应用在你的 Mac 上运行时，智能体就在工作。",
    "Talk to your agents from Slack, Lark, Discord and WeChat.":
      "可以在 Slack、Lark、Discord 和 WeChat 里与智能体对话。",
    "Agent OS Cloud is for teams: one agent computer everyone signs in to, with LINE, email and phone as well.":
      "团队使用请选 Agent OS Cloud：所有人登录同一台智能体电脑，还支持 LINE、邮件和电话。",
    "Apple silicon · macOS 26 or later · The first start downloads about 2 GB":
      "Apple 芯片 · macOS 26 或更高版本 · 首次启动时下载约 2 GB",
    "Menu":
      "菜单",
    "Turn a cloud computer":
      "把云电脑",
    "into an agent computer.":
      "变成智能体电脑。",
    "Awake":
      "运行中",
    "Agent OS powers a computer where your team and AI agents work together—with a browser, files, tools, and shared knowledge.":
      "Agent OS 是智能体电脑的操作系统，让团队与 AI 智能体共同工作。\n浏览器、文件、工具和共享知识，为团队的工作提供支持。",
    "Admin Agent":
      "管理者",
    "Project Manager":
      "项目经理",
    "Agent Manager":
      "智能体经理",
    "The agent computer":
      "智能体电脑",
    "One computer for your team’s agents.":
      "一台电脑，供团队的智能体使用。",
    "12 invoices · 3 overdue":
      "12 张账单 · 3 张逾期",
    "Everywhere your team works":
      "团队在哪，智能体就在哪",
    "Share the latest vendor report.":
      "分享最新的供应商报告。",
    "Here’s the report, refreshed with this morning’s numbers.":
      "这是用今早的数据更新后的报告。",
    "Vendor review · PDF":
      "供应商评估 · PDF",
    "Put our vendor costs into a comparison table.":
      "把各家供应商的费用整理成对比表。",
    "I’ve organized the costs by vendor, with monthly and yearly totals.":
      "已按供应商整理费用，并汇总月度和年度金额。",
    "Cost comparison · CSV":
      "费用对比 · CSV",
    "Phone calls":
      "电话",
    "Vendor research":
      "供应商调研",
    "Pages":
      "页面",
    "Tables":
      "表格",
    "Vendor":
      "供应商",
    "Renewal":
      "续费日",
    "Owner":
      "所有者",
    "A computer for your team.":
      "为团队选择一台电脑。",
    "Choose how you pay for AI.":
      "灵活选择 AI 的付费方式。",
    "These plans are for Agent OS Cloud, our managed hosting service. Each includes one dedicated agent computer and Agent OS. AI model usage is billed separately.":
      "以下为 Agent OS Cloud 的托管方案，由我们负责运行维护。每个方案包含一台专用智能体电脑和 Agent OS，AI 模型使用费另计。",
    "Starter":
      "入门版",
    "/computer/month":
      "／台／月",
    "Most teams":
      "多数团队",
    "Team":
      "团队版",
    "For putting agents in the channels your team already lives in.":
      "适合把智能体放进团队本来就在的渠道里。",
    "Always-on agent computer":
      "持续运行的智能体电脑",
    "Scale":
      "规模版",
    "For a team whose agents run throughout the day.":
      "适合智能体全天参与工作的团队。",
    "AI model usage, billed separately":
      "AI 模型使用费，单独计费",
    "Use your own API keys":
      "使用自己的 API 密钥",
    "Connect an API key from a supported provider. Your provider bills you directly for model usage.":
      "连接支持的模型提供商的 API 密钥，模型使用费由提供商直接收取。",
    "Agent OS model credits":
      "Agent OS AI 额度",
    "Planned option":
      "计划提供",
    "We plan to offer prepaid model usage through Agent OS, without your own API key. Supported models and rates will be confirmed before purchase.":
      "计划支持在 Agent OS 预付购买模型用量，无需自行准备 API 密钥。支持的模型和费率将在购买前说明。",
    "Start with four agents.":
      "从四位智能体开始，",
    "Put them to work.":
      "一起开展工作。",
    "We’re welcoming a few teams at a time. Four built-in agents help you get started and keep work moving.":
      "我们正在逐步邀请团队加入。四位内置智能体会协助你完成初始设置，并推进日常工作。",
    "Your personal agent":
      "你的专属智能体",
    "For your agent computer":
      "支持整台智能体电脑",
    "Edits Pages, manages Tables and creates Dashboards to move your projects forward.":
      "编辑页面、管理数据表、创建仪表盘，推动项目进展。",
    "Creates new agents, evaluates and improves existing ones, and configures their tools and skills for the job.":
      "创建新的智能体，评估并改进现有智能体，并根据工作需求配置工具和技能。",
    "Helps check agent activity, storage and your computer’s operation.":
      "协助检查智能体活动、存储使用及电脑运行状况。",
    "Company":
      "公司",
    "Agent OS is developed by {company}, where more than 100 agents support the team.":
      "Agent OS 由 {company} 开发。公司内部有超过 100 个智能体为团队提供支持。",
    "Funfo Inc.":
      "Funfo Inc.",
    "Company info":
      "公司信息",
    "© 2026 Funfo Inc.":
      "© 2026 Funfo Inc.",
    "Privacy Policy":
      "隐私政策",
    "Terms of Service":
      "服务条款",
    "Sign in":
      "登录",
    "See how it works":
      "看看它如何工作",
    "Language":
      "语言",
    "Close":
      "关闭",
    "For people and AI to work as a team":
      "让人与AI，作为团队一起行动。",
    "A browser, terminal and files that stay":
      "浏览器、终端和持久保存的文件",
    "Chat, Lark, LINE, Slack, Teams, phone":
      "聊天、Lark、LINE、Slack、Teams、电话",
    "Message Mori…":
      "给 Mori 发送消息…",
    "Vendor consolidation quotes":
      "供应商整合报价",
    "Shared":
      "已共享",
    "ken joined this thread":
      "ken 加入了此会话",
    "Access":
      "访问权限",
    "Search members":
      "搜索成员",
    "Vendor consolidation":
      "供应商整合",
    "Members":
      "成员",
    "People":
      "人员",
    "Agents":
      "智能体",
    "Agent":
      "智能体",
    "Shared threads":
      "共享会话",
    "Add a teammate; they get the same agent":
      "添加一位同事，他用上的是同一个智能体",
    "Shared projects":
      "共享项目",
    "People and agents in one member list":
      "人和智能体，同在一份成员名单里",
    "Share conversations and knowledge, and move Projects forward together. Reach your agents from your usual chat tools, with one agent computer supporting your team’s work.":
      "共享会话和知识，一起推进项目。从常用聊天工具联系智能体，由一台智能体电脑支持团队的工作。",
    "People and agents, in the same thread.":
      "人与智能体，在同一个会话里。",
    "Add an agent that already knows the job":
      "把已经会干这活的智能体，加进团队",
    "Productivity":
      "生产力",
    "Communication":
      "沟通",
    "Coding":
      "编程",
    "Back office":
      "后台事务",
    "Google Workspace Sam":
      "Google Workspace Sam",
    "Office Nina":
      "Office Nina",
    "Lark Leo":
      "Lark Leo",
    "Codex Ada":
      "Codex Ada",
    "freee ふみ":
      "freee ふみ",
  },
};

/** The people-and-agents view, separate from the Team pricing plan (团队版). */
export const LANDING_TEAM_LABEL: Record<Locale, string> = {
  en: "Team",
  ja: "チーム",
  "zh-CN": "团队",
};

/** Tab title and share description, one per locale (metadata never renders through a hook). */
// The titles carry the hero's headline. Keep them in step when the headline changes.
export const LANDING_META: Record<Locale, { title: string; description: string }> = {
  en: {
    title: "Agent OS — turn a cloud computer into an agent computer",
    description:
      "Agent OS powers a computer where your team and AI agents work together—with a browser, files, tools, and shared knowledge.",
  },
  ja: {
    title: "Agent OS — クラウドコンピューターを、エージェントコンピューターに。",
    description: "Agent OSは、人とAIエージェントがともに働く、エージェントコンピューターのためのOSです。ブラウザー、ファイル、ツール、知識を備え、チームの仕事を支えます。",
  },
  "zh-CN": {
    title: "Agent OS — 把云电脑变成智能体电脑。",
    description: "Agent OS 是智能体电脑的操作系统，让团队与 AI 智能体共同工作。浏览器、文件、工具和共享知识，为团队的工作提供支持。",
  },
};

/** Written per language by `scripts/gen-landing-share-assets.mts`; re-run it when the hero changes. */
export const LANDING_SHARE_CARD_SIZE = { width: 1200, height: 630 };

export function landingShareCardUrl(locale: Locale): string {
  return `/images/share/agent-os-${locale}.png`;
}
