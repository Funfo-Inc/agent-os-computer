import { publishedRuntimeReleaseNotes, type RuntimeReleaseNote } from "@/lib/runtime/release-notes";

export type AgentOsRelease = {
  id: string;
  date: string;
  copy: RuntimeReleaseNote["copy"];
} & ({ kind: "app" } | { kind: "computer"; version: string });

/** App entries ship with the code they describe; add one for each user-facing release. */
export const APP_RELEASE_NOTES: readonly AgentOsRelease[] = [
  {
    id: "2026-12-13-mac-agent-commands-sign-in",
    kind: "app",
    date: "2026-12-13",
    copy: {
      en: {
        title: "Mac app: an agent's commands can no longer sign in as you",
        changes: [
          "In the next Mac app, a command an agent runs on your Mac can no longer sign in to Agent OS as you or open its database. Only the Mac itself is let in, and the sign-in service sends no codes by email.",
          "Browsers you allowed to use this Mac from other devices must be allowed once more after the update.",
          "The update needs the new Mac app. Until it is installed, the update window offers the download instead.",
        ],
      },
      ja: {
        title: "Mac アプリ：エージェントのコマンドがあなたとしてサインインできなくなりました",
        changes: [
          "次の Mac アプリでは、エージェントが Mac で実行するコマンドが、あなたとして Agent OS にサインインしたり、データベースを開いたりできなくなります。入れるのは Mac 自身だけで、サインインサービスはメールでコードを送りません。",
          "ほかのデバイスからこの Mac を使うために許可したブラウザーは、更新後にもう一度許可が必要です。",
          "この更新には新しい Mac アプリが必要です。インストールするまで、更新ウィンドウではダウンロードを案内します。",
        ],
      },
      "zh-CN": {
        title: "Mac 应用：智能体的命令无法再以你的身份登录",
        changes: [
          "在下一版 Mac 应用中，智能体在 Mac 上运行的命令无法再以你的身份登录 Agent OS，也无法打开它的数据库。只有 Mac 本身可以进入，登录服务也不再通过邮件发送验证码。",
          "为从其他设备使用这台 Mac 而允许过的浏览器，更新后需要再允许一次。",
          "此更新需要新版 Mac 应用。安装之前，更新窗口会改为提供下载。",
        ],
      },
    },
  },
  {
    id: "2026-12-13-signin-allowed-sites",
    kind: "app",
    date: "2026-12-13",
    copy: {
      en: {
        title: "Choose the sites each website sign-in may be typed on",
        changes: [
          "When an agent wants to type a saved password on a site the sign-in isn't allowed on, the chat shows a card with the sign-in, the site it was saved for and the site asking now. Allow lets the agent try again; Don't allow keeps the password off that site. Only the agent's owner sees the buttons.",
          "Settings → Keychain lists each sign-in's allowed sites, and its owner can add or remove them there.",
          "The sign-in card now says which site the password will be typed on once you save it.",
          "Settings → Keychain and an agent's page no longer show any characters of a saved website password. Before, they showed its first and last four.",
          "Choosing sites needs agent computer 0.396.0.",
        ],
      },
      ja: {
        title: "ウェブサイトのサインイン情報ごとに、入力してよいサイトを選べるようになりました",
        changes: [
          "許可されていないサイトでエージェントが保存したパスワードを入力しようとすると、チャットにカードが表示されます。カードには、サインイン情報、保存時のサイト、いま入力を求めているサイトが表示されます。「許可」でエージェントがもう一度試し、「許可しない」でそのサイトにはパスワードを入力しません。ボタンが表示されるのはエージェントの所有者だけです。",
          "「設定 → キーチェーン」に、サインイン情報ごとの許可済みサイトが表示されます。所有者はそこでサイトを追加・削除できます。",
          "サインインカードに、保存するとどのサイトでパスワードが入力されるかが表示されるようになりました。",
          "「設定 → キーチェーン」とエージェントのページで、保存したウェブサイトのパスワードの文字が一切表示されなくなりました。これまでは最初と最後の 4 文字が表示されていました。",
          "サイトの選択には、エージェントコンピューター 0.396.0 が必要です。",
        ],
      },
      "zh-CN": {
        title: "可以为每个网站登录信息选择允许输入的网站",
        changes: [
          "当智能体要在登录信息未被允许的网站上输入保存的密码时，聊天中会显示一张卡片，列出登录信息、保存时的网站和当前请求的网站。点击“允许”让智能体重试；点击“不允许”则不会在该网站上输入密码。只有智能体的所有者能看到这些按钮。",
          "“设置 → 钥匙串”会列出每个登录信息允许的网站，所有者可以在那里添加或移除网站。",
          "登录卡片现在会说明保存后密码将在哪个网站上输入。",
          "“设置 → 钥匙串”和智能体页面不再显示保存的网站密码中的任何字符。此前会显示前四个和后四个字符。",
          "选择网站需要智能体电脑 0.396.0。",
        ],
      },
    },
  },
  {
    id: "2026-12-13-html-pages",
    kind: "app",
    date: "2026-12-13",
    copy: {
      en: {
        title: "Reports, guides and dashboards together in Pages",
        changes: [
          "Open Pages to find Project documents and dashboards. Existing links still work.",
          "On new HTML Pages, zoom into portrait or landscape sheets, quote text in a discussion, download the document or print a sheet.",
          "Pin one sheet beside its Page chat in this browser. You can keep a checklist or chart in view while you talk.",
        ],
      },
      ja: {
        title: "レポート、ガイド、ダッシュボードを「ページ」に集約",
        changes: [
          "プロジェクトの文書とダッシュボードが「ページ」に並びます。以前のリンクも引き続き使えます。",
          "新しい HTML ページでは、縦向き・横向きの用紙を拡大し、選択した文章をチャットに引用できます。文書のダウンロードや 1 枚ずつの印刷もできます。",
          "このブラウザーで、ページ内の 1 枚をそのページのチャットに固定できます。チェックリストやグラフを見ながら話せます。",
        ],
      },
      "zh-CN": {
        title: "在「页面」中查看报告、指南和仪表盘",
        changes: [
          "项目文档和仪表盘都在「页面」中，原来的链接仍然有效。",
          "新的 HTML 页面支持缩放纵向和横向纸张、在讨论中引用所选文字、下载整份文档或单页打印。",
          "在此浏览器中，可以把其中一页固定在该文档的聊天旁，边讨论边查看清单或图表。",
        ],
      },
    },
  },
  {
    id: "2026-12-12-files-empty-state-language",
    kind: "app",
    date: "2026-12-12",
    copy: {
      en: {
        title: "An empty Files panel now speaks your language",
        changes: [
          "Beside a chat with an agent that hasn't saved any files, the Files panel showed its \"Empty\" line in English even when Agent OS was set to Japanese or Chinese. It now follows your language, and so does the line shown when no agent is selected.",
        ],
      },
      ja: {
        title: "空のファイルパネルが設定した言語で表示されるように",
        changes: [
          "まだファイルを保存していないエージェントとのチャットで、横のファイルパネルに出る「空です」の一文が、Agent OS を日本語や中国語に設定していても英語で表示されていました。設定した言語で表示されるようになりました。エージェントが選択されていないときの一文も同様です。",
        ],
      },
      "zh-CN": {
        title: "空的文件面板现在按你的语言显示",
        changes: [
          "在与尚未保存任何文件的智能体聊天时，旁边文件面板中的“空”提示即使在 Agent OS 设为日语或中文时也显示为英文。现在会按你设置的语言显示，未选择智能体时的提示也一样。",
        ],
      },
    },
  },
  {
    id: "2026-12-12-keychain-safety",
    kind: "app",
    date: "2026-12-12",
    copy: {
      en: {
        title: "Security fixes for sign-ins, specialists, manager agents and the ChatGPT plan",
        changes: [
          "Saving a key in Settings → Keychain no longer sends other members' website sign-ins back to your browser. The page never showed them, but the browser received each sign-in's username, its site and a few characters of its password.",
          "After you give one of your specialists to someone else, pressing Update on that specialist no longer changes it or makes you its owner again.",
          "After you give your Agent Manager or Project Manager to someone else, it is no longer reset or made yours again when you join through another invitation or an admin sets up members' managers, and it is no longer added to your Projects as your Project Manager.",
          "Members now see the email of the ChatGPT account the agent computer uses partly hidden. Owners and admins still see it in full.",
          "Visitors chatting with an agent embedded in another website now see the connections of their own copy of the agent only. Before, they could also read the connections of the team's shared agents.",
        ],
      },
      ja: {
        title: "サインイン情報、スペシャリスト、マネージャーエージェント、ChatGPT プランのセキュリティ修正",
        changes: [
          "設定 → キーチェーンでキーを保存したとき、ほかのメンバーのサイトのサインイン情報がブラウザに送り返されなくなりました。画面には表示されていませんでしたが、各サインイン情報のユーザー名、サイト、パスワードの一部の文字がブラウザに届いていました。",
          "自分のスペシャリストをほかの人に渡したあと、そのスペシャリストで「更新」を押しても、内容が変わったり、自分が所有者に戻ったりしなくなりました。",
          "自分のエージェントマネージャーまたはプロジェクトマネージャーをほかの人に渡したあと、別の招待から参加したときや管理者がメンバーのマネージャーを設定したときに、それがリセットされたり自分の所有に戻ったりしなくなりました。また、自分のプロジェクトマネージャーとして自分のプロジェクトに追加されることもなくなりました。",
          "エージェントコンピューターが使う ChatGPT アカウントのメールアドレスは、メンバーには一部を隠して表示されるようになりました。オーナーと管理者には、これまでどおりすべて表示されます。",
          "ほかのウェブサイトに埋め込まれたエージェントとチャットする訪問者が見られる接続は、自分用のエージェントのコピーのものだけになりました。これまでは、チームの共有エージェントの接続も読めました。",
        ],
      },
      "zh-CN": {
        title: "登录信息、专家智能体、经理智能体和 ChatGPT 套餐的安全修复",
        changes: [
          "在设置 → 钥匙串中保存密钥时，不再把其他成员的网站登录信息发回你的浏览器。页面上从未显示这些信息，但浏览器会收到每条登录信息的用户名、网站以及密码中的几个字符。",
          "你把自己的专家智能体交给别人之后，在该专家智能体上点击“更新”不会再修改它，也不会让你重新成为它的所有者。",
          "你把自己的智能体经理或项目经理交给别人之后，当你通过另一份邀请加入、或管理员为成员设置经理智能体时，它不会再被重置或重新归你所有，也不会再作为你的项目经理被加入你的项目。",
          "成员现在看到的智能体电脑所用 ChatGPT 账号的邮箱会部分隐藏。所有者和管理员仍能看到完整邮箱。",
          "在其他网站中与嵌入的智能体聊天的访客，现在只能看到自己那份智能体副本的连接。此前，他们还能读取团队共享智能体的连接。",
        ],
      },
    },
  },
  {
    id: "2026-12-12-report-preview-blank-dark",
    kind: "app",
    date: "2026-12-12",
    copy: {
      en: {
        title: "Report previews in chat no longer come up blank in dark mode",
        changes: [
          "In dark mode, an HTML report linked in a reply could show as a short empty box instead of the report, in a chat and in the Inbox. The preview loaded the report twice in a row, once for each theme, and the browser left the second load blank. It now loads once, in the theme you use.",
          "The same fix covers everything that loads the same way: the visuals an agent presents, HTML an agent shows in a reply, and an agent's profile card.",
        ],
      },
      ja: {
        title: "ダークモードでチャットのレポートのプレビューが空白になる問題を修正",
        changes: [
          "ダークモードで、返信内でリンクされた HTML レポートが、チャットや受信箱で、レポートの代わりに低い空の枠として表示されることがありました。プレビューがレポートをテーマごとに 1 回ずつ、続けて 2 回読み込み、ブラウザーが 2 回目を空白のままにしていたためです。お使いのテーマで 1 回だけ読み込むようになりました。",
          "同じ仕組みで読み込むもの、つまりエージェントが表示するビジュアル、エージェントが返信内に表示する HTML、エージェントのプロフィールカードにも同じ修正が入っています。",
        ],
      },
      "zh-CN": {
        title: "修复深色模式下聊天中的报告预览显示为空白的问题",
        changes: [
          "在深色模式下，回复中链接的 HTML 报告，在聊天和收件箱中有时会显示为一个很矮的空白框，而不是报告内容。原因是预览把报告连续加载了两次（每个主题各一次），而浏览器把第二次加载留成了空白。现在只加载一次，并直接使用你当前的主题。",
          "以同样方式加载的内容也一并修复：智能体展示的可视化内容、智能体在回复中显示的 HTML，以及智能体的资料卡。",
        ],
      },
    },
  },
  {
    id: "2026-12-12-report-preview-stuck-loading",
    kind: "app",
    date: "2026-12-12",
    copy: {
      en: {
        title: "Report previews in chat no longer stay on \"Loading visual…\"",
        changes: [
          "An HTML report linked in a reply could stay on \"Loading visual…\" after a chat opened, and appeared only after a reload or after scrolling away and back. It now loads every time. The same fix covers the visuals an agent presents, maps, file thumbnails in a chat's Files list, and files attached to a group message.",
          "In current browsers, a preview starts loading shortly before it scrolls into view, so it is more often ready when you reach it.",
        ],
      },
      ja: {
        title: "チャットのレポートのプレビューが「ビジュアルを読み込み中…」のまま止まる問題を修正",
        changes: [
          "返信内でリンクされた HTML レポートが、チャットを開いたあと「ビジュアルを読み込み中…」のまま止まり、再読み込みするか、一度スクロールで画面の外に出して戻すまで表示されないことがありました。毎回読み込まれるようになりました。エージェントが表示するビジュアル、地図、チャットのファイル一覧のサムネイル、グループのメッセージに添付されたファイルにも同じ修正が入っています。",
          "最新のブラウザーでは、プレビューが画面に入る少し前に読み込みを始めるため、スクロールして届いたときに表示済みになっていることが増えます。",
        ],
      },
      "zh-CN": {
        title: "修复聊天中的报告预览停在“正在加载可视化内容…”的问题",
        changes: [
          "回复中链接的 HTML 报告，在打开聊天后有时会一直停在“正在加载可视化内容…”，要刷新页面，或者滚动到别处再滚回来才会显示。现在每次都会加载。智能体展示的可视化内容、地图、聊天文件列表中的缩略图，以及群组消息中附带的文件，也一并修复。",
          "在较新的浏览器中，预览会在即将滚动到屏幕内之前就开始加载，滚动到它时更常已经显示出来。",
        ],
      },
    },
  },
  {
    id: "2026-12-12-gpt-6-3-astra",
    kind: "app",
    date: "2026-12-12",
    copy: {
      en: {
        title: "GPT-6.3 Astra in the model picker, and a shorter list with a ChatGPT subscription",
        changes: [
          "You can now pick GPT-6.3 Astra, OpenAI's newest frontier model, for an agent, on your OpenAI API key or your connected ChatGPT subscription. It works on every agent computer. Codex Ada's model menu lists it too.",
          "When a ChatGPT subscription is connected, the model picker folds the OpenAI API models into one row, since your subscription runs the same models. Click the row to open it. It starts open when the agent is on one of those models.",
        ],
      },
      ja: {
        title: "モデルの選択肢に GPT-6.3 Astra を追加、ChatGPT サブスクリプション接続時は一覧を短く",
        changes: [
          "エージェントのモデルとして、OpenAI の最新のフロンティアモデル GPT-6.3 Astra を選べるようになりました。OpenAI の API キーでも、接続済みの ChatGPT サブスクリプションでも使え、すべてのエージェントコンピューターで動作します。Codex Ada のモデルメニューにも追加しました。",
          "ChatGPT サブスクリプションが接続されているときは、サブスクリプションで同じモデルを使えるため、モデルの選択肢の OpenAI API のモデルを 1 行にまとめて表示します。行をクリックすると開きます。エージェントがそのいずれかのモデルを使っているときは、開いた状態で表示されます。",
        ],
      },
      "zh-CN": {
        title: "模型选择中新增 GPT-6.3 Astra，连接 ChatGPT 订阅后列表更短",
        changes: [
          "现在可以为智能体选择 OpenAI 最新的前沿模型 GPT-6.3 Astra，使用你的 OpenAI API 密钥或已连接的 ChatGPT 订阅均可，所有智能体电脑都能使用。Codex Ada 的模型菜单中也已加入。",
          "连接了 ChatGPT 订阅时，由于订阅可以运行相同的模型，模型选择中的 OpenAI API 模型会收起为一行。点击这一行即可展开。智能体正在使用其中某个模型时，它会默认展开。",
        ],
      },
    },
  },
  {
    id: "2026-12-11-tasks-for-people",
    kind: "app",
    date: "2026-12-11",
    copy: {
      en: {
        title: "Tasks for people: due dates, a done notice, and a Tasks tab in three groups",
        changes: [
          "The Tasks tab in Agent HQ now groups tasks into For me, Waiting on others, and Agents' tasks. People's tasks show who they are from or who they wait on, and when they are due, with overdue ones first and in red.",
          "A task for a person has a Due date on its page, where the unused Start at and Repeat rows were.",
          "When the person you gave a task to marks it done, you hear it in your inbox and by email.",
          "The notice for a task given to you now says who gave it to you, instead of saying you were mentioned.",
          "The All tasks page has one switch for its three views (Calendar, By assignee, List), and its title, buttons and calendar line up in one column. A person's task shows as due or overdue on the calendar and in the list, with their picture, and a repeating schedule reads in words such as \"Every day at 23:00\". On a phone the calendar opens on today.",
          "New task on the All tasks page opens a chat with your Project Manager beside the page. Say who should do what and by when: it gives the task to a person with a due date, or puts it on an agent's schedule. The form opens only when you have no Project Manager.",
        ],
      },
      ja: {
        title: "人へのタスク: 期限、完了のお知らせ、3 つに分かれたタスクタブ",
        changes: [
          "エージェント HQ のタスクタブが「自分のタスク」「依頼中」「エージェントのタスク」の 3 つに分かれました。人へのタスクには、誰からの依頼か（または誰の作業待ちか）と期限が表示され、期限切れのものは赤字で先頭に並びます。",
          "人へのタスクのページに「期限」が表示されるようになりました。使われていなかった「開始日時」と「繰り返し」の欄の代わりです。",
          "タスクを依頼した相手がそれを完了にすると、受信箱とメールでお知らせが届きます。",
          "タスクが届いたときのお知らせは、「メンションされました」ではなく、誰から届いたかを伝えるようになりました。",
          "「すべてのタスク」ページの表示切り替えが 1 つになり（カレンダー・担当別・リスト）、タイトル・ボタン・カレンダーが同じ幅に揃いました。人へのタスクは、カレンダーとリストに担当者の写真つきで「期限」または「期限切れ」と表示され、繰り返しの設定は「毎日 23:00」のような言葉で表示されます。スマートフォンではカレンダーが今日の表示で開きます。",
          "「すべてのタスク」ページの「新規タスク」を押すと、ページの横にプロジェクトマネージャーとのチャットが開きます。誰が、何を、いつまでにやるかを書くと、人には期限つきのタスクとして渡し、エージェントの作業ならそのエージェントのスケジュールに入れます。フォームが開くのは、プロジェクトマネージャーがいないときだけです。",
        ],
      },
      "zh-CN": {
        title: "给人的任务：截止时间、完成通知，以及分成三组的任务标签页",
        changes: [
          "智能体 HQ 的任务标签页现在分为“我的任务”“等待他人”和“智能体的任务”三组。给人的任务会显示是谁交代的（或在等谁完成）以及截止时间，已逾期的排在最前并显示为红色。",
          "给人的任务页面上现在有“截止时间”，取代了原先用不上的“开始时间”和“重复”两行。",
          "你交代任务的人把它标记为完成时，你会在收件箱和邮件中收到通知。",
          "收到任务时的通知现在会说明是谁交给你的，而不再说你被提及了。",
          "“全部任务”页面现在只有一个视图切换（日历、按负责人、列表），标题、按钮和日历对齐在同一列。给人的任务会在日历和列表中带着负责人的头像显示为“截止时间”或“已逾期”，重复设置以“每天 23:00”这样的文字显示。在手机上，日历会先打开今天。",
          "在“全部任务”页面点“新建任务”，会在页面旁打开与你的项目经理的对话。写下谁来做、做什么、什么时候完成：交给人时，它会带上截止时间交给对方；交给智能体时，它会排进该智能体的计划。只有在你没有项目经理时才会打开表单。",
        ],
      },
    },
  },
  {
    id: "2026-12-11-mac-window-language",
    kind: "app",
    date: "2026-12-11",
    copy: {
      en: {
        title: "Mac app: its setup and update window speaks your Mac's language",
        changes: [
          "In the next Mac app, the window it shows while Agent OS sets up, starts, updates, restarts or stops is in your Mac's language: English, Japanese or Simplified Chinese, from System Settings → General → Language & Region. Other languages show English.",
          "While an update installs, the window now names the step under way (preparing your agent computer, opening your chats and files, starting your agents) instead of technical lines.",
          "The app's update window (Install and Relaunch) already followed your Mac's language, and Agent OS itself keeps the language you chose in Settings.",
        ],
      },
      ja: {
        title: "Mac アプリ：セットアップと更新のウィンドウが Mac の言語で表示されます",
        changes: [
          "次の Mac アプリでは、Agent OS のセットアップ、起動、更新、再起動、停止のときに表示されるウィンドウが、Mac の言語（「システム設定 → 一般 → 言語と地域」）で表示されます。英語、日本語、簡体字中国語に対応し、それ以外の言語では英語で表示されます。",
          "更新のインストール中は、技術的なメッセージの代わりに、いま進んでいる手順（エージェントコンピューターの準備、チャットとファイルを開く、エージェントの起動）が表示されるようになりました。",
          "アプリ自体の更新ウィンドウ（「インストールして再起動」）はもともと Mac の言語で表示されます。Agent OS の画面は、これまでどおり設定で選んだ言語で表示されます。",
        ],
      },
      "zh-CN": {
        title: "Mac 应用：设置和更新窗口使用 Mac 的语言",
        changes: [
          "在下一版 Mac 应用中，Agent OS 设置、启动、更新、重启或停止时显示的窗口会使用 Mac 的语言（「系统设置 → 通用 → 语言与地区」）。支持英语、日语和简体中文，其他语言显示英语。",
          "安装更新时，窗口现在会显示正在进行的步骤（准备智能体电脑、打开聊天和文件、启动智能体），而不是技术性信息。",
          "应用本身的更新窗口（「安装并重启应用」）原本就使用 Mac 的语言；Agent OS 的界面仍使用你在设置中选择的语言。",
        ],
      },
    },
  },
  {
    id: "2026-12-11-mac-notifications",
    kind: "app",
    date: "2026-12-11",
    copy: {
      en: {
        title: "Mac app: Inbox notifications on your Mac",
        changes: [
          "The Agent OS app for Mac now shows a macOS notification when something new arrives in your Inbox: an agent's question, a reply to you, a task that ended. It comes while the app is open, even with its window closed to the menu bar. Click it to open that notification in the Inbox, marked as read.",
          "When several arrive at once, for example while your Mac was asleep, one notification says how many. Nothing is shown for an Inbox that is already in front of you, or for what was unread before the app opened.",
          "The Dock icon shows how many notifications are unread.",
          "macOS asks whether Agent OS may show notifications the first time there is one. Settings → Overview shows the answer under Permissions on this Mac, with a button to change it in System Settings.",
          "This comes with the next Agent OS app for Mac.",
        ],
      },
      ja: {
        title: "Mac アプリ：受信トレイの通知を Mac に表示",
        changes: [
          "Mac 版 Agent OS アプリで、受信トレイに新しい通知（エージェントからの質問、あなたへの返信、終了したタスクなど）が届くと、macOS の通知が表示されるようになりました。アプリを開いている間は、ウィンドウを閉じてメニューバーにある状態でも届きます。クリックすると受信トレイでその通知が開き、既読になります。",
          "Mac のスリープ中など、いくつかがまとめて届いたときは、件数を伝える通知が 1 つ表示されます。すでに目の前に開いている受信トレイの通知や、アプリを開く前から未読だった通知は表示されません。",
          "Dock のアイコンに未読の通知の数が表示されます。",
          "通知を表示してよいかは、最初の通知のときに macOS が尋ねます。答えは「設定 → 概要」の「この Mac での許可」に表示され、ボタンからシステム設定で変更できます。",
          "次の Mac 版 Agent OS アプリから使えます。",
        ],
      },
      "zh-CN": {
        title: "Mac 应用：收件箱的通知显示在 Mac 上",
        changes: [
          "Mac 版 Agent OS 应用现在会在收件箱收到新通知（智能体的提问、对你的回复、已结束的任务等）时显示 macOS 通知。应用打开期间都会收到，即使窗口已关闭、只留在菜单栏中。点击通知会在收件箱中打开它，并标为已读。",
          "如果一次收到多条（例如 Mac 睡眠期间），会显示一条说明数量的通知。你正在查看的收件箱的通知，以及打开应用之前就未读的通知，都不会显示。",
          "程序坞图标会显示未读通知的数量。",
          "第一次有通知时，macOS 会询问是否允许 Agent OS 显示通知。“设置 → 概览”的“这台 Mac 上的权限”中会显示你的选择，并可通过按钮在系统设置中更改。",
          "此功能将随下一版 Mac 版 Agent OS 应用提供。",
        ],
      },
    },
  },
  {
    id: "2026-12-11-hq-channels-connections",
    kind: "app",
    date: "2026-12-11",
    copy: {
      en: {
        title: "Agent Headquarters shows each agent's channels and connections",
        changes: [
          "On each Agent Headquarters card, channels such as Lark and LINE appear at the bottom left. Connected accounts such as Google and GitHub appear at the bottom right. An amber dot marks a link that needs attention. Hover over the card to see the names.",
          "You see these for agents shared with the whole agent computer, and for private agents that are yours or shared with you. Sign-ins kept on the agent computer itself, such as a personal Lark sign-in, are listed only on the agent's own page.",
          "The upper-left corner shows who shared the agent with you. A lock in that corner marks a private agent.",
        ],
      },
      ja: {
        title: "エージェント本部に、各エージェントのチャネルと接続を表示",
        changes: [
          "エージェント本部のカードでは、Lark や LINE などのチャネルを左下に、Google や GitHub などの接続先を右下に表示します。対応が必要なものにはオレンジの点が付きます。カードにカーソルを合わせると名前を確認できます。",
          "エージェントコンピューター全体に共有されたエージェントと、自分のエージェントや自分に共有された非公開エージェントで表示されます。個人の Lark サインインなど、エージェントコンピューターに保存されているサインインは、エージェントのページでのみ確認できます。",
          "共有されたエージェントのカードには、左上に共有元の名前が表示されます。左上の鍵アイコンは非公開を示します。",
        ],
      },
      "zh-CN": {
        title: "智能体总部显示每个智能体的渠道和连接",
        changes: [
          "在智能体总部的卡片上，Lark、LINE 等渠道显示在左下角，Google、GitHub 等已连接的账户显示在右下角。需要处理的项目带有橙色圆点。将鼠标悬停在卡片上即可查看名称。",
          "共享给整个智能体电脑的智能体，以及你自己或共享给你的私有智能体都会显示。保存在智能体电脑上的登录（例如个人 Lark 登录）只在智能体自己的页面上列出。",
          "共享给你的智能体会在卡片左上角显示共享者的姓名。左上角的锁图标表示这个智能体是私有的。",
        ],
      },
    },
  },
  {
    id: "2026-12-11-browser-tab-servers",
    kind: "app",
    date: "2026-12-11",
    copy: {
      en: {
        title: "The Browser tab's list of servers shows their memory, and when an unused one stops",
        changes: [
          "Each running server in the Browser tab's list now says how much memory it holds, and, while nothing uses it, how long until it stops by itself.",
          "In Agent OS Cloud the Browser tab lists the servers too, with Preview and Stop. This needs agent computer 0.386.0, which is also the version that stops a server after an hour unused.",
        ],
      },
      ja: {
        title: "「ブラウザ」タブのサーバー一覧に、使用メモリと、使われていないサーバーが停止するまでの時間が表示されます",
        changes: [
          "「ブラウザ」タブの一覧で、実行中のサーバーごとに使用メモリが表示され、使われていない間は自動で停止するまでの時間も表示されるようになりました。",
          "Agent OS Cloud でも「ブラウザ」タブにサーバーの一覧が「プレビュー」「停止」付きで表示されます。エージェントコンピューター 0.386.0 が必要です。1 時間使われていないサーバーを停止するのも、このバージョンからです。",
        ],
      },
      "zh-CN": {
        title: "“浏览器”标签页的服务器列表会显示占用的内存，以及无人使用的服务器何时停止",
        changes: [
          "“浏览器”标签页列表中的每个运行中的服务器，现在都会显示占用的内存；无人使用时，还会显示距离自动停止还有多久。",
          "在 Agent OS Cloud 中，“浏览器”标签页也会列出服务器，并提供“预览”和“停止”。这需要智能体电脑 0.386.0，一小时无人使用就停止服务器也是从这个版本开始。",
        ],
      },
    },
  },
  {
    id: "2026-12-11-subagent-cards",
    kind: "app",
    date: "2026-12-11",
    copy: {
      en: {
        title: "Cards from a subagent now show in the chat",
        changes: [
          "When an agent hands work to one of its subagents and the subagent asks you for something (a website sign-in, taking over its browser, an answer to a question, or connecting an account), the card now appears in your chat with the agent. Before, the agent said the card was showing, but nothing appeared.",
          "A website sign-in can now be saved with a name in Japanese or any other language; before, a name with no letters A–Z or numbers was refused. The agent finds it by that name on agent computer version 0.385.0 or later. Errors when saving a sign-in are now shown in your language.",
        ],
      },
      ja: {
        title: "サブエージェントのカードがチャットに表示されるように",
        changes: [
          "エージェントがサブエージェントに作業を任せ、サブエージェントがサイトのサインイン情報、ブラウザの操作の交代、質問への回答、アカウントの接続を求めたとき、そのカードがエージェントとのチャットに表示されるようになりました。これまではエージェントが「カードを表示しました」と伝えても、何も表示されていませんでした。",
          "サイトのサインイン情報を、日本語やほかの言語の名前で保存できるようになりました。これまでは英字（A〜Z）も数字も含まない名前ではエラーになっていました。エージェントがその名前で見つけられるのは、エージェントコンピューターのバージョン 0.385.0 以降です。サインイン情報を保存するときのエラーも、お使いの言語で表示されるようになりました。",
        ],
      },
      "zh-CN": {
        title: "子智能体的卡片现在会显示在聊天中",
        changes: [
          "当智能体把工作交给它的子智能体，而子智能体向你请求网站登录信息、接管其浏览器、回答问题或连接账号时，对应的卡片现在会出现在你与该智能体的聊天中。此前智能体会说卡片已显示，但实际上什么都没有出现。",
          "网站登录信息现在可以用日文或其他任意语言命名保存；此前名称中既没有英文字母（A–Z）也没有数字时会报错。智能体电脑版本 0.385.0 及以上时，智能体可以按这个名称找到它。保存登录信息时的错误提示现在也会以你的语言显示。",
        ],
      },
    },
  },
  {
    id: "2026-12-11-project-overview-add-members",
    kind: "app",
    date: "2026-12-11",
    copy: {
      en: {
        title: "Add people or agents from the project overview",
        changes: ["The Members card beside Tables shows how many people and agents belong to the project. Open it to see the roster, or use + as a project owner to add people, your own agents, or agents shared with you. On the Mac app, the card shows agents."],
      },
      ja: {
        title: "プロジェクトの概要からメンバーやエージェントを追加",
        changes: ["「テーブル」の隣にある「メンバー」カードで、参加している人とエージェントの合計数を確認できます。カードを開くと一覧が表示され、プロジェクトのオーナーは「＋」からメンバー、自分のエージェント、自分に共有されたエージェントを追加できます。Mac アプリではエージェントが表示されます。"],
      },
      "zh-CN": {
        title: "从项目概览添加成员或智能体",
        changes: ["“表格”旁的“成员”卡片显示项目中人员和智能体的总数。打开卡片即可查看名单，项目所有者还可以点击“+”添加成员、自己的智能体或共享给自己的智能体。在 Mac 应用中，卡片显示智能体。"],
      },
    },
  },
  {
    id: "2026-12-11-projects-home-picker",
    kind: "app",
    date: "2026-12-11",
    copy: {
      en: {
        title: "The Projects page picks agents like a task's page",
        changes: [
          "On the Projects page, the Project Manager now sits above the message box as a ticked button, as a task's own agent does on its page. The button beside it lists your other agents: pick one and the Project Manager hands the work to it, as typing @ does.",
          "In a Project's chat and its side panel, the agent buttons now line up at the start of the row above the message box, as on the Overview, in groups and on a task's page.",
        ],
      },
      ja: {
        title: "プロジェクトページでも、タスクページと同じようにエージェントを選択",
        changes: [
          "プロジェクトページでは、メッセージ欄の上にプロジェクトマネージャーがチェック付きのボタンで表示されるようになりました。タスクページでタスクのエージェントが表示されるのと同じです。隣のボタンからほかのエージェントを選ぶと、@ で指名したときと同じく、プロジェクトマネージャーがその作業を引き継ぎます。",
          "プロジェクトのチャットとサイドパネルでも、エージェントのボタンがメッセージ欄の上の左端に並ぶようになりました。概要、グループ、タスクページと同じ配置です。",
        ],
      },
      "zh-CN": {
        title: "项目页面也像任务页面一样选择智能体",
        changes: [
          "在项目页面，项目经理现在以带勾选的按钮显示在消息框上方，和任务页面上任务自己的智能体一样。旁边的按钮列出你的其他智能体：选中一个，项目经理就会把工作交给它，和输入 @ 时一样。",
          "在项目的聊天和侧边面板中，智能体按钮现在也排在消息框上方一行的左侧，和概览、群组、任务页面一致。",
        ],
      },
    },
  },
  {
    id: "2026-12-11-settings-providers",
    kind: "app",
    date: "2026-12-11",
    copy: {
      en: {
        title: "Settings → Providers: the ChatGPT plan and model API keys",
        changes: [
          "Settings has a Providers page next to Keychain, in the cloud as in the Mac app. It holds where your agents' models come from: the ChatGPT plan with its fallback model, and the OpenAI, Anthropic and OpenRouter API keys, each with who can use it.",
          "Keychain keeps the keys of tools, such as ElevenLabs, Exa and Gemini, the Google Cloud projects, the Slack token and website sign-ins. A row at the end of its shared list leads to Providers.",
          "The key buttons above a chat and in the icon rail, and the notes that say where to add a key, now open the page that holds that key.",
          "In the Mac app, Providers now lists the API keys below Codex and Claude Code.",
        ],
      },
      ja: {
        title: "「設定 → プロバイダー」に ChatGPT プランとモデルの API キー",
        changes: [
          "Mac アプリと同じく、クラウドでも設定のキーチェーンの隣に「プロバイダー」ページができました。エージェントのモデルをどこから使うかをまとめています：ChatGPT プランとそのフォールバックモデル、OpenAI・Anthropic・OpenRouter の API キーです。キーごとに、誰が使えるかも設定できます。",
          "キーチェーンには、ElevenLabs、Exa、Gemini などツールのキー、Google Cloud プロジェクト、Slack トークン、サイトのサインイン情報が残ります。共有の一覧の最後の行からプロバイダーへ移動できます。",
          "チャット上部やアイコンバーのキーボタン、キーの追加先を案内する説明は、そのキーがあるページを開くようになりました。",
          "Mac アプリのプロバイダーでは、Codex と Claude Code の下に API キーが表示されるようになりました。",
        ],
      },
      "zh-CN": {
        title: "“设置 → 提供商”：ChatGPT 套餐和模型 API 密钥",
        changes: [
          "和 Mac 应用一样，云端的设置中也在钥匙串旁新增了“提供商”页面。这里集中管理智能体所用模型的来源：ChatGPT 套餐及其回退模型，以及 OpenAI、Anthropic 和 OpenRouter 的 API 密钥。每个密钥都可以设置谁能使用。",
          "钥匙串中保留 ElevenLabs、Exa、Gemini 等工具的密钥、Google Cloud 项目、Slack 令牌和网站登录信息。共享列表最后一行可以带你前往提供商。",
          "聊天上方和图标栏中的密钥按钮，以及说明在哪里添加密钥的提示，现在会打开存放该密钥的页面。",
          "在 Mac 应用中，提供商页面的 Codex 和 Claude Code 下方现在也会列出 API 密钥。",
        ],
      },
    },
  },
  {
    id: "2026-12-11-chat-html-preview-scroll",
    kind: "app",
    date: "2026-12-11",
    copy: {
      en: {
        title: "Scroll through HTML report previews in chat",
        changes: ["HTML reports appear directly in the reply. Swipe over a preview to scroll the conversation. Tap the translucent expand button to read the full report or use its controls."],
      },
      ja: {
        title: "HTML レポートの上でもチャットをスクロール",
        changes: ["返信に HTML レポートが直接表示されます。プレビューの上をスワイプすると、チャットをスクロールできます。半透明の拡大ボタンをタップすると、レポート全体を読んだり、グラフを操作したりできます。"],
      },
      "zh-CN": {
        title: "在 HTML 报告预览上滑动即可滚动聊天",
        changes: ["HTML 报告直接显示在回复中。在预览上滑动即可滚动对话。点按半透明的展开按钮，即可阅读完整报告或操作图表。"],
      },
    },
  },
  {
    id: "2026-12-10-notification-email-plain-message",
    kind: "app",
    date: "2026-12-10",
    copy: {
      en: {
        title: "Notification emails are easier to read and fit a phone",
        changes: [
          "The message in a notification email is now plain text in the email. It no longer sits in a second box inside the first one, so on a phone the text has more room. An invitation email shows the agent computer's name the same way.",
          "A message keeps its line breaks and lists in every mail app. Some mail apps showed a list as one paragraph with blank gaps around it.",
          "A long message is now shown whole in every mail app, and Show more is gone. In some mail apps on a phone, opening it broke the email's scrolling.",
          "The email no longer gets wider than the screen. A long file path or link now wraps; before, the email could scroll sideways on a phone.",
        ],
      },
      ja: {
        title: "通知メールが読みやすくなり、スマートフォンの画面に収まるようになりました",
        changes: [
          "通知メールのメッセージが、枠の中のもう一つの枠ではなく、メールの本文としてそのまま表示されるようになりました。スマートフォンでは文章の幅が広くなります。招待メールのエージェントコンピューター名も同じ表示になりました。",
          "メッセージの改行や箇条書きが、どのメールアプリでもそのまま表示されます。一部のメールアプリでは、箇条書きが 1 つの段落にまとまり、前後に空白が入っていました。",
          "長いメッセージも、どのメールアプリでも全文がそのまま表示されます。「続きを表示」はなくなりました。スマートフォンの一部のメールアプリでは、開くとメールのスクロールが正しく動かなくなっていました。",
          "メールが画面より広くなることがなくなりました。長いファイルパスやリンクは折り返されます。これまでは、スマートフォンでメールが横にスクロールすることがありました。",
        ],
      },
      "zh-CN": {
        title: "通知邮件更易读，并且适合手机屏幕",
        changes: [
          "通知邮件中的消息现在直接作为邮件正文显示，不再放在卡片里的另一个框中，在手机上文字区域更宽。邀请邮件中的智能体电脑名称也改为同样的显示方式。",
          "消息的换行和列表在所有邮件应用中都会保留。此前在部分邮件应用中，列表会合并成一段，前后还会出现空白。",
          "较长的消息现在在所有邮件应用中都会完整显示，不再有“显示更多”。此前在部分手机邮件应用中，展开后邮件的滚动会出问题。",
          "邮件不会再比屏幕宽。较长的文件路径或链接会自动换行；此前在手机上，邮件可能需要左右滑动。",
        ],
      },
    },
  },
  {
    id: "2026-12-10-search-pinned-threads-and-members",
    kind: "app",
    date: "2026-12-10",
    copy: {
      en: {
        title: "Search finds your pinned threads and the people on your team",
        changes: [
          "Search (⌘K) now lists the threads you pinned. Pick one to open it.",
          "It also lists the other members of this agent computer. Pick a person to open their team in Agent HQ's org chart. Their email address finds them too.",
          "Agents you can't chat with no longer show in search. They are still on the org chart, under their owner.",
          "You can type several words, in any order. \"ben settings\" finds Ben's settings.",
          "Use ↑ and ↓ to move through the results and Enter to open one.",
          "On a phone, the search button at the top of the screen opens search.",
        ],
      },
      ja: {
        title: "検索で、ピン留めしたスレッドとメンバーが見つかるようになりました",
        changes: [
          "検索（⌘K）に、ピン留めしたスレッドが表示されるようになりました。選ぶとそのスレッドが開きます。",
          "このエージェントコンピューターのほかのメンバーも表示されます。メンバーを選ぶと、エージェント本部の組織図でそのメンバーのチームが開きます。メールアドレスでも検索できます。",
          "チャットできないエージェントは、検索に表示されなくなりました。組織図では、これまでどおりオーナーの下に表示されます。",
          "複数の語を、順番を気にせずに入力できます。「ben 設定」で Ben の設定が見つかります。",
          "↑ と ↓ で結果を選び、Enter で開けるようになりました。",
          "スマートフォンでは、画面上部の検索ボタンから検索を開けます。",
        ],
      },
      "zh-CN": {
        title: "搜索现在可以找到置顶会话和团队成员",
        changes: [
          "搜索（⌘K）现在会列出你置顶的会话，选择即可打开。",
          "也会列出这台智能体电脑上的其他成员。选择一位成员，会在智能体总部的组织架构图中打开其团队。也可以用邮箱地址搜索成员。",
          "无法聊天的智能体不再出现在搜索中。在组织架构图中，它们仍显示在所有者下方。",
          "可以输入多个词，顺序不限。输入“ben 设置”即可找到 Ben 的设置。",
          "可以用 ↑ 和 ↓ 选择结果，按 Enter 打开。",
          "在手机上，点击屏幕顶部的搜索按钮即可打开搜索。",
        ],
      },
    },
  },
  {
    id: "2026-12-10-mac-use-from-other-devices",
    kind: "app",
    date: "2026-12-10",
    copy: {
      en: {
        title: "Mac app: use your Mac from a phone or another computer",
        changes: [
          "In the next Mac app, Settings → Overview has Use this Mac from other devices. Turn it on and confirm on the Mac, and the Mac gets an address of its own where you can use Agent OS on that Mac from anywhere: its agents, chats, files, the agent's browser and the terminal.",
          "Each new browser must be allowed on the Mac first: the browser and the Mac show the same code, and you choose Allow on the Mac. Settings lists the allowed browsers, each with Remove, and a browser unused for 30 days must be allowed again.",
          "In Agent OS Cloud in a browser, the computer menu lists Your Macs and whether each is online. Choose one to open it in a new tab.",
          "It needs the Mac linked to an Agent OS Cloud account, and it is free for invited accounts. The Mac must be on, awake and running Agent OS.",
        ],
      },
      ja: {
        title: "Mac アプリ：スマートフォンや別のコンピューターから Mac を使えるようになりました",
        changes: [
          "次の Mac アプリでは、「設定 → 概要」に「ほかのデバイスからこの Mac を使う」が加わります。オンにして Mac で確認すると、Mac に専用のアドレスが付き、どこからでもその Mac の Agent OS（エージェント、チャット、ファイル、エージェントのブラウザー、ターミナル）を使えます。",
          "新しいブラウザーは、まず Mac で許可する必要があります。ブラウザーと Mac に同じコードが表示されるので、Mac で「許可」を選びます。許可したブラウザーは設定に一覧表示され、それぞれ削除できます。30 日間使われなかったブラウザーは、もう一度許可が必要です。",
          "ブラウザーで開いた Agent OS Cloud のコンピューターメニューに「あなたの Mac」が表示され、それぞれがオンラインかどうかがわかります。選ぶと新しいタブで開きます。",
          "Mac を Agent OS Cloud のアカウントに連携しておく必要があります。招待されたアカウントは無料で使えます。Mac の電源が入っていて、スリープしておらず、Agent OS が開いている必要があります。",
        ],
      },
      "zh-CN": {
        title: "Mac 应用：可以从手机或其他电脑使用你的 Mac",
        changes: [
          "在下一版 Mac 应用中，「设置 → 概览」新增「从其他设备使用这台 Mac」。开启并在 Mac 上确认后，Mac 会获得一个专属地址，你可以在任何地方使用这台 Mac 上的 Agent OS：它的智能体、聊天、文件、智能体的浏览器和终端。",
          "每个新的浏览器都需要先在 Mac 上允许：浏览器和 Mac 会显示相同的代码，在 Mac 上选择「允许」即可。设置中会列出已允许的浏览器，每个都可以移除；30 天未使用的浏览器需要重新允许。",
          "在浏览器中打开的 Agent OS Cloud 里，电脑菜单会列出「你的 Mac」，并显示每台是否在线。选择一台即可在新标签页中打开。",
          "需要先将 Mac 关联到 Agent OS Cloud 账户，受邀账户可免费使用。Mac 需要开机、未睡眠，并且 Agent OS 处于打开状态。",
        ],
      },
    },
  },
  {
    id: "2026-12-10-hq-org-chart",
    kind: "app",
    date: "2026-12-10",
    copy: {
      en: {
        title: "A clearer org chart in Agent HQ",
        changes: [
          "HQ opens on My agents: your own agents and the ones shared with you. Until you have an agent, it opens on Team overview. Team overview shows each person with their agent counts and a small tree of their agents. Select a person to see agent names and who shared each borrowed agent. Full chart shows everyone together. Switch between the three with the icons at the top right, each named when you point at it.",
          "Agents shared by someone else hang on a branch of their own, apart from a person's own agents, with a light blue card and a dashed edge.",
          "Drag the grip on top of a card to change the order of a person's agents. The other cards make room, and the order is saved for you. Cards no longer float free of the chart: an arrangement you made by dragging cards before this release is replaced by the default order.",
          "A large team opens up to four cards across on desktop and in one column on a phone. If you are the only member, HQ opens directly on your agents.",
        ],
      },
      ja: {
        title: "エージェント本部の組織図が見やすくなりました",
        changes: [
          "エージェント本部は「マイエージェント」から開き、自分のエージェントと共有されたエージェントが表示されます。エージェントがまだない場合は、チーム一覧から開きます。チーム一覧には、メンバーごとにエージェント数と、エージェントの小さなツリーが並びます。メンバーを選ぶとエージェント名と共有元が表示されます。「組織図全体」で全員の関係を確認できます。3つの表示は右上のアイコンで切り替えられ、ポインターを合わせると名前が表示されます。",
          "ほかのメンバーから共有されたエージェントは、本人のエージェントとは別の枝にまとまり、薄い青のカードと破線の枠で表示されます。",
          "カード上部のつまみをドラッグすると、そのメンバーのエージェントの並び順を変えられます。ほかのカードが場所を空け、並び順はあなた用に保存されます。カードが組織図から離れた場所に置かれることはなくなりました。このリリースより前にカードをドラッグして作った配置は、既定の並び順に置き換わります。",
          "人数の多いチームのエージェントは、デスクトップでは最大4列、スマートフォンでは1列に並びます。メンバーが自分だけの場合は、自分のエージェントが最初に表示されます。",
        ],
      },
      "zh-CN": {
        title: "智能体总部的组织架构图更清晰了",
        changes: [
          "智能体总部默认打开“我的智能体”，显示你自己的智能体和他人共享给你的智能体。还没有智能体时，会先打开团队概览。团队概览按成员显示智能体的数量，以及一棵由智能体头像组成的小树。选择成员，即可看到智能体全名以及共享者。选择“完整组织图”可查看所有成员和智能体之间的关系。可通过右上角的图标切换这三种视图，将指针悬停在图标上即可看到名称。",
          "他人共享的智能体挂在单独的分支上，与成员自己的智能体分开，并以浅蓝色卡片和虚线边框显示。",
          "拖动卡片顶部的把手，可以调整该成员名下智能体的顺序。其他卡片会自动让位，顺序会为你保存。卡片不会再脱离组织架构图：此版本之前通过拖动卡片形成的布局，会恢复为默认顺序。",
          "智能体较多时，桌面端最多显示四列，手机上显示一列。如果团队中只有你一位成员，总部会直接显示你的智能体。",
        ],
      },
    },
  },
  {
    id: "2026-12-10-clone-invitation-in-inbox",
    kind: "app",
    date: "2026-12-10",
    copy: {
      en: {
        title: "An invitation to clone opens the agent, with the button to clone it",
        changes: [
          "When a teammate allows remix on one of their private agents, the Inbox tells you that you're invited to clone it. Opening that notification now shows the agent right there: who introduced it, what it does, the tools and skills your copy starts with and its profile, with Clone to my team to add the copy. Before, it showed one line, and opening it led to the Talent pool.",
          "The page of a private agent you cannot chat with still says This agent is private. When its owner allows remix, that page now has the same Clone to my team button.",
          "An older link that introduces an agent opens the chat with that agent, where the invitation is.",
        ],
      },
      ja: {
        title: "クローン招待の通知でエージェントが開き、そのままクローンできるようになりました",
        changes: [
          "チームメンバーが自分の非公開エージェントでリミックスを許可すると、受信箱にそのエージェントのクローンに招待されたことが届きます。この通知を開くと、その場でエージェントが表示されるようになりました。誰が紹介したか、何をするエージェントか、コピーに最初から入るツールとスキル、プロフィールを確認でき、「自分のチームにクローン」でコピーを追加できます。これまでは 1 行だけが表示され、開くとタレントプールに移動していました。",
          "チャットできない非公開エージェントのページには、これまでどおり「このエージェントは非公開です」と表示されます。オーナーがリミックスを許可している場合は、このページにも同じ「自分のチームにクローン」ボタンが表示されます。",
          "エージェントを紹介する以前のリンクは、招待が表示されるそのエージェントとのチャットを開きます。",
        ],
      },
      "zh-CN": {
        title: "克隆邀请会直接打开该智能体，并可当场克隆",
        changes: [
          "当团队成员为自己的私有智能体允许再创作时，收件箱会通知你被邀请克隆它。现在打开这条通知，会当场显示该智能体：谁介绍了它、它做什么、副本一开始带有的工具和技能，以及它的资料页，点击「克隆到我的团队」即可添加副本。以前这里只显示一行文字，点开后进入的是人才库。",
          "无法聊天的私有智能体的页面仍然显示「该智能体为私有」。如果所有者允许再创作，这个页面现在也有同样的「克隆到我的团队」按钮。",
          "以前介绍智能体的链接会打开与该智能体的聊天，邀请就在那里。",
        ],
      },
    },
  },
  {
    id: "2026-12-10-mac-computer-names-utf8",
    kind: "app",
    date: "2026-12-10",
    copy: {
      en: {
        title: "Mac app: computer names in Japanese or Chinese show correctly",
        changes: [
          "In the Agent OS app for Mac, the computer menu showed an agent computer whose name has Japanese or Chinese characters as garbled text. The cloud's computers now show their names correctly, with no app update.",
          "This Mac's own computers get the same fix with the next update of this Mac's agent computer.",
        ],
      },
      ja: {
        title: "Mac アプリ：日本語や中国語のコンピューター名が正しく表示されるようになりました",
        changes: [
          "Mac 版 Agent OS アプリのコンピューターメニューで、名前に日本語や中国語を含むエージェントコンピューターが文字化けしていました。クラウドのコンピューターは、アプリを更新しなくても正しい名前で表示されます。",
          "この Mac のコンピューターは、この Mac のエージェントコンピューターの次の更新で同じく直ります。",
        ],
      },
      "zh-CN": {
        title: "Mac 应用：中文或日文的电脑名称可以正确显示了",
        changes: [
          "在 Mac 版 Agent OS 应用的电脑菜单中，名称含有中文或日文的智能体电脑会显示为乱码。现在云端的电脑无需更新应用即可正确显示名称。",
          "这台 Mac 上的电脑会在这台 Mac 的智能体电脑下次更新时得到同样的修复。",
        ],
      },
    },
  },
  {
    id: "2026-12-10-tasks-one-kind",
    kind: "app",
    date: "2026-12-10",
    copy: {
      en: {
        title: "One kind of task, with its own tab in Agent Headquarters",
        changes: [
          "Agent Headquarters has a Tasks tab beside Agents, Groups and Projects. It lists every task you created or are assigned to, a failed run first, then the one that runs next. Finished one-off tasks wait under Done, and All tasks opens the full list.",
          "When a task finishes, its notification in your Inbox opens that run's chat, where the full reply is and you can ask a follow-up. A bar over the chat links back to the task, and a run that failed is marked so it stands out.",
          "On a task's page, you choose who a message is for the same way as in a group or a Project's chat: several agents and people at once, or Post to task for nobody in particular.",
          "A task's page lists who is on it by name: the agent that runs it, and every person who can open the task. Its schedule and next run are shown once, under the task's name, and you change both there.",
          "Project tasks are now plain tasks. A Project no longer has a Tasks tab or a board, and nothing was deleted: every task keeps its schedule, assignees, comments and runs.",
          "Your Project Manager gives your agents plain tasks too, and says in each one where its result goes, such as a Project's chat. Its profile card now shows a Project's chat, where those results arrive, instead of a task board.",
        ],
      },
      ja: {
        title: "タスクが 1 種類になり、エージェント本部にタスクタブができました",
        changes: [
          "エージェント本部の「エージェント」「グループ」「プロジェクト」の横に「タスク」タブを追加しました。自分が作成または担当しているすべてのタスクが、失敗した実行、次に実行されるものの順に並びます。終わった単発のタスクは「完了」にまとまり、「すべてのタスク」から一覧全体を開けます。",
          "タスクが完了すると、受信箱の通知からその実行のチャットが開きます。返信の全文を読め、そのまま続けて質問できます。チャット上部のバーからタスクに戻れます。失敗した実行は目立つように表示されます。",
          "タスクのページでも、グループやプロジェクトのチャットと同じようにメッセージの宛先を選べるようになりました。複数のエージェントやメンバーを一度に選ぶことも、「タスクに投稿」で誰も指定せずに投稿することもできます。",
          "タスクのページに、そのタスクの参加者が名前で表示されるようになりました。実行するエージェントと、タスクを開けるメンバー全員です。スケジュールと次回の実行はタスク名の下に 1 か所だけ表示され、そこで変更できます。",
          "プロジェクトタスクは通常のタスクになりました。プロジェクトの「タスク」タブとボードはなくなりましたが、削除されたものはありません。どのタスクも、スケジュール、担当者、コメント、実行履歴をそのまま保っています。",
          "プロジェクトマネージャーもエージェントに通常のタスクを持たせ、結果の行き先（プロジェクトのチャットなど）を各タスクに書くようになりました。プロフィールカードには、タスクボードの代わりに、結果が届くプロジェクトのチャットが表示されます。",
        ],
      },
      "zh-CN": {
        title: "任务只有一种，智能体总部有了任务标签页",
        changes: [
          "智能体总部在「智能体」「群组」「项目」旁新增了「任务」标签页。你创建或负责的所有任务都在这里，运行失败的排在最前，其次是下一个要运行的。已结束的一次性任务收在「已完成」下，「全部任务」可以打开完整列表。",
          "任务完成后，收件箱中的通知会打开该次运行的聊天，你可以阅读完整回复并继续提问。聊天上方的栏可以回到任务。失败的运行会突出显示。",
          "在任务页面上，选择消息收件人的方式和群组、项目聊天一样：可以一次选择多个智能体和成员，也可以用「发布到任务」不指定任何人。",
          "任务页面现在按姓名列出参与者：运行它的智能体，以及所有可以打开该任务的成员。计划和下次运行只在任务名称下方显示一处，并可在那里修改。",
          "项目任务现在就是普通任务。项目不再有「任务」标签页和看板，但没有任何内容被删除：每个任务都保留它的计划、负责人、评论和运行记录。",
          "项目经理现在也给智能体安排普通任务，并在每个任务中写明结果发到哪里，比如项目的聊天。它的资料卡也不再显示任务看板，而是显示接收这些结果的项目聊天。",
        ],
      },
    },
  },
  {
    id: "2026-12-10-mac-window-per-side",
    kind: "app",
    date: "2026-12-10",
    copy: {
      en: {
        title: "Mac app: This Mac and the cloud each keep their own window",
        changes: [
          "In the Agent OS app for Mac, choosing a cloud agent computer from This Mac now opens it in a window of its own, and This Mac stays open where you left it. Choosing This Mac from the cloud brings its window back to the front. Before, the one window switched between them and reloaded.",
          "Choosing another computer on the same side still changes the window you are in. To open two computers on the same side, choose File → New Window, or point at a computer in the computer menu and choose Open in a new window.",
          "This comes with the next Agent OS app for Mac.",
        ],
      },
      ja: {
        title: "Mac アプリ：この Mac とクラウドがそれぞれ自分のウィンドウに",
        changes: [
          "Mac 版 Agent OS アプリで、この Mac からクラウドのエージェントコンピューターを選ぶと専用のウィンドウで開き、この Mac のウィンドウはそのまま残るようになりました。クラウドからこの Mac を選ぶと、この Mac のウィンドウが前面に戻ります。これまでは 1 つのウィンドウが切り替わって読み込み直していました。",
          "同じ側の別のコンピューターを選んだときは、これまでどおり今のウィンドウが切り替わります。同じ側のコンピューターを 2 つ並べるには、「File → New Window」を選ぶか、コンピューターメニューでコンピューターにポインタを合わせて「新しいウィンドウで開く」を選んでください。",
          "次の Mac 版 Agent OS アプリから使えます。",
        ],
      },
      "zh-CN": {
        title: "Mac 应用：此 Mac 和云端各有自己的窗口",
        changes: [
          "在 Mac 版 Agent OS 应用中，从此 Mac 选择云端智能体电脑时，它会在单独的窗口中打开，此 Mac 的窗口保持原样。从云端选择此 Mac 时，此 Mac 的窗口会回到最前面。之前是同一个窗口来回切换并重新加载。",
          "选择同一侧的另一台电脑时，仍会切换当前窗口。要并排打开同一侧的两台电脑，请选择“File → New Window”，或在电脑菜单中将指针移到某台电脑上并选择“在新窗口中打开”。",
          "此功能将随下一版 Mac 版 Agent OS 应用提供。",
        ],
      },
    },
  },
  {
    id: "2026-12-10-instagram-specialist",
    kind: "app",
    date: "2026-12-10",
    copy: {
      en: {
        title: "Instagram Isla, a specialist that runs your Instagram account",
        changes: [
          "Instagram Isla drafts photo posts, carousels, reels and stories and publishes them on your Instagram account when you say so, reads new comments and direct messages, and reports how posts do. Add Isla from Talent; it needs agent computer 0.380.0. Isla works in the cloud only: Instagram fetches every photo and video from a public link, which an agent computer on a Mac doesn't have.",
          "Isla drafts an answer to each comment and message and shows it to you in chat; nothing is sent until you say yes. Instagram doesn't tell apps when something arrives, so ask Isla for a task that checks every few hours and brings you what's new with the drafts ready.",
          "Connect Isla with the Instagram card on its page, through a Meta app you make yourself: generate a token for your account in the app's dashboard and paste it. No Facebook Page is needed, and Isla walks you through it in chat, one step at a time. It works with professional accounts (Business or Creator).",
        ],
      },
      ja: {
        title: "Instagram アカウントを運用するスペシャリスト Instagram Isla",
        changes: [
          "Instagram Isla は、写真投稿・カルーセル・リール・ストーリーズを下書きし、あなたの指示で Instagram アカウントに公開し、新しいコメントとダイレクトメッセージを読み、投稿の反応をレポートします。タレントから追加できます（エージェントコンピューター 0.380.0 が必要です）。Isla はクラウドでのみ使えます。Instagram はすべての写真と動画を公開リンクから取得しますが、Mac のエージェントコンピューターにはそのリンクがないためです。",
          "Isla はコメントとメッセージごとに返信を下書きしてチャットでお見せします。あなたが「はい」と言うまで何も送りません。Instagram は何か届いてもアプリに知らせないため、数時間ごとに確認して新しく届いたものを返信案付きで届けるタスクを Isla に頼んでください。",
          "Isla のページにある Instagram カードから、ご自身で作る Meta アプリを通して接続します。アプリのダッシュボードでご自身のアカウント用のトークンを発行して貼り付けます。Facebook ページは不要で、Isla がチャットで 1 ステップずつ案内します。プロアカウント（ビジネスまたはクリエイター）で使えます。",
        ],
      },
      "zh-CN": {
        title: "Instagram Isla：运营你的 Instagram 账号的专家",
        changes: [
          "Instagram Isla 起草照片帖、轮播、Reels 和快拍，按你的指示发布到你的 Instagram 账号，阅读新的评论和私信，并汇报帖子的表现。可在人才中添加（需要智能体电脑 0.380.0）。Isla 仅在云端可用：Instagram 从公开链接获取每张照片和每个视频，而 Mac 上的智能体电脑没有这样的链接。",
          "Isla 会为每条评论和私信起草回复，并在聊天中给你看；在你说同意之前，什么都不会发出。Instagram 不会在有新内容时通知应用，所以可以让 Isla 设一个每隔几小时检查一次的任务，把新内容连同回复草稿带给你。",
          "通过 Isla 页面上的 Instagram 卡片，借助你自己创建的 Meta 应用来连接：在应用后台为你的账号生成令牌并粘贴。不需要 Facebook 主页，Isla 会在聊天中一步一步引导你。适用于专业账号（商家或创作者）。",
        ],
      },
    },
  },
  {
    id: "2026-12-10-chat-html-file-preview",
    kind: "app",
    date: "2026-12-10",
    copy: {
      en: {
        title: "See HTML charts in chat",
        changes: ["When an agent links a saved HTML report, its chart appears in the reply. Collapse it by clicking the filename, or expand the preview to read the full report. Larger files open in the full viewer."],
      },
      ja: {
        title: "HTML のグラフをチャットに表示",
        changes: ["エージェントが保存した HTML レポートへのリンクを返信すると、グラフがその場に表示されます。ファイル名をクリックすると折りたためます。「プレビューを拡大」からは、大きなファイルも含めてレポート全体を読めます。"],
      },
      "zh-CN": {
        title: "在聊天里直接查看 HTML 图表",
        changes: ["智能体在回复中引用保存的 HTML 报告时，图表会直接出现在回复里。点击文件名可收起图表，点击「展开预览」可阅读完整报告。较大的文件可在完整预览中查看。"],
      },
    },
  },
  {
    id: "2026-12-10-mac-windows",
    kind: "app",
    date: "2026-12-10",
    copy: {
      en: {
        title: "Mac app: This Mac and the cloud in two windows",
        changes: [
          "The Agent OS app for Mac can now open more than one window, so you can keep This Mac and a cloud agent computer side by side. Choose File → New Window, or point at a computer in the computer menu and choose Open in a new window. The app opens with the same windows next time.",
          "In Agent OS Cloud, the computer menu now shows the agent computer on this Mac by name, with whether it is running. Before, it was one long line of text.",
          "This comes with the next Agent OS app for Mac.",
        ],
      },
      ja: {
        title: "Mac アプリ：この Mac とクラウドを 2 つのウィンドウで",
        changes: [
          "Mac 版 Agent OS アプリで複数のウィンドウを開けるようになり、この Mac とクラウドのエージェントコンピューターを並べて使えます。「File → New Window」を選ぶか、コンピューターメニューでコンピューターにポインタを合わせて「新しいウィンドウで開く」を選んでください。次に開いたときも同じウィンドウが開きます。",
          "Agent OS Cloud のコンピューターメニューに、この Mac のエージェントコンピューターが名前と稼働状況つきで表示されるようになりました。これまでは長い 1 行のテキストでした。",
          "次の Mac 版 Agent OS アプリから使えます。",
        ],
      },
      "zh-CN": {
        title: "Mac 应用：用两个窗口同时打开此 Mac 和云端",
        changes: [
          "Mac 版 Agent OS 应用现在可以打开多个窗口，你可以把此 Mac 和云端智能体电脑并排使用。选择“File → New Window”，或在电脑菜单中将指针移到某台电脑上并选择“在新窗口中打开”。下次打开应用时会恢复相同的窗口。",
          "在 Agent OS Cloud 中，电脑菜单现在会显示此 Mac 上智能体电脑的名称和运行状态。之前只是一长行文字。",
          "此功能将随下一版 Mac 版 Agent OS 应用提供。",
        ],
      },
    },
  },
  {
    id: "2026-12-10-mac-update-checks",
    kind: "app",
    date: "2026-12-10",
    copy: {
      en: {
        title: "Mac app: looks for updates every three hours",
        changes: [
          "The Agent OS app for Mac now looks for a new version every three hours, so updates reach you sooner. Before, it looked for a new app only once a day.",
          "Check for updates in Settings → Overview now also looks for a new version of the app itself. When there is one, it opens in its own window.",
          "This comes with the next Agent OS app for Mac.",
        ],
      },
      ja: {
        title: "Mac アプリ：3 時間ごとにアップデートを確認",
        changes: [
          "Mac 版 Agent OS アプリが 3 時間ごとに新しいバージョンを確認するようになり、アップデートが早く届きます。これまでアプリ本体の確認は 1 日 1 回でした。",
          "「設定 → 概要」の「更新を確認」で、アプリ本体の新しいバージョンも確認するようになりました。見つかると、専用のウィンドウで表示されます。",
          "次の Mac 版 Agent OS アプリから使えます。",
        ],
      },
      "zh-CN": {
        title: "Mac 应用：每三小时检查一次更新",
        changes: [
          "Mac 版 Agent OS 应用现在每三小时检查一次新版本，更新会更快送达。之前应用本身每天只检查一次。",
          "“设置 → 概览”中的“检查更新”现在也会检查应用本身的新版本。如有新版本，会在单独的窗口中显示。",
          "此功能将随下一版 Mac 版 Agent OS 应用提供。",
        ],
      },
    },
  },
  {
    id: "2026-12-09-mac-cloud-computer-list",
    kind: "app",
    date: "2026-12-09",
    copy: {
      en: {
        title: "Choose a cloud agent computer from this Mac",
        changes: [
          "In the next Mac app, the computer menu groups your local computer under This Mac and your cloud computers under Agent OS Cloud. Select a cloud computer to open its HQ, or sign in to see your list.",
          "If your account can create a cloud computer, choose Create cloud computer below the cloud list to open the setup form.",
        ],
      },
      ja: {
        title: "この Mac からクラウドのエージェントコンピューターを選択",
        changes: [
          "次の Mac 版アプリでは、コンピューターメニューの「この Mac」にローカルのエージェントコンピューターが、「Agent OS Cloud」にクラウドの一覧が表示されます。クラウドのコンピューターを選ぶと、その HQ が開きます。サインイン前は、同じメニューからサインインできます。",
          "作成権限のあるアカウントでは、クラウドの一覧の下にある「クラウドコンピューターを作成」から設定フォームを開けます。",
        ],
      },
      "zh-CN": {
        title: "从这台 Mac 选择云端智能体电脑",
        changes: [
          "在下一版 Mac 应用中，电脑菜单会在「此 Mac」下显示本机智能体电脑，在「Agent OS Cloud」下列出云端智能体电脑。选择一台云端电脑即可打开它的 HQ。尚未登录时，可从同一菜单登录查看列表。",
          "如果你的账号拥有创建权限，可点击云端列表下方的「创建云端电脑」打开设置表单。",
        ],
      },
    },
  },
  {
    id: "2026-12-09-mac-start-progress",
    kind: "app",
    date: "2026-12-09",
    copy: {
      en: {
        title: "Mac app: the window shows how far Agent OS has started",
        changes: [
          "When you open the Agent OS app for Mac, its window now appears right away and ticks off each step while Agent OS starts on your Mac, with how long it usually takes. Before, nothing showed for about 15 seconds.",
          "Clicking the Agent OS icon in the Dock while it starts now opens the window.",
          "If Agent OS cannot start, you can try again, open Agent OS Cloud, or view the error details from the same window.",
          "This comes with the next Agent OS app for Mac.",
        ],
      },
      ja: {
        title: "Mac アプリ：起動の進み具合をウィンドウに表示",
        changes: [
          "Mac 版 Agent OS アプリを開くと、すぐにウィンドウが表示され、この Mac で Agent OS が起動するまでの各ステップが完了するたびにチェックが付きます。ふだんどれくらいで準備ができるかも表示されます。これまでは約 15 秒間、何も表示されませんでした。",
          "起動中に Dock の Agent OS アイコンをクリックしても、ウィンドウが開くようになりました。",
          "起動できないときは、同じウィンドウから再試行したり、Agent OS Cloud を開いたり、エラーの詳細を確認したりできます。",
          "次の Mac 版 Agent OS アプリから使えます。",
        ],
      },
      "zh-CN": {
        title: "Mac 应用：窗口显示 Agent OS 的启动进度",
        changes: [
          "打开 Mac 版 Agent OS 应用时，窗口现在会立即出现，并在 Agent OS 在这台 Mac 上启动的过程中逐项勾选已完成的步骤，同时显示通常需要多长时间。之前大约 15 秒内什么都不显示。",
          "启动过程中点击程序坞中的 Agent OS 图标，现在也会打开窗口。",
          "如果 Agent OS 无法启动，可以直接在同一窗口重试、打开 Agent OS Cloud 或查看错误详情。",
          "此功能将随下一版 Mac 版 Agent OS 应用提供。",
        ],
      },
    },
  },
  {
    id: "2026-12-09-font-size-5-percent-steps",
    kind: "app",
    date: "2026-12-09",
    copy: {
      en: {
        title: "Finer font size steps",
        changes: [
          "The Font size slider in Settings → Account → Appearance now moves in 5% steps from 90% to 130%, so you can pick sizes such as 95%, 105% or 110%. A size you chose before stays as it was.",
        ],
      },
      ja: {
        title: "文字サイズを細かく調整できます",
        changes: [
          "設定 → アカウント → 表示の「文字サイズ」スライダーが、90%から130%まで5%刻みで動くようになりました。95%、105%、110%なども選べます。以前に選んだサイズはそのまま使われます。",
        ],
      },
      "zh-CN": {
        title: "字号可以更细地调整",
        changes: [
          "「设置 → 账户 → 外观」中的「字号」滑块现在以 5% 为一档，从 90% 调到 130%，可以选择 95%、105%、110% 等大小。之前选择的字号保持不变。",
        ],
      },
    },
  },
  {
    id: "2026-12-09-pinned-unpin-on-hover",
    kind: "app",
    date: "2026-12-09",
    copy: {
      en: {
        title: "Pinned chats use the full sidebar width",
        changes: [
          "In HQ's Pinned list, a chat's title now starts at the edge of the row. The pin that unpins it appears at the right only while you point at the row or move to it with the keyboard. On a phone it stays visible.",
        ],
      },
      ja: {
        title: "ピン留めしたチャットがサイドバーの幅いっぱいに表示されます",
        changes: [
          "HQ の「ピン留め」で、チャットのタイトルが行の端から表示されるようになりました。ピン留めを外すピンは、行にポインターを合わせるか、キーボードで移動したときだけ右端に表示されます。スマートフォンでは常に表示されます。",
        ],
      },
      "zh-CN": {
        title: "置顶的聊天占满侧边栏宽度",
        changes: [
          "在 HQ 的“已置顶”列表中，聊天标题现在从行的边缘开始显示。用于取消置顶的图钉只在鼠标指向该行或用键盘移到该行时出现在右侧。在手机上它始终显示。",
        ],
      },
    },
  },
  {
    id: "2026-12-09-connect-key-icon",
    kind: "app",
    date: "2026-12-09",
    copy: {
      en: {
        title: "Facebook and X connect buttons show a key",
        changes: [
          "On an agent's Facebook and X cards, the button that saves the keys you paste (Connect Facebook, Replace connection, Connect X, Replace keys) now shows a key, like the other cards that take a key, instead of a send arrow that looked like it would send a message.",
        ],
      },
      ja: {
        title: "Facebook と X の接続ボタンが鍵のアイコンになりました",
        changes: [
          "エージェントの Facebook と X のカードで、貼り付けたキーを保存するボタン（「Facebook を接続」「接続を差し替える」「X を接続」「キーを置き換える」）が、キーを入力するほかのカードと同じ鍵のアイコンになりました。これまではメッセージを送るように見える送信の矢印でした。",
        ],
      },
      "zh-CN": {
        title: "Facebook 和 X 的连接按钮改为钥匙图标",
        changes: [
          "在智能体的 Facebook 和 X 卡片上，保存你粘贴的密钥的按钮（“连接 Facebook”“替换连接”“连接 X”“替换密钥”）现在显示钥匙图标，与其他需要输入密钥的卡片一致，不再是看起来像要发送消息的发送箭头。",
        ],
      },
    },
  },
  {
    id: "2026-12-09-chat-queue-animation",
    kind: "app",
    date: "2026-12-09",
    copy: {
      en: {
        title: "A quieter wait for chat replies",
        changes: ["The loading animation is amber while a reply is queued and returns to its usual color when work starts. Hover over it or focus it with the keyboard to see the reason for the wait. Screen readers announce the same detail."],
      },
      ja: {
        title: "返信を待つ間のチャット表示をシンプルに",
        changes: ["読み込みアニメーションは返信の開始を待つ間は琥珀色になり、作業が始まると通常の色に戻ります。ポインターを合わせるか、キーボードでフォーカスすると、待機の理由を確認できます。スクリーンリーダーでも同じ理由を読み上げます。"],
      },
      "zh-CN": {
        title: "等待回复时，聊天界面更简洁",
        changes: ["回复排队时，加载动画呈琥珀色，开始处理后恢复原色。将鼠标悬停在动画上，或用键盘将焦点移到动画上，即可查看等待原因。屏幕阅读器也会读出同样的说明。"],
      },
    },
  },
  {
    id: "2026-12-09-ivy-setup-checklist",
    kind: "app",
    date: "2026-12-09",
    copy: {
      en: { title: "Follow dashboard setup in chat", changes: ["Open Setup in a specialist’s chat to see its dashboard checklist. Select any step to discuss it with the specialist in your setup chat. Ivy’s steps cover your brand, competitors, questions, market, measurement plan, and dashboard. The orange dot turns green when the dashboard is ready. Update an existing Ivy in Talent for per-step progress in ongoing setup chats."] },
      ja: { title: "ダッシュボードのセットアップ手順をチャットで確認", changes: ["ダッシュボードを設定するスペシャリストのチャットで「セットアップ」を開くと、手順を確認できます。項目を選ぶと、その項目についてセットアップのチャットで相談できます。Ivy ではブランド、競合、質問、対象市場、計測プラン、ダッシュボードの準備状況を確認できます。準備が整うとオレンジの点が緑に変わります。すでに進行中のチャットでも各項目の進捗を記録するには、タレントプールで Ivy を更新してください。"] },
      "zh-CN": { title: "在聊天中查看仪表盘设置进度", changes: ["在支持仪表盘设置的专家聊天中打开“设置”，即可查看对应的清单。点击任意步骤，就能在设置对话中和专家讨论该步骤。Ivy 的清单包含品牌、竞品、问题、市场、监测方案及仪表盘。仪表盘准备就绪后，橙点变为绿点。在人才库更新已有的 Ivy，即可在进行中的设置对话中记录各项进度。"] },
    },
  },
  {
    id: "2026-12-09-lea-browser-tab",
    kind: "app",
    date: "2026-12-09",
    copy: {
      en: {
        title: "Landing Page Lea shows her draft in the Browser tab",
        changes: [
          "Lea now opens the page she is building in her own browser, so you can watch the draft and click through it in the Browser tab beside the chat before anything is uploaded to Cloudflare.",
          "A Lea you already added gets this with Update in the Talent pool.",
        ],
      },
      ja: {
        title: "ランディングページ Lea の下書きを「ブラウザ」タブで見られます",
        changes: [
          "Lea が制作中のページを自分のブラウザで開くようになりました。Cloudflare にアップロードする前の下書きを、チャット横の「ブラウザ」タブで見たり操作したりできます。",
          "すでに追加済みの Lea は、タレントプールの「更新」で使えるようになります。",
        ],
      },
      "zh-CN": {
        title: "落地页 Lea 的草稿可以在“浏览器”标签页中查看",
        changes: [
          "Lea 现在会在自己的浏览器中打开正在制作的页面，上传到 Cloudflare 之前，你就能在聊天旁的“浏览器”标签页中查看草稿并点击操作。",
          "已添加的 Lea 在人才库中点击“更新”即可使用。",
        ],
      },
    },
  },
  {
    id: "2026-12-09-panel-sizes-kept",
    kind: "app",
    date: "2026-12-09",
    copy: {
      en: {
        title: "Panels keep the size you drag them to",
        changes: [
          "In a chat, the files panel beside the conversation now stays as wide as you dragged it after you reload the page or come back later. A panel you narrowed beside an agent's Browser tab stays narrowed too.",
          "In an HQ group, the open thread beside the conversation keeps its width the same way.",
          "Sizes are kept in this browser, so another browser or device keeps its own.",
        ],
      },
      ja: {
        title: "パネルの幅が、ドラッグした大きさのまま残ります",
        changes: [
          "チャットで会話の横にあるファイルパネルを広げたり狭めたりすると、ページを再読み込みしても、あとで開き直しても、その幅のまま表示されます。エージェントのブラウザタブの横で狭めた幅も、そのまま残ります。",
          "HQ のグループで会話の横に開いたスレッドも、同じように幅が残ります。",
          "幅はこのブラウザに保存されます。別のブラウザや端末では、それぞれの幅になります。",
        ],
      },
      "zh-CN": {
        title: "面板会保持你拖动后的大小",
        changes: [
          "在聊天中，对话旁的文件面板拖动调整宽度后，刷新页面或稍后再打开时都会保持该宽度。在智能体的浏览器标签旁调窄的宽度也会保留。",
          "在 HQ 群组中，对话旁打开的消息串也同样会保持宽度。",
          "宽度保存在当前浏览器中，其他浏览器或设备各自保留自己的宽度。",
        ],
      },
    },
  },
  {
    id: "2026-12-09-github-picked-repositories",
    kind: "app",
    date: "2026-12-09",
    copy: {
      en: {
        title: "GitHub: an agent can work in only the repositories you pick",
        changes: [
          "The GitHub card now offers three levels: read the repositories you pick, work in the repositories you pick, or full access. With \"Work in the repositories you pick\", the agent can push, open pull requests and comment only in the repositories you choose on GitHub's own screen. GitHub refuses it everywhere else.",
          "Repositories are chosen per GitHub account: another agent you connect with the same account and the same option reaches the same repositories.",
          "Landing Page Lea starts on this option, marked Recommended. Agents already connected to GitHub keep their connection.",
        ],
      },
      ja: {
        title: "GitHub：選んだリポジトリだけでエージェントに作業させられます",
        changes: [
          "GitHub カードで「選んだリポジトリを読み取る」「選んだリポジトリで作業する」「フルアクセス」の 3 つから選べるようになりました。「選んだリポジトリで作業する」では、GitHub の画面で選んだリポジトリに限り、エージェントがプッシュ・プルリクエストの作成・コメントを行えます。それ以外のリポジトリへの操作は GitHub が拒否します。",
          "リポジトリの選択は GitHub アカウント単位です。同じアカウント・同じ選択肢で接続した別のエージェントも、同じリポジトリを扱えます。",
          "ランディングページ Lea はこの選択肢から始まり、「おすすめ」と表示されます。すでに GitHub に接続済みのエージェントは、そのまま使えます。",
        ],
      },
      "zh-CN": {
        title: "GitHub：可以让智能体只在你选定的仓库中工作",
        changes: [
          "GitHub 卡片现在提供三个选项：读取你选定的仓库、在你选定的仓库中工作、完全访问。选择“在你选定的仓库中工作”后，智能体只能在你于 GitHub 页面上选定的仓库中推送、创建 Pull Request 和评论，在其他仓库的操作都会被 GitHub 拒绝。",
          "仓库按 GitHub 账号选择：用同一账号、同一选项连接的其他智能体，也能访问相同的仓库。",
          "落地页 Lea 默认使用此选项，并标注“推荐”。已连接 GitHub 的智能体保持原有连接。",
        ],
      },
    },
  },
  {
    id: "2026-12-09-phone-hq-tabs-drive-picker",
    kind: "app",
    date: "2026-12-09",
    copy: {
      en: {
        title: "Tidier HQ and Drive on a phone",
        changes: [
          "On a phone, the Agent Headquarters tab at the bottom of the screen now reads \"HQ\", so its name no longer runs into the Projects tab.",
          "On a phone, the org chart's working count sits in one row with the buttons beside it, instead of on a row of its own above them.",
          "On a phone, Drive's agent picker is now the app's own menu, with each agent's picture, in place of the browser's plain list.",
        ],
      },
      ja: {
        title: "スマートフォンでのエージェント本部とドライブを見やすくしました",
        changes: [
          "スマートフォンの画面下にあるエージェント本部のタブは「本部」と表示されるようになり、名前がプロジェクトのタブに重ならなくなりました。",
          "スマートフォンでは、組織図の作業中の数が、横のボタンと同じ 1 行に並ぶようになりました。これまではボタンの上に別の行で表示されていました。",
          "スマートフォンのドライブで、エージェントを選ぶ一覧が、ブラウザー標準のリストではなくアプリのメニューになり、各エージェントのアイコンも表示されます。",
        ],
      },
      "zh-CN": {
        title: "手机上的智能体总部和云盘更整齐了",
        changes: [
          "在手机上，屏幕底部的智能体总部标签现在显示为“总部”，名称不再与项目标签重叠。",
          "在手机上，组织图中的工作中数量现在与旁边的按钮排在同一行，而不是单独占据按钮上方的一行。",
          "在手机上，云盘中选择智能体的列表现在使用应用自己的菜单，并显示每个智能体的头像，不再是浏览器自带的列表。",
        ],
      },
    },
  },
  {
    id: "2026-12-09-talent-hire-in-progress",
    kind: "app",
    date: "2026-12-09",
    copy: {
      en: {
        title: "The Talent pool shows a hire that is still running",
        changes: [
          "When you hire a specialist that installs a tool first, such as Landing Page Lea, and press \"Run in background\", its card now says \"Adding…\" until it joins your team. Before, the card still offered Hire. It keeps saying so after a page reload, and opening the card shows \"Adding…\" instead of a Hire button.",
        ],
      },
      ja: {
        title: "タレントプールで、採用中のスペシャリストがわかるようになりました",
        changes: [
          "ランディングページ Lea のように、先にツールをインストールするスペシャリストを採用して「バックグラウンドで実行」を押すと、チームに加わるまでカードに「追加中…」と表示されるようになりました。これまではカードに「採用」が表示されたままでした。ページを再読み込みしても表示は変わらず、カードを開いても「採用」ボタンではなく「追加中…」と表示されます。",
        ],
      },
      "zh-CN": {
        title: "人才库会显示仍在进行中的聘用",
        changes: [
          "聘用落地页 Lea 这类需要先安装工具的专家并点击“在后台运行”后，在加入你的团队之前，卡片现在会显示“添加中…”。以前卡片上仍然显示“聘用”。刷新页面后也会继续显示，打开卡片时显示的是“添加中…”，而不是“聘用”按钮。",
        ],
      },
    },
  },
  {
    id: "2026-12-09-dataforseo-sign-in",
    kind: "app",
    date: "2026-12-09",
    copy: {
      en: {
        title: "AI Visibility Ivy can sign in to DataForSEO again",
        changes: [
          "Signing in to DataForSEO for AI Visibility Ivy works again. Since 8 December, DataForSEO's server has been giving a wrong address for itself, so the sign-in failed with \"Protected resource … does not match expected …\" and a saved sign-in could not renew. If Ivy shows Reconnect DataForSEO, press it once. If your saved sign-in is still good, it reconnects without asking you to sign in again.",
        ],
      },
      ja: {
        title: "AI検索分析 Ivy が DataForSEO に再びサインインできます",
        changes: [
          "AI検索分析 Ivy の DataForSEO へのサインインが、また使えるようになりました。12月8日から DataForSEO のサーバーが自分のアドレスを誤って伝えるようになり、「Protected resource … does not match expected …」というエラーでサインインできず、保存済みのサインインも更新できなくなっていました。Ivy に「DataForSEOを再接続」が表示されている場合は、一度押してください。保存済みのサインインがまだ有効なら、サインインし直さずにつながります。",
        ],
      },
      "zh-CN": {
        title: "AI 搜索分析 Ivy 可以再次登录 DataForSEO",
        changes: [
          "AI 搜索分析 Ivy 登录 DataForSEO 的功能已恢复。自 12 月 8 日起，DataForSEO 的服务器开始给出错误的自身地址，登录会失败并提示“Protected resource … does not match expected …”，已保存的登录也无法续期。如果 Ivy 显示“重新连接 DataForSEO”，请点击一次。如果已保存的登录仍然有效，无需重新登录即可连接。",
        ],
      },
    },
  },
  {
    id: "2026-12-08-lea-cloudflare",
    kind: "app",
    date: "2026-12-08",
    copy: {
      en: {
        title: "Landing Page Lea connects to Cloudflare",
        changes: [
          "Landing Page Lea's page now has a \"Cloudflare\" card. The card walks you through making an API token for your one Cloudflare account and keeps it out of the chat. With it, Lea shows each change at its own preview link and publishes the version you approved. Press Update on Lea in the Talent pool once your agent computer is on 0.375.0. Adding Lea now also installs the Cloudflare CLI.",
          "A Cloudflare token can also be shared across agents under Settings → Keychain, with your approval for each agent that uses it.",
        ],
      },
      ja: {
        title: "ランディングページ Lea が Cloudflare に接続できるようになりました",
        changes: [
          "ランディングページ Lea のページに「Cloudflare」カードが追加されました。カードの手順に沿って、1 つの Cloudflare アカウント用の API トークンを作成でき、トークンはチャットに出ません。接続すると、Lea は変更ごとにプレビューリンクを見せ、あなたが承認した版を公開します。エージェントコンピューターが 0.375.0 になったら、タレントプールで Lea の「更新」を押してください。これから Lea を追加すると、Cloudflare CLI も一緒にインストールされます。",
          "Cloudflare のトークンは、設定 → キーチェーンで複数のエージェントと共有することもできます。使うエージェントごとにあなたの承認が必要です。",
        ],
      },
      "zh-CN": {
        title: "落地页 Lea 可以连接 Cloudflare 了",
        changes: [
          "落地页 Lea 的页面上新增了「Cloudflare」卡片。按照卡片的步骤，可以为你的一个 Cloudflare 账号创建 API 令牌，令牌不会出现在聊天中。连接后，Lea 会为每次修改提供预览链接，并发布你批准的版本。智能体电脑更新到 0.375.0 后，请在人才库中点击 Lea 的“更新”。现在添加 Lea 时，也会一并安装 Cloudflare CLI。",
          "也可以在设置 → 钥匙串中让多个智能体共用一个 Cloudflare 令牌，每个使用它的智能体都需要你的批准。",
        ],
      },
    },
  },
  {
    id: "2026-12-08-coding-agents-project-deps",
    kind: "app",
    date: "2026-12-08",
    copy: {
      en: {
        title: "Claude Code Cody and Codex Ada install a project's own dependencies",
        changes: [
          "When you ask Claude Code Cody or Codex Ada to build or preview a project whose dependencies aren't installed yet, they now install them first, with the project's own package manager, and they install what you ask them to. Before, they treated this like adding a new tool and reported the build as blocked. They still add no test tool and download no browser on their own. Press Update on them in the Talent pool to get it.",
        ],
      },
      ja: {
        title: "Claude Code Cody と Codex Ada が、プロジェクト自身の依存関係をインストールします",
        changes: [
          "依存関係がまだインストールされていないプロジェクトのビルドやプレビューを Claude Code Cody や Codex Ada に頼むと、そのプロジェクトのパッケージマネージャーで先にインストールするようになりました。あなたが頼んだものもインストールします。これまでは新しいツールの追加と同じように扱い、ビルドできないと報告していました。テストツールの追加やブラウザのダウンロードを自分の判断で行わないのは、これまでどおりです。タレントプールでそれぞれの「更新」を押すと反映されます。",
        ],
      },
      "zh-CN": {
        title: "Claude Code Cody 和 Codex Ada 会安装项目自身的依赖",
        changes: [
          "当你让 Claude Code Cody 或 Codex Ada 构建或预览一个依赖还没安装的项目时，它们现在会先用项目自己的包管理器安装依赖，你要求安装的东西也会安装。以前，它们把这当作添加新工具，并报告无法构建。它们仍然不会自作主张添加测试工具或下载浏览器。请在人才库中分别点击“更新”。",
        ],
      },
    },
  },
  {
    id: "2026-12-08-group-owner-adds-agent",
    kind: "app",
    date: "2026-12-08",
    copy: {
      en: {
        title: "Add your own agent to a group without sharing it first",
        changes: [
          "In a members-only group you are in, you can now add your own private agent as it is, and everyone in the group can mention it there. Before, you had to share the agent with each member first. They still cannot use it outside the group. In the group it works with the accounts connected to it, as it does for you, so add it where you would let those people ask it.",
          "Someone else's private agent joins when its owner adds it, or when every member already has run access. If the owner leaves the group, the agent stops answering there. Groups open to everyone still take only agents shared with everyone.",
          "Hover over a group in the sidebar to open its settings, as you can for an agent.",
        ],
      },
      ja: {
        title: "自分のエージェントを、共有せずにグループへ追加できます",
        changes: [
          "自分が入っているメンバー限定のグループには、自分の非公開エージェントをそのまま追加できるようになりました。追加すると、グループの全員がそのグループ内でメンションできます。これまでは、先にメンバー一人ひとりへ共有する必要がありました。グループの外では、これまでどおり使えません。グループ内では、あなたが使うときと同じく、エージェントに接続されたアカウントで動きます。その人たちに依頼を任せられるグループに追加してください。",
          "ほかの人の非公開エージェントは、オーナー本人が追加するか、全員に実行権限がある場合に追加できます。オーナーがグループを抜けると、そのエージェントはグループで応答しなくなります。全員に公開のグループに追加できるのは、これまでどおり全員と共有されたエージェントだけです。",
          "サイドバーのグループにカーソルを合わせると、エージェントと同じように設定を開けます。",
        ],
      },
      "zh-CN": {
        title: "无需先共享，就能把自己的智能体加入群组",
        changes: [
          "在你所在的仅成员群组中，现在可以直接添加你自己的私有智能体，群组中的每个人都可以在群组内 @ 它。以前，你需要先把智能体共享给每位成员。他们仍然不能在群组之外使用它。在群组中，它和为你工作时一样，使用已连接到它的账号，所以请把它加入你愿意让这些人向它提问的群组。",
          "其他人的私有智能体需要由所有者添加，或者每位成员都已有运行权限。所有者离开群组后，该智能体不再在群组中回复。所有人可见的群组仍然只接受向所有人共享的智能体。",
          "将鼠标悬停在侧边栏的群组上，即可像智能体一样打开它的设置。",
        ],
      },
    },
  },
  {
    id: "2026-12-08-release-history-30-days",
    kind: "app",
    date: "2026-12-08",
    copy: {
      en: {
        title: "Release history shows the last 30 days",
        changes: [
          "Release history in Settings → Overview now lists the changes from the last 30 days, so it opens quickly and stays easy to read. What an update to your agent computer includes is still listed in full under Agent computer release notes, however many versions it skips.",
        ],
      },
      ja: {
        title: "更新履歴は過去 30 日間を表示します",
        changes: [
          "「設定 → 概要」の更新履歴には、過去 30 日間の変更が表示されるようになりました。すばやく開き、読みやすくなります。エージェントコンピューターのアップデートに含まれる変更は、何バージョン分であっても、これまでどおり「エージェントコンピューターの更新内容」にすべて表示されます。",
        ],
      },
      "zh-CN": {
        title: "更新记录显示最近 30 天",
        changes: [
          "“设置 → 概览”中的更新记录现在列出最近 30 天的更改，打开更快，也更易阅读。智能体电脑更新所包含的更改，无论跨越多少个版本，仍会在“智能体电脑更新说明”中完整列出。",
        ],
      },
    },
  },
  {
    id: "2026-12-08-coding-agents-folder-first",
    kind: "app",
    date: "2026-12-08",
    copy: {
      en: {
        title: "Claude Code Cody and Codex Ada make a new folder before working in it",
        changes: [
          "When Claude Code Cody or Codex Ada starts something new, it now makes the folder for the work first and only then starts the run there. Before, a run could fail at its first try because its folder did not exist yet. Press Update on them in the Talent pool to get it.",
        ],
      },
      ja: {
        title: "Claude Code Cody と Codex Ada は、新しいフォルダを作ってから作業します",
        changes: [
          "Claude Code Cody や Codex Ada は、新しい作業を始めるとき、先に作業用のフォルダを作ってから、そこで実行を始めるようになりました。これまでは、フォルダがまだないために、実行が最初の 1 回目で失敗することがありました。タレントプールでそれぞれの「更新」を押すと反映されます。",
        ],
      },
      "zh-CN": {
        title: "Claude Code Cody 和 Codex Ada 先建好新文件夹再开始工作",
        changes: [
          "Claude Code Cody 或 Codex Ada 开始新工作时，现在会先创建工作用的文件夹，然后才在那里启动运行。以前，运行可能因为文件夹还不存在而在第一次尝试时失败。请在人才库中分别点击“更新”。",
        ],
      },
    },
  },
  {
    id: "2026-12-08-mac-account-cloud-profile",
    kind: "app",
    date: "2026-12-08",
    copy: {
      en: { title: "Use your cloud profile on your Mac", changes: ["In Settings → Account, sign in to Agent OS Cloud to share files by link. If your account has a name or picture, you can preview and apply it to your Mac profile.", "The cloud icon marks the sign-in screens. Compare the Mac linking code on both screens before approving the link."] },
      ja: { title: "Mac でクラウドのプロフィールを使う", changes: ["「設定」→「アカウント」から Agent OS Cloud にサインインして、ファイルをリンクで共有できます。登録済みの名前やプロフィール画像を確認し、この Mac に適用できます。", "サインイン画面にはクラウドのアイコンが付きました。両方の画面に表示された「Mac の連携コード」を照合してから連携できます。"] },
      "zh-CN": { title: "在 Mac 上使用云端个人资料", changes: ["在「设置」→「账号」中登录 Agent OS Cloud，即可通过链接共享文件。你可以预览云端账号已有的名称或头像，然后将其应用到这台 Mac。", "登录页面使用了新的云朵图标。关联前，请核对两个页面上的 Mac 关联码。"] },
    },
  },
  {
    id: "2026-12-08-files-panel-width",
    kind: "app",
    date: "2026-12-08",
    copy: {
      en: {
        title: "Widen the Files panel for every agent",
        changes: [
          "The Files panel beside a chat can now be dragged as wide as three fifths of the window for every agent. Before, only agents with a Browser tab could go past a narrow limit.",
        ],
      },
      ja: {
        title: "どのエージェントでもファイルパネルを広げられる",
        changes: [
          "チャットの横のファイルパネルは、どのエージェントでもウィンドウ幅の 5 分の 3 までドラッグで広げられるようになりました。これまではブラウザタブのあるエージェントだけが、狭い上限を超えて広げられました。",
        ],
      },
      "zh-CN": {
        title: "所有智能体的文件面板都可以拉宽",
        changes: [
          "聊天旁边的文件面板现在对所有智能体都可以拖动到窗口宽度的五分之三。以前只有带浏览器标签页的智能体才能超过较窄的上限。",
        ],
      },
    },
  },
  {
    id: "2026-12-08-landing-page-specialist",
    kind: "app",
    date: "2026-12-08",
    copy: {
      en: { title: "Landing Page Lea joins Talent", changes: ["Add Lea to create and maintain landing pages in your own repository. Review the exact revision at its own preview link before approving publication. The full landing-page skill comes with agent computer 0.371.0."] },
      ja: { title: "Talent にランディングページ Lea が登場", changes: ["Lea を追加すると、お客様のリポジトリでランディングページを制作・更新し、その版専用のプレビューリンクで確認してから公開を承認できます。専用スキルはエージェントコンピューター 0.371.0 に含まれます。"] },
      "zh-CN": { title: "落地页 Lea 加入人才库", changes: ["添加 Lea 即可在自己的仓库中创建和维护落地页，通过每个版本的专属预览链接确认改动后，再批准发布。完整的落地页技能随智能体电脑 0.371.0 提供。"] },
    },
  },
  {
    id: "2026-12-08-mac-cloud-opens-sign-in",
    kind: "app",
    date: "2026-12-08",
    copy: {
      en: {
        title: "Mac app: Agent OS Cloud opens on sign-in",
        changes: [
          "In the Agent OS app for Mac, choosing Agent OS Cloud showed the Agent OS website's home page. It now opens the sign-in page, or your agent computer in the cloud if you're already signed in.",
        ],
      },
      ja: {
        title: "Mac アプリ：Agent OS Cloud はサインイン画面から開く",
        changes: [
          "Mac 版 Agent OS アプリで Agent OS Cloud を選ぶと、Agent OS の Web サイトのトップページが表示されていました。今後はサインイン画面が開き、サインイン済みの場合はクラウドのエージェントコンピューターが開きます。",
        ],
      },
      "zh-CN": {
        title: "Mac 应用：Agent OS Cloud 从登录页面打开",
        changes: [
          "在 Mac 版 Agent OS 应用中选择 Agent OS Cloud 时，之前显示的是 Agent OS 网站的首页。现在会打开登录页面；如果已经登录，则直接打开你在云端的智能体电脑。",
        ],
      },
    },
  },
  {
    id: "2026-12-08-mac-download-toast",
    kind: "app",
    date: "2026-12-08",
    copy: {
      en: {
        title: "Mac app: a download says where the file went",
        changes: [
          "In the Agent OS app for Mac, a file you download now shows a notice in the corner: \"Downloading…\" while it comes, then \"Saved to Downloads\" with the file's name. Show in Finder opens the folder with the file selected.",
          "This comes with the next Agent OS app for Mac.",
        ],
      },
      ja: {
        title: "Mac アプリ：ダウンロードしたファイルの保存先を表示",
        changes: [
          "Mac 版 Agent OS アプリでファイルをダウンロードすると、画面の隅にお知らせが出るようになりました。保存中は「ダウンロード中…」、保存されるとファイル名とともに「ダウンロードフォルダーに保存しました」と表示されます。「Finder で表示」を押すと、そのファイルを選択した状態でフォルダーが開きます。",
          "次の Mac 版 Agent OS アプリから使えます。",
        ],
      },
      "zh-CN": {
        title: "Mac 应用：下载后会显示文件保存到了哪里",
        changes: [
          "在 Mac 版 Agent OS 应用中下载文件时，屏幕角落现在会显示提示：下载过程中显示“正在下载…”，完成后显示文件名和“已保存到「下载」文件夹”。点击「在访达中显示」会打开该文件夹并选中这个文件。",
          "此功能将随下一版 Mac 版 Agent OS 应用提供。",
        ],
      },
    },
  },
  {
    id: "2026-12-07-ada-apps-on-the-mac",
    kind: "app",
    date: "2026-12-07",
    copy: {
      en: {
        title: "Codex Ada can use the apps on your Mac",
        changes: [
          "In the Mac app, in a chat with a folder on your Mac, ask Codex Ada to look at or do something in an app on that Mac, such as checking the Slack app for unread messages. Ada hands it to Codex on the Mac, which uses its Computer Use.",
          "Codex uses only the apps you set to Always allow for Computer Use in the ChatGPT desktop app. When an app isn’t allowed yet, Ada tells you how to allow it.",
          "To get this, press Update on Codex Ada in the Talent pool.",
        ],
      },
      ja: {
        title: "Codex Ada が Mac のアプリを使えるように",
        changes: [
          "Mac アプリで、Mac のフォルダを選んだチャットでは、その Mac のアプリを見ることや操作することを Codex Ada に頼めます。たとえば Slack アプリの未読の確認です。Ada は Mac の Codex に渡し、Codex が Computer Use で行います。",
          "Codex が使うのは、ChatGPT デスクトップアプリで Computer Use に「常に許可」したアプリだけです。まだ許可されていないアプリは、Ada が許可のしかたを案内します。",
          "利用するには、タレントプールで Codex Ada の「更新」を押してください。",
        ],
      },
      "zh-CN": {
        title: "Codex Ada 可以使用你 Mac 上的应用",
        changes: [
          "在 Mac 应用中，在选了 Mac 上文件夹的聊天里，可以让 Codex Ada 查看或操作那台 Mac 上的应用，比如查看 Slack 应用里的未读消息。Ada 会交给 Mac 上的 Codex，由 Codex 用 Computer Use 完成。",
          "Codex 只使用你在 ChatGPT 桌面应用里为 Computer Use 设为“始终允许”的应用。遇到还没允许的应用，Ada 会告诉你如何允许。",
          "要使用此功能，请在人才库中点按 Codex Ada 的“更新”。",
        ],
      },
    },
  },
  {
    id: "2026-12-07-font-size",
    kind: "app",
    date: "2026-12-07",
    copy: {
      en: {
        title: "Adjust the app’s font size",
        changes: ["In Settings → Account → Appearance, use the Font size slider to choose 90%, 100%, 115% or 130%. Text changes size immediately, and this browser remembers your choice."],
      },
      ja: {
        title: "アプリの文字サイズを変更できます",
        changes: ["設定 → アカウント → 表示の「文字サイズ」スライダーで、90%、100%、115%、130%から選べます。変更はすぐに反映され、選んだサイズはこのブラウザに保存されます。"],
      },
      "zh-CN": {
        title: "调整应用字号",
        changes: ["在「设置 → 账户 → 外观」中，拖动「字号」滑块即可选择 90%、100%、115% 或 130%。更改立即生效，此浏览器会记住你的选择。"],
      },
    },
  },
  {
    id: "2026-12-07-file-cards-open-preview",
    kind: "app",
    date: "2026-12-07",
    copy: {
      en: {
        title: "File cards open in the preview window",
        changes: [
          "In a chat’s Files, selecting a card opens the file in the same preview window as a file in the chat. Close it to return to the cards.",
          "Text and code files in the preview are readable in dark mode: their text now follows your light or dark theme.",
        ],
      },
      ja: {
        title: "ファイルのカードをプレビュー画面で開くように",
        changes: [
          "チャットの「ファイル」でカードを選ぶと、チャット内のファイルと同じプレビュー画面で開くようになりました。閉じるとカードの一覧に戻ります。",
          "プレビューのテキストファイルやコードがダークモードでも読みやすくなりました。文字の色がライトモードとダークモードに合わせて切り替わります。",
        ],
      },
      "zh-CN": {
        title: "文件卡片在预览窗口中打开",
        changes: [
          "在聊天的“文件”中选择卡片，文件会在与聊天中文件相同的预览窗口中打开。关闭后即可回到卡片列表。",
          "预览中的文本文件和代码在深色模式下也清晰可读：文字颜色会跟随你的浅色或深色主题。",
        ],
      },
    },
  },
  {
    id: "2026-12-07-toasts-follow-theme",
    kind: "app",
    date: "2026-12-07",
    copy: {
      en: {
        title: "Compact confirmations and clearer errors",
        changes: [
          "Confirmations appear in a small pill that fits the message. Error cards have a close button, and a failed specialist update shows the reason beneath the specialist’s name. Both follow your light or dark theme.",
        ],
      },
      ja: {
        title: "完了通知はコンパクトに、エラーは読みやすく",
        changes: [
          "完了通知はメッセージの長さに合わせたコンパクトな表示になりました。エラー通知は閉じることができ、スペシャリストの更新に失敗した場合は、その名前の下に理由が表示されます。どちらもライトモードとダークモードに対応しています。",
        ],
      },
      "zh-CN": {
        title: "完成提示更紧凑，错误信息更清晰",
        changes: [
          "完成提示会随文字长度调整大小。错误提示可以手动关闭。专员更新失败时，原因会显示在专员名称下方。两种提示都会跟随你的浅色或深色主题。",
        ],
      },
    },
  },
  {
    id: "2026-12-07-talent-highlights",
    kind: "app",
    date: "2026-12-07",
    copy: {
      en: {
        title: "Meet featured and new agents in the Talent pool",
        changes: ["Featured agents rotate every six seconds, starting with Meeting Minutes Emma. Pause the slideshow, swipe, or use the arrows to browse. You can also meet the three newest specialists. Select a card to open its profile."],
      },
      ja: {
        title: "タレントプールに注目のエージェントと新着エージェントが登場",
        changes: ["注目のエージェントは議事録 Emma から始まり、6秒ごとに切り替わります。一時停止したり、スワイプや矢印で切り替えたりできます。新着エージェントも3人紹介します。気になるカードを選ぶとプロフィールが開きます。"],
      },
      "zh-CN": {
        title: "在人才库中认识精选和新加入的智能体",
        changes: ["精选智能体从会议纪要 Emma 开始，每六秒切换一张卡片。你可以暂停轮播、滑动卡片或点按箭头浏览。人才库还会展示最近加入的三位专家。选择卡片即可查看资料。"],
      },
    },
  },
  {
    id: "2026-12-07-update-time",
    kind: "app",
    date: "2026-12-07",
    copy: {
      en: {
        title: "Choose when automatic updates restart your agent computer",
        changes: [
          "Under Automatic updates in Settings, owners and admins can now set Update time: the hours when an automatic update may restart the agent computer, for example 00:00–05:00 in your time zone. Outside those hours an awake agent computer keeps running its current version, and an update still waits until nothing is running. The default stays Any time.",
          "A sleeping agent computer still takes an update when it next wakes, which adds no restart. Update now works at any time.",
        ],
      },
      ja: {
        title: "自動アップデートで再起動する時間帯を選べるように",
        changes: [
          "設定の「自動アップデート」の下で、オーナーと管理者が「アップデートの時間帯」を設定できるようになりました。自動アップデートでエージェントコンピューターを再起動してよい時間帯です（例：お使いのタイムゾーンで 00:00〜05:00）。時間帯の外では、起動中のエージェントコンピューターは今のバージョンのまま動き続けます。アップデートは、これまでどおり実行中の作業がなくなるまで待ちます。初期設定は「いつでも」のままです。",
          "スリープ中のエージェントコンピューターは、次に起動したときにアップデートされます（再起動は増えません）。「今すぐ更新」はいつでも使えます。",
        ],
      },
      "zh-CN": {
        title: "可以选择自动更新重启智能体电脑的时间段",
        changes: [
          "在设置的「自动更新」下方，所有者和管理员现在可以设置「更新时间段」，即自动更新可以重启智能体电脑的时间，例如你所在时区的 00:00–05:00。在这个时间段之外，运行中的智能体电脑会继续使用当前版本。更新仍会等到没有任务在运行时才开始。默认仍为「任何时间」。",
          "处于休眠状态的智能体电脑会在下次唤醒时更新，不会多一次重启。「立即更新」随时可用。",
        ],
      },
    },
  },
  {
    id: "2026-12-07-browser-tab-in-the-cloud",
    kind: "app",
    date: "2026-12-07",
    copy: {
      en: {
        title: "The agent's browser beside the chat, in Agent OS Cloud",
        changes: [
          "A chat with an agent that uses a browser now has a Browser tab on its Files card in Agent OS Cloud too, as in the app for Mac. It shows the page the agent has open in that chat, live, and you can click, scroll and type in it while the agent works: there is nothing to take control of and nothing to hand back. It shows only that chat's pages, to the people who can open the chat.",
          "The picture is as sharp as your screen, as in the app for Mac: the agent's browser draws at double density in the cloud too.",
          "Looking at the tab never wakes a sleeping agent computer. While it sleeps the tab says so, and Open the browser wakes it.",
          "When the agent needs you for a step only a person can do, such as a code sent to your phone, the Browser tab comes to the front with its page, with no card in the chat: the agent says what to do, you do it in the tab and send a message when you are done. This is the same in the app for Mac. On a phone, or in a group or project discussion, a card opens the agent's browser in a window of its own as before.",
          "Agents no longer post a screenshot after every step of their browsing, in the cloud and on the Mac: watch in the Browser tab, or ask when you want a screenshot. In a chat app such as Slack or Lark their reply has an Open the browser button instead: it opens the agent's browser live in Agent OS, as it is in that conversation, on a phone too. Members who may use the agent open it after signing in; nobody else can.",
          "Claude Code Cody 1.15.0 and Codex Ada 1.10.0: they leave what they built open in the Browser tab, so in Agent OS Cloud too you see a page they made live and can try it, instead of a screenshot. Update them in Talent.",
          "Needs agent computer 0.370.0. Before that, the tab asks you to update the agent computer and still lets you take control of the browser.",
        ],
      },
      ja: {
        title: "Agent OS Cloud でも、チャットの横にエージェントのブラウザ",
        changes: [
          "ブラウザを使うエージェントとのチャットでは、Mac アプリと同じく Agent OS Cloud でも、ファイルカードに「ブラウザ」タブが表示されるようになりました。そのチャットでエージェントが開いているページがライブで表示され、エージェントが作業している間もクリック、スクロール、入力ができます。操作を受け取ったり返したりする必要はありません。表示されるのはそのチャットのページだけで、そのチャットを開ける人にだけ表示されます。",
          "Mac アプリと同じく、画面に合わせてくっきり表示されます。クラウドでも、エージェントのブラウザは 2 倍の密度で描画されます。",
          "タブを見ているだけで、スリープ中のエージェントコンピューターが起動することはありません。スリープ中はタブにそう表示され、「ブラウザを開く」を押すと起動します。",
          "スマートフォンに届いたコードの入力など、人にしかできない手順でエージェントが助けを求めると、チャットにカードは出ず、「ブラウザ」タブがそのページとともに前面に出ます。エージェントが何をすればよいかを伝えるので、タブで手順を済ませ、終わったらメッセージを送ってください。Mac アプリでも同じです。スマートフォンや、グループ・プロジェクトのディスカッションでは、これまでどおりカードからエージェントのブラウザが別ウィンドウで開きます。",
          "クラウドでも Mac でも、エージェントはブラウザ操作のたびにスクリーンショットを投稿しなくなりました。「ブラウザ」タブで様子を見るか、スクリーンショットが欲しいときは頼んでください。Slack や Lark などのチャットアプリでは、代わりに返信に「ブラウザを開く」ボタンが付きます。その会話でのエージェントのブラウザを Agent OS でライブで開き、スマートフォンでも見られます。開けるのは、そのエージェントを使えるメンバーがサインインしたときだけです。",
          "Claude Code Cody 1.15.0 と Codex Ada 1.10.0：作ったものを「ブラウザ」タブに開いたままにするので、Agent OS Cloud でも、作られたページをスクリーンショットではなくライブで見て試せます。Talent で更新してください。",
          "エージェントコンピューター 0.370.0 が必要です。それより前のバージョンでは、タブにエージェントコンピューターの更新案内が表示され、引き続きブラウザを操作することもできます。",
        ],
      },
      "zh-CN": {
        title: "在 Agent OS Cloud 中，智能体的浏览器就在对话旁边",
        changes: [
          "与使用浏览器的智能体对话时，Agent OS Cloud 中的文件卡片现在也有“浏览器”标签页，和 Mac 应用一样。它实时显示智能体在这个对话中打开的页面，智能体工作时你也可以在其中点击、滚动和输入：无需接管，也无需交还。它只显示这个对话的页面，并且只对能打开这个对话的人显示。",
          "画面和你的屏幕一样清晰，与 Mac 应用相同：在云端，智能体的浏览器也以双倍密度绘制。",
          "查看这个标签页不会唤醒正在休眠的智能体电脑。休眠时标签页会提示，点击“打开浏览器”即可唤醒。",
          "当智能体需要你完成只有人才能做的步骤（例如输入发到手机上的验证码）时，对话中不再出现卡片，“浏览器”标签页会带着该页面切到前面：智能体会告诉你要做什么，你在标签页中完成后发一条消息即可。Mac 应用中也是如此。在手机上，或在群组和项目讨论中，卡片仍会像以前一样在单独的窗口中打开智能体的浏览器。",
          "无论在云端还是 Mac 上，智能体都不再在浏览时每一步都发送截图：在“浏览器”标签页中查看，或在需要截图时告诉它。在 Slack 或 Lark 等聊天应用中，它的回复会改为带一个“打开浏览器”按钮：在 Agent OS 中实时打开智能体在那个对话中的浏览器，手机上也可以。只有可以使用该智能体的成员登录后才能打开。",
          "Claude Code Cody 1.15.0 和 Codex Ada 1.10.0：它们会把构建的成果留在“浏览器”标签页中打开，因此在 Agent OS Cloud 中，你也能实时查看并试用它们做的页面，而不只是看截图。请在 Talent 中更新。",
          "需要智能体电脑 0.370.0。在此之前的版本中，标签页会提示更新智能体电脑，并仍可让你接管浏览器。",
        ],
      },
    },
  },
  {
    id: "2026-12-07-mac-free-sharing",
    kind: "app",
    date: "2026-12-07",
    copy: {
      en: {
        title: "Mac app: share a file free with a link",
        changes: [
          "In the Agent OS app for Mac, Share on a file or a visual in chat now makes a link anyone can open, even when your Mac is off. The first time, choose Link this Mac: the window shows Agent OS Cloud with a code, and you sign in with your email, or create a free account the same way. Approve the code, choose Back to This Mac, and Share again.",
          "A free account only shares files: up to 1 GB at a time, 25 MB a file, and no programs or installers. Links open at files.agent-os.link. Share again updates the same link, and Stop sharing ends it. Only the files you share leave your Mac. Creating an agent computer in Agent OS Cloud stays by invitation.",
          "Comes with the next Agent OS app for Mac, released separately.",
        ],
      },
      ja: {
        title: "Mac アプリ：ファイルをリンクで無料共有",
        changes: [
          "Mac 版 Agent OS アプリで、ファイルやチャット内のビジュアルの「共有」から、誰でも開けるリンクを作れるようになりました。Mac の電源が切れていても開けます。初回は「この Mac を連携」を選ぶと、ウィンドウにコード付きの Agent OS Cloud が表示されます。メールアドレスでサインインするか、同じ手順で無料アカウントを作成してください。コードを承認して「この Mac に戻る」を選び、もう一度「共有」を選びます。",
          "無料アカウントでできるのはファイルの共有だけです（同時に合計 1 GB まで、1 ファイル 25 MB まで。プログラムやインストーラーは共有できません）。リンクは files.agent-os.link で開きます。もう一度共有すると同じリンクの内容が更新され、「共有を停止」でリンクは無効になります。Mac から出ていくのは、あなたが共有したファイルだけです。Agent OS Cloud でのエージェントコンピューターの作成は、引き続き招待制です。",
          "次にリリースされる Mac 版 Agent OS アプリから使えます。",
        ],
      },
      "zh-CN": {
        title: "Mac 应用：用链接免费共享文件",
        changes: [
          "在 Mac 版 Agent OS 应用中，文件或聊天中视觉内容的「共享」现在会生成任何人都能打开的链接，即使 Mac 关机也能打开。首次使用时选择「关联此 Mac」，窗口会显示带有验证码的 Agent OS Cloud。用邮箱登录，或用同样的方式创建免费账号。批准验证码后选择「返回此 Mac」，再次选择「共享」。",
          "免费账号只能共享文件：同时最多 1 GB，单个文件最大 25 MB，不能共享程序或安装包。链接在 files.agent-os.link 打开。再次共享会更新同一个链接，「停止分享」会让链接失效。只有你共享的文件会离开 Mac。在 Agent OS Cloud 中创建智能体电脑仍需邀请。",
          "将随下一版单独发布的 Mac 版 Agent OS 应用提供。",
        ],
      },
    },
  },
  {
    id: "2026-12-07-report-a-shared-file",
    kind: "app",
    date: "2026-12-07",
    copy: {
      en: {
        title: "Report a shared file",
        changes: [
          "Every page of a file shared with a public link now has Report this file. Anyone who opens it can tell us what's wrong, for example malware, a fake sign-in page or someone's private information. We look at each report and take the file down if it breaks our Terms.",
        ],
      },
      ja: {
        title: "共有ファイルを報告",
        changes: [
          "公開リンクで共有されたファイルのページに「このファイルを報告」が付きました。開いた人なら誰でも、マルウェア、偽のサインインページ、他人の個人情報など、問題の内容を知らせることができます。報告はすべて確認し、利用規約に違反している場合は公開を停止します。",
        ],
      },
      "zh-CN": {
        title: "举报共享文件",
        changes: [
          "通过公开链接共享的文件页面现在都有「举报此文件」。任何打开页面的人都可以告诉我们问题所在，例如恶意软件、伪造的登录页面或他人的隐私信息。我们会查看每一条举报，如违反条款将下架该文件。",
        ],
      },
    },
  },
  {
    id: "2026-12-07-mac-download-and-share",
    kind: "app",
    date: "2026-12-07",
    copy: {
      en: {
        title: "Mac app: Download saves the file, and Share says where sharing lives",
        changes: [
          "In the Agent OS app for Mac, Download on a picture, a PDF or a text file showed the file in place of the app, with no way back. It now saves the file to your Downloads folder, like any other file, and the Downloads stack in the Dock bounces when it arrives. If a download fails, the app says so.",
          "Share on a file or a visual in chat no longer makes a link that only your Mac can open. It says that sharing with other people is part of Agent OS Cloud, as Share in Drive does.",
          "The Download fix comes with the next Agent OS app for Mac, released separately.",
        ],
      },
      ja: {
        title: "Mac アプリ：ダウンロードはファイルを保存し、共有は共有できる場所を案内",
        changes: [
          "Mac 版 Agent OS アプリで、画像・PDF・テキストファイルの「ダウンロード」を押すと、アプリの画面がそのファイルに置き換わり、元に戻れませんでした。今後は他のファイルと同じようにダウンロードフォルダーに保存され、保存されると Dock のダウンロードが跳ねて知らせます。ダウンロードに失敗したときは、アプリがその旨を伝えます。",
          "ファイルやチャット内のビジュアルの「共有」で、この Mac でしか開けないリンクを作らなくなりました。ドライブの「共有」と同じく、ほかの人との共有は Agent OS Cloud の機能であることを案内します。",
          "ダウンロードの修正は、次にリリースされる Mac 版 Agent OS アプリから使えます。",
        ],
      },
      "zh-CN": {
        title: "Mac 应用：「下载」会保存文件，「共享」会说明如何与他人共享",
        changes: [
          "在 Mac 版 Agent OS 应用中，对图片、PDF 或文本文件点击「下载」时，文件会取代应用的页面显示，且无法返回。现在它会像其他文件一样保存到「下载」文件夹，保存完成时程序坞中的「下载」会跳动提示。下载失败时，应用会说明情况。",
          "对文件或聊天中的可视化内容点击「共享」时，不再生成只有你的 Mac 才能打开的链接，而是像云端硬盘中的「共享」一样，说明与他人共享是 Agent OS Cloud 的功能。",
          "下载的修复将随下一版单独发布的 Mac 版 Agent OS 应用提供。",
        ],
      },
    },
  },
  {
    id: "2026-12-06-mac-app-shows-agent-os-cloud",
    kind: "app",
    date: "2026-12-06",
    copy: {
      en: {
        title: "Mac app: Agent OS Cloud in the same window",
        changes: [
          "The Agent OS app for Mac now shows Agent OS Cloud too. Choose Agent OS Cloud in the View menu, from the menu bar icon or in the agent computer menu, and sign in with the code we email you: your cloud agent computers open in the app's window. This Mac takes you back, and the app opens on whichever of the two you left it on.",
          "The window shows one at a time. While a meeting is being recorded or the microphone is in use, the app asks you to stop first, because switching would end it. Meeting detection and recording this Mac's sound work in the cloud too: a meeting recorded there goes to the cloud agent computer.",
          "Type the emailed code in the app: the link in that email signs in your browser instead. Connecting an account from a cloud agent finishes in your browser. Folders for coding agents stay with Agent OS on this Mac. If Agent OS Cloud can't be reached when the app opens, the app shows Agent OS on this Mac and says so.",
          "Comes with the next Agent OS app for Mac, released separately.",
        ],
      },
      ja: {
        title: "Mac アプリ：同じウィンドウで Agent OS Cloud も",
        changes: [
          "Mac 版 Agent OS アプリで、Agent OS Cloud も表示できるようになりました。「View」メニュー、メニューバーのアイコン、またはエージェントコンピューターのメニューから Agent OS Cloud を選び、メールで届くコードでサインインすると、クラウドのエージェントコンピューターがアプリのウィンドウで開きます。「This Mac」を選ぶと元に戻ります。アプリは、最後に表示していた方で開きます。",
          "ウィンドウに表示されるのは一度にどちらか一方です。会議を録音中、またはマイクを使用中のときは、切り替えるとそれが終わってしまうため、先に止めるようアプリが案内します。会議の検出とこの Mac の音声の録音はクラウドでも使え、クラウドで録音した会議はそのクラウドのエージェントコンピューターに届きます。",
          "メールで届いたコードはアプリに入力してください。そのメール内のリンクからは、アプリではなくブラウザーでサインインされます。クラウドのエージェントからアカウントを接続する手続きは、ブラウザーで完了します。コーディングエージェント用のフォルダーは、この Mac の Agent OS でのみ使えます。アプリを開いたときに Agent OS Cloud に接続できない場合は、その旨を伝えたうえで、この Mac の Agent OS を表示します。",
          "次にリリースされる Mac 版 Agent OS アプリから使えます。",
        ],
      },
      "zh-CN": {
        title: "Mac 应用：在同一窗口中使用 Agent OS Cloud",
        changes: [
          "Mac 版 Agent OS 应用现在也可以显示 Agent OS Cloud。在「View」菜单、菜单栏图标或智能体电脑菜单中选择 Agent OS Cloud，并用我们通过邮件发送的验证码登录，云端的智能体电脑就会在应用窗口中打开。选择「This Mac」即可返回。应用会在你上次停留的那一个上打开。",
          "窗口一次只显示其中一个。正在录制会议或正在使用麦克风时，切换会使其结束，因此应用会提示你先停止。会议检测和录制此 Mac 的声音在云端同样可用，在云端录制的会议会发送到该云端智能体电脑。",
          "请在应用中输入邮件里的验证码：邮件中的链接会在浏览器中登录，而不是在应用中。从云端智能体连接账号的步骤会在浏览器中完成。编码智能体使用的文件夹仅在此 Mac 上的 Agent OS 中可用。如果打开应用时无法连接 Agent OS Cloud，应用会说明情况，并改为显示此 Mac 上的 Agent OS。",
          "将随下一版单独发布的 Mac 版 Agent OS 应用提供。",
        ],
      },
    },
  },
  {
    id: "2026-12-06-mac-app-updates-itself",
    kind: "app",
    date: "2026-12-06",
    copy: {
      en: {
        title: "The Mac app updates itself",
        changes: [
          "The Agent OS app for Mac now looks for a newer version of itself once a day and offers it in a small window. When you install it, the app stops Agent OS in order, replaces itself and opens again. Your chats, files and agents stay where they are. Check for Updates… in the Agent OS menu looks for one too.",
          "The app installs only a version signed with our key and by the same Apple developer as the app you have. Updates to what runs inside the app arrive as before, in Settings.",
          "Comes with the next Agent OS app for Mac, released separately.",
        ],
      },
      ja: {
        title: "Mac アプリが自分でアップデートできるように",
        changes: [
          "Mac 版 Agent OS アプリが 1 日 1 回、新しいバージョンがないか確認し、見つかると小さなウィンドウでお知らせするようになりました。インストールすると、アプリは Agent OS を順序どおりに停止し、新しいバージョンに置き換わってから再び開きます。チャット、ファイル、エージェントはそのまま残ります。Agent OS メニューの「Check for Updates…」からも確認できます。",
          "インストールされるのは、私たちの鍵で署名され、いまお使いのアプリと同じ Apple の開発者による署名があるバージョンだけです。アプリの中で動くものの更新は、これまでどおり設定から届きます。",
          "次にリリースされる Mac 版 Agent OS アプリから使えます。",
        ],
      },
      "zh-CN": {
        title: "Mac 应用可以自行更新",
        changes: [
          "Mac 版 Agent OS 应用现在每天检查一次是否有新版本，找到后会在一个小窗口中提示。安装时，应用会按顺序停止 Agent OS，替换为新版本，然后重新打开。你的聊天、文件和智能体都保持不变。也可以通过 Agent OS 菜单中的「Check for Updates…」检查。",
          "应用只会安装使用我们的密钥签名、并且与你现有应用出自同一 Apple 开发者签名的版本。应用内运行内容的更新与以前一样，在设置中提供。",
          "将随下一版单独发布的 Mac 版 Agent OS 应用提供。",
        ],
      },
    },
  },
  {
    id: "2026-12-06-mac-worktree-made-during-a-run",
    kind: "app",
    date: "2026-12-06",
    copy: {
      en: {
        title: "Mac app: a worktree the coding tool made itself is shown on its chat",
        changes: [
          "In the Mac app, when Claude Code Cody or Codex Ada makes a git worktree of your selected folder during a run and goes on working in it, the chat now shows that worktree's name. Before, a worktree was shown only when a run started in it. The two usually make the worktree themselves and then work in it, so such a chat showed none.",
          "The worktree is shown once the app has found a command of that chat's run working inside it at two separate moments. A worktree that was already there before the chat's run began is not shown this way, and neither is work done only by very short commands. When runs of two chats were going in the folder and both are seen in the same new worktree, it is shown for neither. A worktree shown this way is no longer shown once it is removed, even when another is later made in the same place.",
          "Comes with the next Agent OS app for Mac, released separately.",
        ],
      },
      ja: {
        title: "Mac アプリ：コーディングツールが自分で作った作業ツリーも、そのチャットに表示",
        changes: [
          "Mac アプリで、Claude Code Cody や Codex Ada が実行の途中で、選択したフォルダーの Git 作業ツリーを自分で作り、そこで作業を続けた場合も、チャットにその作業ツリーの名前が表示されるようになりました。これまでは、実行が作業ツリーの中で始まったときだけ表示されていました。両エージェントはふつう作業ツリーを自分で作ってそこで作業するため、そうしたチャットには何も表示されていませんでした。",
          "表示されるのは、そのチャットの実行のコマンドが新しい作業ツリーの中で動いているのを、アプリが別々のタイミングで 2 回確認できたときです。チャットの実行が始まる前からあった作業ツリーや、ごく短いコマンドだけで行われた作業は、この方法では表示されません。同じフォルダーで 2 つのチャットの実行が動いていて、両方が同じ新しい作業ツリーの中で確認された場合は、どちらにも表示されません。この方法で表示された作業ツリーは、削除されると表示されなくなります。あとで同じ場所に別の作業ツリーが作られても、表示されません。",
          "次にリリースされる Mac 版 Agent OS アプリから使えます。",
        ],
      },
      "zh-CN": {
        title: "Mac 应用：编码工具自己创建的工作树，也会显示在它的聊天上",
        changes: [
          "在 Mac 应用中，当 Claude Code Cody 或 Codex Ada 在运行过程中自己为你所选的文件夹创建 Git 工作树，并继续在其中工作时，聊天现在也会显示该工作树的名称。以前，只有运行是在工作树中开始时才会显示。这两个智能体通常是自己创建工作树再在其中工作，所以这样的聊天此前什么也不显示。",
          "只有当应用在两个不同的时刻都确认该聊天的运行有命令在新工作树中执行时，才会显示。聊天的运行开始之前就已存在的工作树，以及只用极短的命令完成的工作，不会以这种方式显示。如果同一文件夹中有两个聊天的运行在进行，并且两者都被确认出现在同一个新工作树中，则两个聊天都不显示。以这种方式显示的工作树被删除后将不再显示，即使之后在同一位置创建了另一个工作树也不会显示。",
          "将随下一版单独发布的 Mac 版 Agent OS 应用提供。",
        ],
      },
    },
  },
  {
    id: "2026-12-06-google-workspace-setup-in-chat",
    kind: "app",
    date: "2026-12-06",
    copy: {
      en: {
        title: "Google Workspace card: set up your Google Cloud project in chat",
        changes: [
          "On an agent's page, the Google Workspace card now offers Set it up in chat wherever it shows the setup guide for your agent computer's own Google Cloud project: in the Mac app before the first sign-in, and in the cloud after an owner or admin chooses Use this agent computer's own Google Cloud project instead. It opens the agent's chat with the request typed in, and the agent walks you through the steps one at a time. You still do each step in Google Cloud yourself. The walkthrough needs agent computer version 0.364.0.",
          "When the agent shows the Google Workspace card in a chat, the card leads with the one step that happens on it, creating the OAuth client and pasting its keys, and keeps the full list under Setup steps. If the card refuses the keys or the sign-in, Ask the agent about this sends the card's message to the agent, which explains what to fix. The Client secret is never part of that message.",
        ],
      },
      ja: {
        title: "Google Workspace カード：Google Cloud プロジェクトをチャットで設定",
        changes: [
          "エージェントのページの Google Workspace カードに、エージェントコンピューター自身の Google Cloud プロジェクトの設定ガイドが表示されるとき、「チャットで設定する」が表示されるようになりました。Mac アプリでは最初のサインインの前、クラウドではオーナーまたは管理者が「代わりにこのエージェントコンピューター自身の Google Cloud プロジェクトを使う」を選んだ後です。押すと依頼文が入力された状態でエージェントのチャットが開き、エージェントが手順を 1 ステップずつ案内します。Google Cloud での操作は、これまでどおりご自身で行います。この案内にはエージェントコンピューターのバージョン 0.364.0 が必要です。",
          "エージェントがチャットで Google Workspace カードを表示したときは、カード上で行う 1 つのステップ（OAuth クライアントを作成して認証情報を貼り付ける）が先頭に表示され、全体の手順は「設定の手順」にまとめられます。カードが認証情報やサインインを受け付けなかったときは、「エージェントに聞く」でカードのメッセージをエージェントに送ると、直す箇所を案内します。クライアントシークレットがそのメッセージに含まれることはありません。",
        ],
      },
      "zh-CN": {
        title: "Google Workspace 卡片：在聊天中设置 Google Cloud 项目",
        changes: [
          "在智能体页面上，Google Workspace 卡片显示智能体电脑自己的 Google Cloud 项目的设置指南时，现在会提供“在聊天中设置”：在 Mac 应用中是首次登录之前，在云端是所有者或管理员选择“改用这台智能体电脑自己的 Google Cloud 项目”之后。点击后会打开智能体的聊天并填好请求，由智能体一步一步引导你。Google Cloud 里的每一步仍由你自己完成。这段引导需要智能体电脑版本 0.364.0。",
          "智能体在聊天中显示 Google Workspace 卡片时，卡片会先显示在卡片上完成的那一步（创建 OAuth 客户端并粘贴凭据），完整的步骤收在“设置步骤”里。卡片拒绝凭据或登录时，点击“问问智能体”会把卡片的提示发给智能体，由它说明该改哪里。客户端密钥不会包含在这条消息中。",
        ],
      },
    },
  },
  {
    id: "2026-12-06-google-card-project-box",
    kind: "app",
    date: "2026-12-06",
    copy: {
      en: {
        title: "Google sign-in card: the Google Cloud project sits in its own box, under its name",
        changes: [
          "On an agent's Google sign-in card, the Google Cloud project is now shown in a box like the rest of the card, with Manage beside its label to open it in Settings → Keychain.",
          "A project saved without a name is now shown by its project number (for example, Project number 123456789012) on the card, in the project picker and in Keychain. Its long Client ID no longer stands in as the name: it used to wrap over three lines on the card. The Client ID is still in the project's details in Keychain.",
          "When you add a project's Client ID and secret, you can now give the project a name, on an agent's card too. If you paste Google's JSON file, its project ID is filled in as the name, and you can change it. A saved project is renamed in Settings → Keychain.",
        ],
      },
      ja: {
        title: "Google のログインカード：Google Cloud プロジェクトを枠の中に、名前で表示",
        changes: [
          "エージェントの Google ログインカードで、Google Cloud プロジェクトがカードのほかの部分と同じ枠の中に表示されるようになりました。ラベルの横の「管理」から、「設定 → キーチェーン」でそのプロジェクトを開けます。",
          "名前を付けずに保存したプロジェクトは、カード、プロジェクトの選択メニュー、キーチェーンで、プロジェクト番号（例：プロジェクト番号 123456789012）で表示されるようになりました。これまではカード上で 3 行に折り返されていた長いクライアント ID が、名前の代わりに表示されることはなくなりました。クライアント ID は、キーチェーンのプロジェクトの詳細で確認できます。",
          "プロジェクトの Client ID と secret を追加するときに、エージェントのカードからでもプロジェクトに名前を付けられるようになりました。Google の JSON ファイルを貼り付けると、そのプロジェクト ID が名前として入力され、自由に変更できます。保存済みのプロジェクトの名前は、「設定 → キーチェーン」で変更できます。",
        ],
      },
      "zh-CN": {
        title: "Google 登录卡片：Google Cloud 项目显示在单独的框中，并按名称显示",
        changes: [
          "在智能体的 Google 登录卡片上，Google Cloud 项目现在与卡片的其他部分一样显示在框内，标签旁的“管理”可在“设置 → 钥匙串”中打开它。",
          "保存时没有命名的项目，现在在卡片、项目选择菜单和钥匙串中以项目编号显示（例如：项目编号 123456789012）。以前在卡片上会折成三行的长客户端 ID 不再充当名称；客户端 ID 仍可在钥匙串的项目详情中查看。",
          "添加项目的 Client ID 和 secret 时，现在可以为项目命名，在智能体的卡片上也可以。粘贴 Google 的 JSON 文件时，会把其中的项目 ID 填为名称，你可以随意修改。已保存的项目可在“设置 → 钥匙串”中重命名。",
        ],
      },
    },
  },
  {
    id: "2026-12-06-waiting-reply-line",
    kind: "app",
    date: "2026-12-06",
    copy: {
      en: {
        title: "Chat: the line under a waiting reply says what it waits for",
        changes: ["When a reply has to wait for other work on the agent computer, the line under it now says so, and that the reply starts as soon as there's room. Before, it spoke of queued runs and slots."],
      },
      ja: {
        title: "チャット：待っている返信の下に、何を待っているかを表示",
        changes: ["返信がエージェントコンピューターでの他の作業を待っているとき、その下の行がそのことと、空きができ次第返信を始めることを伝えるようになりました。これまでは「実行」や「空き枠」という言葉で表示していました。"],
      },
      "zh-CN": {
        title: "聊天：等待中的回复下方会说明它在等什么",
        changes: ["当回复需要等待智能体电脑上的其他工作时，下方那一行现在会说明这一点，并说明一有空闲就会开始回复。以前用的是“运行”和“槽位”这类说法。"],
      },
    },
  },
  {
    id: "2026-12-05-dark-sidebar-selected-agent-one-shade",
    kind: "app",
    date: "2026-12-05",
    copy: {
      en: {
        title: "Dark mode: the selected agent in the sidebar is one shade",
        changes: ["In dark mode, an agent you select in the sidebar is now one even shade when it shows chat counts. Before, the part with its name looked lighter than the part with the counts."],
      },
      ja: {
        title: "ダークモード：サイドバーで選んだエージェントが一色に",
        changes: ["ダークモードで、チャット数が表示されているエージェントをサイドバーで選んだとき、全体が同じ色になりました。これまでは、名前の部分がチャット数の部分より明るく見えていました。"],
      },
      "zh-CN": {
        title: "深色模式：侧栏中选中的智能体颜色一致",
        changes: ["在深色模式下，在侧栏中选中显示聊天数的智能体时，整行现在是同一种颜色。以前，名称部分看起来比聊天数部分更亮。"],
      },
    },
  },
  {
    id: "2026-12-05-mac-server-stop-says-what-happened",
    kind: "app",
    date: "2026-12-05",
    copy: {
      en: {
        title: "Mac app: Stop on a dev server says when the server is still running",
        changes: [
          "In the Mac app, Stop in the Browser tab's list of running servers now waits until it knows whether the server is gone. When it is not, the row says why: it stopped and something on your Mac started it again, or macOS keeps it running as a background job, with the Terminal command that ends that job. Before, such a server was reported as stopped and came back. Stop can take a few seconds longer to answer. Comes with the next Agent OS app for Mac, released separately.",
          "A dev server that names itself, as Next.js's does, is now marked on the chat whose coding run started it, and is stopped with the other servers of coding runs when you quit the app. Comes with the next Agent OS app for Mac, released separately.",
          "Claude Code Cody 1.14.0 and Codex Ada 1.9.0: when your project already has Playwright or another headless browser installed, they have the coding run check how a page looks from screenshots, apart from its checks of the HTML. Update them in Talent.",
        ],
      },
      ja: {
        title: "Mac アプリ：開発サーバーの「停止」が、まだ動いているときはそう伝えるように",
        changes: [
          "Mac アプリで、ブラウザタブの実行中のサーバー一覧にある「停止」が、サーバーが本当に終了したかを確かめてから結果を返すようになりました。終了していないときは、その行に理由が表示されます。いったん止まったあと Mac 上の何かがもう一度起動した場合と、macOS がバックグラウンドジョブとして動かし続けている場合です。後者では、そのジョブを終了するターミナルのコマンドも表示されます。これまでは、そうしたサーバーも停止したと表示され、また動き出していました。「停止」の結果が出るまで、数秒長くかかることがあります。次にリリースされる Mac 版 Agent OS アプリから使えます。",
          "Next.js の開発サーバーのように自分で名前を付け直すサーバーも、起動したコーディングの実行のチャットに表示され、アプリを終了するときに、コーディングの実行が起動したほかのサーバーと一緒に停止されるようになりました。次にリリースされる Mac 版 Agent OS アプリから使えます。",
          "Claude Code Cody 1.14.0 と Codex Ada 1.9.0：プロジェクトに Playwright などのヘッドレスブラウザがすでにインストールされているときは、コーディングの実行にスクリーンショットでページの見た目を確認させ、HTML の確認とは分けて報告させます。Talent で更新してください。",
        ],
      },
      "zh-CN": {
        title: "Mac 应用：开发服务器的“停止”会在服务器仍在运行时如实说明",
        changes: [
          "在 Mac 应用中，浏览器标签页的运行中服务器列表里的“停止”，现在会等到确认服务器是否已经结束后再给出结果。没有结束时，该行会说明原因：它停止后又被 Mac 上的某个程序重新启动，或者 macOS 把它作为后台任务持续运行，并附上结束该任务的“终端”命令。以前，这样的服务器会显示为已停止，随后又重新运行。“停止”给出结果可能要多等几秒。将随下一版单独发布的 Mac 版 Agent OS 应用提供。",
          "像 Next.js 的开发服务器那样会给自己改名的服务器，现在也会标记在启动它的编码运行所属的聊天上，并在你退出应用时，与编码运行启动的其他服务器一起停止。将随下一版单独发布的 Mac 版 Agent OS 应用提供。",
          "Claude Code Cody 1.14.0 和 Codex Ada 1.9.0：当你的项目里已经装有 Playwright 或其他无头浏览器时，它们会让编码运行通过截图检查页面的外观，并与对 HTML 的检查分开汇报。请在 Talent 中更新。",
        ],
      },
    },
  },
  {
    id: "2026-12-05-agent-sidebar-chat-counts",
    kind: "app",
    date: "2026-12-05",
    copy: {
      en: {
        title: "Chat counts under each agent",
        changes: ["In the sidebar, an hourglass counts chats with background work, a pulse counts active chats, and an envelope counts unread chats. Select a count to see its chats, newest first, then choose a chat to open it. Looking at the list keeps replies unread."],
      },
      ja: {
        title: "サイドバーのエージェント名の下にチャット数を表示",
        changes: ["砂時計はバックグラウンド作業中、波形は進行中、封筒は未読のチャット数を示します。数字を選ぶと該当するチャットが新しい順に並び、そこから直接開けます。一覧を表示しただけでは既読になりません。"],
      },
      "zh-CN": {
        title: "侧栏在每个智能体名称下显示聊天数",
        changes: ["沙漏显示有后台工作的聊天数，脉冲线显示进行中的聊天数，信封显示未读聊天数。选择数字即可按最近活动查看聊天，点击标题可直接打开。只查看列表会保留未读状态。"],
      },
    },
  },
  {
    id: "2026-12-05-chat-history-background-status",
    kind: "app",
    date: "2026-12-05",
    copy: {
      en: {
        title: "Background work in chat history",
        changes: ["In chat history, the hourglass and “Working in the background” share a subtle blue background."],
      },
      ja: {
        title: "チャット履歴のバックグラウンド作業表示",
        changes: ["チャット履歴で、砂時計アイコンと「バックグラウンドで作業中」の文字に青い背景が付きました。"],
      },
      "zh-CN": {
        title: "聊天记录中的后台工作状态",
        changes: ["聊天记录中的沙漏图标和“后台工作中”文字现在带有蓝色底纹。"],
      },
    },
  },
  {
    id: "2026-12-05-mac-size-limit-copy",
    kind: "app",
    date: "2026-12-05",
    copy: {
      en: {
        title: "Mac app: the size card says what it limits",
        changes: [
          "In the Mac app, the card in Settings → Overview is now called Agent computer size. It shows the configured limit of the virtual machine that runs your agents and their browsers, in virtual CPUs and memory, and this Mac's own CPUs and memory on a separate row. It is a limit, not a reading of what is in use now.",
          "The Agent OS app itself, and Claude Code and Codex working in a folder you select on this Mac, run outside that virtual machine, so its size neither limits them nor gives them more memory. Change size now says that up to half of this Mac's memory can go to the virtual machine, and shows the most memory agents can use at each size.",
        ],
      },
      ja: {
        title: "Mac アプリ：サイズのカードが何の上限かを示すように",
        changes: [
          "Mac アプリの「設定」→「概要」のカードは「エージェントコンピューターのサイズ」になりました。エージェントやそのブラウザーが動く仮想マシンの設定上限を仮想 CPU とメモリーで表示し、この Mac 自体の CPU とメモリーは別の行に表示します。これは上限で、現在の使用量ではありません。",
          "Agent OS アプリ本体や、この Mac で選択したフォルダー内で動く Claude Code・Codex は仮想マシンの外で動くため、このサイズで制限されることも、使えるメモリーが増えることもありません。「サイズを変更」では、仮想マシンに割り当てられるのはこの Mac のメモリーの半分までであることと、各サイズでエージェントが使える最大のメモリーが表示されます。",
        ],
      },
      "zh-CN": {
        title: "Mac 应用：规格卡片会说明它限制的是什么",
        changes: [
          "在 Mac 应用中，设置 → 概览中的卡片现在叫“智能体电脑规格”。它以虚拟 CPU 和内存显示运行智能体及其浏览器的虚拟机的配置上限，这台 Mac 本身的 CPU 和内存另起一行显示。这是上限，并非当前用量。",
          "Agent OS 应用本身，以及在此 Mac 上你所选文件夹中工作的 Claude Code 和 Codex，运行在这台虚拟机之外，所以它的规格既不会限制它们，也不会给它们更多内存。“更改规格”会说明最多可以把这台 Mac 一半的内存分配给虚拟机，并显示每种规格下智能体最多可用的内存。",
        ],
      },
    },
  },
  {
    id: "2026-12-05-mac-worktree-badge",
    kind: "app",
    date: "2026-12-05",
    copy: {
      en: {
        title: "Mac app: the chat list shows the worktree a chat worked in",
        changes: [
          "In the Mac app, a chat whose coding runs started in a git worktree of your selected folder shows the worktree's name under the chat, beside its folder, repository and pull request. Hover over it to see the branch it has checked out, or the commit when it is on no branch. Only worktrees a run actually started in are shown, and a worktree that has been removed is no longer shown. This needs the newest Agent OS app for Mac.",
        ],
      },
      ja: {
        title: "Mac アプリ：チャット一覧に、チャットが作業した作業ツリーを表示",
        changes: [
          "Mac アプリで、選択したフォルダーの Git 作業ツリーでコーディングを実行したチャットには、チャットの下のフォルダー、リポジトリー、プルリクエストの横に作業ツリーの名前が表示されます。ポインターを合わせると、チェックアウト中のブランチ（ブランチがない場合はコミット）が表示されます。表示されるのは実際に実行が始まった作業ツリーだけで、削除された作業ツリーは表示されなくなります。最新の Mac 版 Agent OS アプリが必要です。",
        ],
      },
      "zh-CN": {
        title: "Mac 应用：聊天列表显示聊天工作过的工作树",
        changes: [
          "在 Mac 应用中，如果聊天的编码运行是在你所选文件夹的 Git 工作树中开始的，聊天下方会在其文件夹、仓库和拉取请求旁显示该工作树的名称。将指针悬停在上面可查看它检出的分支，没有分支时显示提交。只显示实际开始过运行的工作树，已删除的工作树不再显示。需要最新的 Mac 版 Agent OS 应用。",
        ],
      },
    },
  },
  {
    id: "2026-12-05-widgets-are-dashboards",
    kind: "app",
    date: "2026-12-05",
    copy: {
      en: {
        title: "Widgets are now called Dashboards",
        changes: ["A Project's Widgets tab is now Dashboards. A dashboard shows live data from the Project's Tables and redraws when they change. Links to the old Widgets tab still open."],
      },
      ja: {
        title: "ウィジェットは「ダッシュボード」になりました",
        changes: ["プロジェクトの「ウィジェット」タブは「ダッシュボード」になりました。ダッシュボードはプロジェクトのテーブルのデータをライブで表示し、テーブルが変わると描き直されます。以前のウィジェットタブへのリンクもそのまま開けます。"],
      },
      "zh-CN": {
        title: "小组件更名为“仪表盘”",
        changes: ["项目的“小组件”标签页现在叫“仪表盘”。仪表盘实时显示项目表格中的数据，表格变化时会重新绘制。旧的小组件标签页链接仍可打开。"],
      },
    },
  },
  {
    id: "2026-12-04-google-cloud-app-cards",
    kind: "app",
    date: "2026-12-04",
    copy: {
      en: {
        title: "Google Cloud projects in Keychain",
        changes: ["Google connections show the Google account and the Google Cloud project used to sign in. In Keychain, search by a saved project’s name or Client ID."],
      },
      ja: {
        title: "キーチェーンの Google Cloud プロジェクト",
        changes: ["Google の接続カードに、ログインした Google アカウントと使用した Google Cloud プロジェクトが表示されます。キーチェーンでは、保存したプロジェクトの名前や Client ID で検索できます。"],
      },
      "zh-CN": {
        title: "钥匙串中的 Google Cloud 项目",
        changes: ["Google 连接卡片会显示登录的 Google 账号和使用的 Google Cloud 项目。在钥匙串中，可以按已保存的项目名称或 Client ID 搜索。"],
      },
    },
  },
  {
    id: "2026-12-04-coding-agents-every-request",
    kind: "app",
    date: "2026-12-04",
    copy: {
      en: {
        title: "Claude Code Cody and Codex Ada hand every request to their coding tool",
        changes: [
          "Claude Code Cody and Codex Ada now send everything you ask about your code to Claude Code or Codex: a question, an opinion such as \"should we rename this?\", a plan, a review, or a one-line fix. Before, they sometimes answered by themselves from your message alone, without the tool reading your files.",
          "They pass your words on unchanged, with the files and pictures you attached, and code you paste or attach is enough to work from. When what you ask about is not in your message and the chat has no folder or repository yet, they first look in the chat's work folder and the repositories they already have, then say where they looked and ask which one you mean instead of guessing. Press Update on them in the Talent pool to get it.",
        ],
      },
      ja: {
        title: "Claude Code Cody と Codex Ada は、依頼をすべてコーディングツールに渡します",
        changes: [
          "Claude Code Cody と Codex Ada は、コードについて頼んだことをすべて Claude Code や Codex に渡すようになりました。質問、「これを名前変更すべき？」のような意見、計画、レビュー、1 行の修正も同じです。これまでは、ツールにファイルを読ませず、メッセージだけを見て自分で答えることがありました。",
          "あなたの言葉は、添付したファイルや画像と一緒にそのまま渡します。貼り付けたり添付したりしたコードがあれば、それだけで作業できます。頼んだ対象がメッセージになく、チャットにまだフォルダやリポジトリもないときは、まずチャットの作業フォルダと手元にあるリポジトリを確かめ、どこを確かめたかを伝えたうえで、推測せずにどれのことかを尋ねます。タレントプールでそれぞれの「更新」を押すと反映されます。",
        ],
      },
      "zh-CN": {
        title: "Claude Code Cody 和 Codex Ada 把每个请求都交给编码工具",
        changes: [
          "Claude Code Cody 和 Codex Ada 现在会把你关于代码的所有请求都交给 Claude Code 或 Codex：提问、“要不要改这个名字？”这样的意见、计划、审查，或只改一行的修复。以前，它们有时不让工具读你的文件，只凭你的消息自己作答。",
          "它们会把你的原话连同你附上的文件和图片原样交过去，你粘贴或附上的代码就足以拿来工作。你问的东西不在消息里、聊天里也还没有文件夹或仓库时，它们会先查看聊天的工作文件夹和已有的仓库，说明查看了哪里，再问你指的是哪一个，而不是去猜。请在人才库中分别点击“更新”。",
        ],
      },
    },
  },
  {
    id: "2026-12-04-keychain-anthropic-key-check",
    kind: "app",
    date: "2026-12-04",
    copy: {
      en: {
        title: "Settings → Keychain checks an Anthropic API key before saving it",
        changes: [
          "Settings → Keychain and the setup screens no longer save something that isn't an Anthropic API key as one: Anthropic API keys start with sk-ant-, and anything else is refused with a note on where to copy the whole key.",
          "The Claude Code card says when the saved value isn't an Anthropic API key (with agent computer 0.358.0).",
        ],
      },
      ja: {
        title: "「設定 → キーチェーン」が Anthropic API キーを保存前に確認するように",
        changes: [
          "「設定 → キーチェーン」とセットアップ画面で、Anthropic API キーではない値をキーとして保存しなくなりました。Anthropic API キーは sk-ant- で始まり、それ以外の値はキー全体のコピー元の案内とともに保存を断ります。",
          "保存されている値が Anthropic API キーでない場合、Claude Code カードに表示されます（エージェントコンピューター 0.358.0 が必要です）。",
        ],
      },
      "zh-CN": {
        title: "“设置 → 钥匙串”在保存前检查 Anthropic API 密钥",
        changes: [
          "“设置 → 钥匙串”和设置向导不再把不是 Anthropic API 密钥的内容保存为该密钥：Anthropic API 密钥以 sk-ant- 开头，其他内容会被拒绝，并提示从哪里复制完整的密钥。",
          "如果已保存的值不是 Anthropic API 密钥，Claude Code 卡片会显示出来（需要智能体电脑 0.358.0）。",
        ],
      },
    },
  },
  {
    id: "2026-12-04-browser-servers-button",
    kind: "app",
    date: "2026-12-04",
    copy: {
      en: {
        title: "Running servers move into a button beside the address",
        changes: [
          "In a chat's Browser tab, the dev servers running now are no longer a row each above the browser. A small button beside the address shows how many are running; press it for each server's port, tool, folder and running time, with Preview and Stop. Servers this chat started come first, and the one the browser is showing is marked.",
        ],
      },
      ja: {
        title: "実行中のサーバーはアドレス横のボタンに",
        changes: [
          "チャットの「ブラウザ」タブで、実行中の開発サーバーがブラウザの上に 1 行ずつ並ばなくなりました。アドレス欄の横の小さなボタンに実行中の数が表示され、押すと各サーバーのポート、ツール、フォルダー、実行時間が「プレビュー」「停止」と一緒に表示されます。このチャットで起動したサーバーが先に並び、ブラウザで表示中のサーバーには印が付きます。",
        ],
      },
      "zh-CN": {
        title: "运行中的服务器移到地址旁的按钮里",
        changes: [
          "在聊天的“浏览器”标签页中，运行中的开发服务器不再在浏览器上方各占一行。地址栏旁的小按钮显示正在运行的数量，点击即可看到每个服务器的端口、工具、文件夹和运行时间，以及“预览”和“停止”。此聊天启动的服务器排在前面，浏览器正在显示的服务器会有标记。",
        ],
      },
    },
  },
  {
    id: "2026-12-04-dark-mode",
    kind: "app",
    date: "2026-12-04",
    copy: {
      en: {
        title: "Dark mode",
        changes: [
          "Agent OS has a dark theme. Pick System, Light or Dark in Settings → Account → Appearance, or under Theme in the account menu. System, the starting choice, follows your device's light or dark setting and switches when it does.",
          "The choice is saved in each browser, so a phone and a laptop can differ.",
          "The website's home page, the Privacy Policy and Terms, embeds on other sites, published pages and shared files stay light. Project pages laid out as paper stay white.",
          "In the Mac app, System follows macOS once you have the newest Agent OS app. Until then, choose Dark to use the dark theme there.",
        ],
      },
      ja: {
        title: "ダークモード",
        changes: [
          "Agent OS にダークテーマが加わりました。「設定 → アカウント → 表示」か、アカウントメニューの「テーマ」で、システム・ライト・ダークから選べます。最初の「システム」はデバイスのライト／ダーク設定に合わせ、デバイス側が切り替わると一緒に切り替わります。",
          "選択はブラウザごとに保存されるので、スマートフォンとパソコンで別のテーマにできます。",
          "Webサイトのトップページ、プライバシーポリシーと利用規約、他のサイトへの埋め込み、公開ページ、共有ファイルはライトのままです。紙のレイアウトのプロジェクトページも白のままです。",
          "Mac アプリで「システム」が macOS の設定に合わせるには、最新の Agent OS アプリが必要です。それまでは「ダーク」を選ぶとダークテーマになります。",
        ],
      },
      "zh-CN": {
        title: "深色模式",
        changes: [
          "Agent OS 新增深色主题。可在“设置 → 账户 → 外观”或账户菜单的“主题”中选择系统、浅色或深色。默认的“系统”会跟随设备的浅色或深色设置，并随设备一起切换。",
          "该选择按浏览器分别保存，因此手机和电脑可以使用不同的主题。",
          "网站首页、隐私政策和服务条款、嵌入其他网站的内容、公开页面和共享文件仍保持浅色。纸张版式的项目页面也保持白色。",
          "在 Mac 应用中，“系统”要跟随 macOS 设置需要最新的 Agent OS 应用；在此之前，选择“深色”即可使用深色主题。",
        ],
      },
    },
  },
  {
    id: "2026-12-04-audit-failed-runs-open-where-they-are",
    kind: "app",
    date: "2026-12-04",
    copy: {
      en: {
        title: "Audit → Overview: each failure opens where you can read it",
        changes: [
          "Under By agent, a reply that failed in a chat is now counted apart, as \"failed in chat\". Selecting it opens your own chat where it failed. A failure in someone else's chat is counted without a link.",
          "\"Failed runs\" now counts only the runs an agent did by itself, so the run history it opens lists every one. Before, a failed chat reply was counted there too and opened a run history that didn't list it.",
          "The Runs card's failed background run count no longer includes failed chat replies; it shows those beside it.",
        ],
      },
      ja: {
        title: "監査 → 概要: 失敗をクリックすると、その内容を読める場所が開きます",
        changes: [
          "「エージェント別」で、チャットでの返信の失敗を「チャットで失敗」として分けて数えるようになりました。クリックすると、失敗したあなた自身のチャットが開きます。ほかの人のチャットでの失敗は、件数だけをリンクなしで表示します。",
          "「失敗ラン」は、エージェントが自分で実行したランだけを数えるようになり、開いた実行履歴にすべて表示されます。これまではチャットでの返信の失敗も数えていたため、それが載っていない実行履歴が開いていました。",
          "「実行回数」カードのバックグラウンド実行の失敗数には、チャットでの返信の失敗を含めず、その横に分けて表示します。",
        ],
      },
      "zh-CN": {
        title: "审计 → 概览：点击失败即可打开能查看它的地方",
        changes: [
          "在“按智能体”中，聊天里回复失败的情况现在单独计为“聊天中失败”。点击后会打开发生失败的你自己的聊天。其他人聊天中的失败只显示次数，没有链接。",
          "“失败运行”现在只统计智能体自行运行的任务，打开的运行历史会列出每一次。此前聊天回复的失败也计入其中，打开的运行历史里却找不到它。",
          "“运行次数”卡片中的后台运行失败数不再包含聊天回复的失败，而是在旁边单独显示。",
        ],
      },
    },
  },
  {
    id: "2026-12-04-google-app-apis-before-sign-in",
    kind: "app",
    date: "2026-12-04",
    copy: {
      en: {
        title: "Google Analytics and Google Ads cards ask for their APIs before the sign-in",
        changes: [
          "Save named Google apps in Settings → Keychain and choose one when connecting Google Workspace, Google Ads, or Analytics & Search Console. Changing the default applies to new sign-ins. An existing connection keeps working while you sign in through another app.",
          "A connected Google card shows the account and app together. Open Manage to switch apps or disconnect. In Keychain, each saved app has its own row and menu.",
          "When the agent computer already has its Google app, the Google Analytics & Search Console card and the Google Ads card now say which APIs to turn on in that app's Google Cloud project before you sign in, with one link that opens the right project. An app first made for another agent usually has them off, and until now the card only said so after the sign-in.",
        ],
      },
      ja: {
        title: "Google アナリティクスと Google 広告のカードが、サインイン前に API の有効化を案内",
        changes: [
          "設定 → キーチェーンに複数の Google アプリを名前付きで保存し、Google Workspace、Google 広告、アナリティクスと Search Console の接続時に選べます。既定アプリの変更は新しいログインに適用されます。別のアプリでログインしている間も、現在の接続を使えます。",
          "接続済みの Google カードにはアカウントとアプリ名が表示されます。「管理」からアプリの切り替えや接続解除ができます。キーチェーンでは保存済みアプリが一覧になり、それぞれに操作メニューがあります。",
          "エージェントコンピューターにすでに Google アプリがある場合、Google アナリティクスと Search Console のカード、Google 広告のカードは、サインインの前に、そのアプリの Google Cloud プロジェクトで有効にする API を表示するようになりました。リンクを押すと、そのプロジェクトのページが開きます。別のエージェント用に作ったアプリではたいてい無効のままで、これまではサインインの後でしか表示されませんでした。",
        ],
      },
      "zh-CN": {
        title: "Google Analytics 和 Google Ads 卡片在登录前提示启用 API",
        changes: [
          "在设置 → 钥匙串中保存多个命名的 Google 应用，并在连接 Google Workspace、Google Ads 或 Analytics 与 Search Console 时选择。更改默认应用仅影响新登录。通过另一应用登录期间，现有连接仍可使用。",
          "已连接的 Google 卡片会同时显示账号和应用。打开“管理”可切换应用或断开连接。钥匙串按行列出已保存的应用，每个应用都有独立菜单。",
          "当智能体电脑已有自己的 Google 应用时，Google Analytics 与 Search Console 卡片和 Google Ads 卡片现在会在登录前列出需要在该应用的 Google Cloud 项目中启用的 API，并提供一个直接打开该项目的链接。为其他智能体创建的应用通常尚未启用这些 API，此前卡片要到登录之后才会提示。",
        ],
      },
    },
  },
  {
    id: "2026-12-04-question-card-formatting",
    kind: "app",
    date: "2026-12-04",
    copy: {
      en: {
        title: "An agent’s question card shows its formatting",
        changes: [
          "When an agent asks you a question in chat, the card now shows the question formatted the way the agent’s replies are: links you can click, bold text, code and lists, instead of the raw symbols.",
          "The question you open from your answer’s caption is formatted the same way.",
        ],
      },
      ja: {
        title: "エージェントの質問カードに書式が表示されるように",
        changes: [
          "エージェントがチャットで質問するとき、カードの質問文がエージェントの返信と同じ書式で表示されるようになりました。記号のままではなく、クリックできるリンク、太字、コード、箇条書きとして表示されます。",
          "回答の見出しから開く質問も同じ書式で表示されます。",
        ],
      },
      "zh-CN": {
        title: "智能体的提问卡片会显示格式",
        changes: [
          "智能体在聊天中向你提问时，卡片中的问题现在会以与智能体回复相同的格式显示：可点击的链接、粗体、代码和列表，而不再显示原始符号。",
          "从你的回答标题打开的问题也会以相同格式显示。",
        ],
      },
    },
  },
  {
    id: "2026-12-04-claude-code-api-key-switch",
    kind: "app",
    date: "2026-12-04",
    copy: {
      en: {
        title: "Claude Code Cody gets an API key switch beside Send",
        changes: [
          "Claude Code Cody's model picker beside Send has an API key switch. Turned on, the message runs Claude Code on the Anthropic API key in Settings → Keychain, billed to that key, and a key icon on the picker shows it is on. The choice is remembered per agent in this browser. This needs agent computer 0.354.0, and in the Mac app, the newest Agent OS app for folders on the Mac.",
          "The Claude Code card says whether that key is ready for the agent, held back from it in Settings → Keychain, or not added yet.",
        ],
      },
      ja: {
        title: "Claude Code Cody のモデル選択に「API キー」スイッチ",
        changes: [
          "Claude Code Cody の送信ボタン横のモデル選択に「API キー」スイッチが加わりました。オンにすると、そのメッセージの Claude Code は「設定 → キーチェーン」の Anthropic API キーで実行され、料金はそのキーに請求されます。オンの間はモデル選択にキーのアイコンが表示されます。選択はこのブラウザにエージェントごとに記憶されます。エージェントコンピューター 0.354.0 が必要です。Mac アプリで Mac のフォルダを使う場合は、最新の Agent OS アプリも必要です。",
          "Claude Code カードには、そのキーがこのエージェントで使えるか、「設定 → キーチェーン」でまだ許可されていないか、まだ追加されていないかが表示されます。",
        ],
      },
      "zh-CN": {
        title: "Claude Code Cody 的模型选择器新增“API 密钥”开关",
        changes: [
          "Claude Code Cody 发送按钮旁的模型选择器新增“API 密钥”开关。打开后，这条消息的 Claude Code 会使用“设置 → 钥匙串”中的 Anthropic API 密钥运行，费用计入该密钥；开关打开时，选择器上会显示钥匙图标。该选择按智能体记在这个浏览器中。需要智能体电脑 0.354.0；在 Mac 应用中使用 Mac 上的文件夹时，还需要最新的 Agent OS 应用。",
          "Claude Code 卡片会说明该密钥对这个智能体是否可用、是否在“设置 → 钥匙串”中尚未获批，或者尚未添加。",
        ],
      },
    },
  },
  {
    id: "2026-12-04-privacy-website-google-analytics",
    kind: "app",
    date: "2026-12-04",
    copy: {
      en: {
        title: "Privacy Policy: Google Analytics on the website home page",
        changes: [
          "Our website's home page now uses Google Analytics to see how visitors find and use it. The Privacy Policy's Cookies section says which cookies it sets, what it sends Google, and how to opt out. Nothing changes inside the web app.",
          "Before you continue in the web app, you are asked once to review and agree to the updated policy.",
        ],
      },
      ja: {
        title: "プライバシーポリシー: WebサイトのトップページでGoogleアナリティクスを使用",
        changes: [
          "当社Webサイトのトップページで、訪問者がどのようにサイトを見つけ、使っているかを知るためにGoogleアナリティクスを使い始めました。プライバシーポリシーのCookieの項目に、保存するCookie、Googleに送る情報、停止する方法を記載しました。Webアプリの中は変わりません。",
          "Webアプリで続ける前に、改定したポリシーを確認して同意するよう一度だけ求められます。",
        ],
      },
      "zh-CN": {
        title: "隐私政策：网站首页使用 Google Analytics",
        changes: [
          "我们网站的首页开始使用 Google Analytics，以了解访问者如何找到并使用网站。隐私政策的 Cookie 部分说明了它设置哪些 Cookie、向 Google 发送什么信息，以及如何停用。网页应用内部没有变化。",
          "在网页应用中继续之前，系统会请你阅读并同意更新后的政策，只需一次。",
        ],
      },
    },
  },
  {
    id: "2026-12-04-chat-list-servers-pull-icons",
    kind: "app",
    date: "2026-12-04",
    copy: {
      en: {
        title: "The chat list shows running dev servers, and pull requests as icons",
        changes: [
          "In the Agent OS app on a Mac, a chat whose work left a dev server running shows its address in the chat list, with a green dot. Point at it to see the tool and how long it has been running. Preview and Stop stay in the chat's Browser tab.",
          "A pull request in a coding chat's row now shows GitHub's icon and color with its number, without the word. Point at it to see its repository and whether it is open, a draft, merged or closed.",
        ],
      },
      ja: {
        title: "チャット一覧に実行中の開発サーバーを表示、プルリクエストはアイコンで",
        changes: [
          "Mac の Agent OS アプリでは、作業で開発サーバーが起動したままになっているチャットに、そのアドレスが緑の点と一緒にチャット一覧で表示されます。ポインターを合わせると、ツールと実行時間が表示されます。プレビューと停止は、これまでどおりチャットのブラウザタブから行えます。",
          "コーディングのチャットの行では、プルリクエストを文字ではなく、GitHub と同じアイコンと色、番号で表示するようになりました。ポインターを合わせると、リポジトリと、オープン・下書き・マージ済み・クローズのどれかが表示されます。",
        ],
      },
      "zh-CN": {
        title: "对话列表显示正在运行的开发服务器，拉取请求改用图标显示",
        changes: [
          "在 Mac 上的 Agent OS 应用中，如果某个对话的工作留下了正在运行的开发服务器，对话列表会在该对话上用绿点标出它的地址。将指针移到上面，可以看到所用工具和已运行的时间。预览和停止仍在该对话的浏览器标签页中进行。",
          "编码对话的行中，拉取请求现在以 GitHub 的图标和颜色加编号显示，不再显示文字。将指针移到上面，可以看到它所属的仓库，以及它是开放、草稿、已合并还是已关闭。",
        ],
      },
    },
  },
  {
    id: "2026-12-04-privacy-google-analytics",
    kind: "app",
    date: "2026-12-04",
    copy: {
      en: {
        title: "Privacy Policy: Google Analytics and Search Console, and Google Ads",
        changes: [
          "The Privacy Policy's Google section now covers Google Analytics and Search Console: what an agent connected to them reads, and that it changes nothing in either. The Google Ads line now names the changes Google Ads Max makes after you confirm them in chat, and both are said to sign in through a Google app your team makes.",
          "Before you continue in the web app, you are asked once to review and agree to the updated policy.",
        ],
      },
      ja: {
        title: "プライバシーポリシー: GoogleアナリティクスとSearch Console、Google広告",
        changes: [
          "プライバシーポリシーのGoogleの項目に、GoogleアナリティクスとSearch Consoleを追加しました。接続したエージェントが読み取るものと、どちらも一切変更しないことを説明しています。Google広告の行は、チャットで確認した後にGoogle広告 Maxが行う変更を挙げるよう改め、どちらもあなたのチームが作るGoogleアプリでサインインすることを記載しました。",
          "Webアプリで続ける前に、改定したポリシーを確認して同意するよう一度だけ求められます。",
        ],
      },
      "zh-CN": {
        title: "隐私政策：Google Analytics 和 Search Console，以及 Google Ads",
        changes: [
          "隐私政策的 Google 部分新增了 Google Analytics 和 Search Console：说明连接到它们的智能体读取什么，以及它不会更改其中任何内容。Google Ads 一行改为列出 Google Ads Max 在你于聊天中确认后执行的更改，并说明两者都通过你的团队创建的 Google 应用登录。",
          "在网页应用中继续之前，系统会请你阅读并同意更新后的政策，只需一次。",
        ],
      },
    },
  },
  {
    id: "2026-12-04-google-analytics-search-console-ana",
    kind: "app",
    date: "2026-12-04",
    copy: {
      en: {
        title: "Google Analytics and Search Console Ana joins the Talent pool",
        changes: [
          "Add Google Analytics and Search Console Ana from the Talent pool to ask how your website is doing: sessions and where they come from, engagement and key events, who is on the site right now, the searches that bring clicks, and whether Google has indexed a page. Ana puts Search Console and Google Analytics together page by page and only reads: when something needs changing, it says exactly where.",
          "Ana signs in through your agent computer's own Google app, the one in Settings → Keychain that Google Ads Max uses too, so its reports count against your own Google Cloud project. With no app yet, Set it up in chat on Ana's card starts a step-by-step walkthrough, and the card turns on the three Google APIs Ana needs from one link.",
          "One Google sign-in covers both. If Google Analytics or Search Console is left unticked on Google's screen, the card says which and asks you to reconnect. Needs agent computer 0.352.0.",
        ],
      },
      ja: {
        title: "Google アナリティクス・Search Console Ana がタレントプールに",
        changes: [
          "タレントプールから Google アナリティクス・Search Console Ana を追加すると、ウェブサイトの状況を聞けます。セッションとその流入元、エンゲージメントとキーイベント、今サイトにいる人、クリックを生んでいる検索語句、Google がページをインデックスしたかどうか。Ana は Search Console と Google アナリティクスをページごとに結びつけ、読み取りだけを行います。変更が必要なときは、どこで何をすればよいかを正確に伝えます。",
          "Ana は、エージェントコンピューター自身の Google アプリ（設定 → キーチェーンにあり、Google 広告 Max も使うもの）でサインインするため、レポートはあなた自身の Google Cloud プロジェクトの上限で数えられます。アプリがまだない場合は、Ana のカードの「チャットで設定する」で 1 ステップずつの案内が始まり、Ana に必要な 3 つの Google API はカードのリンク 1 つで有効にできます。",
          "Google のサインイン 1 回で両方を使えます。Google の画面でアナリティクスか Search Console のチェックが外されていた場合は、カードがどちらかを示し、再接続を求めます。エージェントコンピューター 0.352.0 が必要です。",
        ],
      },
      "zh-CN": {
        title: "Google Analytics 和 Search Console Ana 加入人才库",
        changes: [
          "从人才库添加 Google Analytics 和 Search Console Ana，就能询问网站表现如何：会话及其来源、互动和关键事件、此刻有谁在网站上、带来点击的搜索，以及 Google 是否已将某个页面编入索引。Ana 按页面把 Search Console 和 Google Analytics 结合起来，并且只读取：需要更改时，它会准确告诉你在哪里改。",
          "Ana 通过智能体电脑自己的 Google 应用登录（即「设置 → 钥匙串」中、Google Ads Max 也在用的那个），因此它的报告计入你自己的 Google Cloud 项目。还没有应用时，在 Ana 的卡片上按「在聊天中设置」即可开始分步引导，Ana 需要的三个 Google API 用卡片上的一个链接即可启用。",
          "一次 Google 登录即可同时使用两者。如果在 Google 的页面上未勾选 Google Analytics 或 Search Console，卡片会指出是哪一项并请你重新连接。需要智能体电脑 0.352.0。",
        ],
      },
    },
  },
  {
    id: "2026-12-04-drive-agents-in-nav",
    kind: "app",
    date: "2026-12-04",
    copy: {
      en: {
        title: "Drive lists your agents in its menu",
        changes: [
          "Drive's menu now lists your agents under Agent files: pick one to see its files, or All agents for every agent's newest files and a search across them. The files use the whole page instead of sharing it with a second list of agents.",
          "The Recent page is gone. Drive opens on agent files; files you saved or attached are under Saved files (Cloud files in the cloud).",
        ],
      },
      ja: {
        title: "ドライブのメニューにエージェントを表示",
        changes: [
          "ドライブのメニューの「エージェントのファイル」に、エージェントが並ぶようになりました。エージェントを選ぶとそのファイルが、「すべてのエージェント」を選ぶと全エージェントの新しいファイルが表示され、まとめて検索できます。エージェントの一覧がもう一列並ばないので、ファイルがページ全体を使えます。",
          "「最近」のページはなくなりました。ドライブはエージェントのファイルから開きます。保存したファイルや添付したファイルは「保存済みファイル」(クラウド版では「クラウドファイル」)にあります。",
        ],
      },
      "zh-CN": {
        title: "云盘的菜单中列出你的智能体",
        changes: [
          "云盘菜单的“智能体文件”下现在列出你的智能体：选择一个查看它的文件，或选择“所有智能体”查看所有智能体的最新文件并一起搜索。文件占满整个页面，不再与第二列智能体列表共用。",
          "“最近”页面已移除。云盘从智能体文件打开；你保存或附加的文件在“已保存的文件”(云端版为“云端文件”)中。",
        ],
      },
    },
  },
  {
    id: "2026-12-04-storage-cleanup-safe-only",
    kind: "app",
    date: "2026-12-04",
    copy: {
      en: {
        title: "Clean up local storage offers only what can be fetched again",
        changes: [
          "Clean up local storage in Settings → Overview now lists only what can be fetched again: copies of chat attachments whose originals are still in Drive, and packages, npm caches and browsers that agents downloaded. Whole chat folders and files an agent made are no longer offered, since some exist nowhere else. To remove one of those, right-click it in that chat's Files.",
          "Each row names the agent and, for your own chats, the chat and the copied files, instead of a folder path. Other members' chats are shown only as another member's chat.",
          "Chats used in the last hour are left alone, and anything that changed after the list was made is kept and counted.",
        ],
      },
      ja: {
        title: "「ローカルストレージをクリーンアップ」は、もう一度取得できるものだけを表示",
        changes: [
          "設定 → 概要の「ローカルストレージをクリーンアップ」には、もう一度取得できるものだけが表示されるようになりました。元のファイルがドライブに残っているチャット添付ファイルのコピーと、エージェントがダウンロードしたパッケージ、npm キャッシュ、ブラウザです。チャットのフォルダー全体や、エージェントが作ったファイルは表示されなくなりました。ほかに残っていないものがあるためです。それらを削除するには、そのチャットのファイルで右クリックしてください。",
          "各行には、フォルダーのパスではなく、エージェント名と、あなた自身のチャットならチャット名とコピーされたファイル名が表示されます。ほかのメンバーのチャットは「ほかのメンバーのチャット」とだけ表示されます。",
          "過去 1 時間に使われたチャットは対象外です。一覧を作ったあとに変更があったものは削除せずに残し、その件数を表示します。",
        ],
      },
      "zh-CN": {
        title: "“清理本地存储”只列出可以重新获取的内容",
        changes: [
          "设置 → 概览中的“清理本地存储”现在只列出可以重新获取的内容：原文件仍在云盘中的聊天附件副本，以及智能体下载的软件包、npm 缓存和浏览器。不再提供整个聊天文件夹和智能体创建的文件，因为其中有些在别处没有副本。如需删除这些文件，请在该聊天的“文件”中右键点击它。",
          "每一行显示智能体名称；如果是你自己的聊天，还会显示聊天名称和副本的文件名，而不是文件夹路径。其他成员的聊天只显示为“其他成员的聊天”。",
          "过去一小时内用过的聊天不会被清理；列表生成后发生变化的内容会被保留，并显示保留的数量。",
        ],
      },
    },
  },
  {
    id: "2026-12-04-mac-small-picture-wait",
    kind: "app",
    date: "2026-12-04",
    copy: {
      en: {
        title: "Mac app: chats with a small picture answer right away again",
        changes: [
          "In the Mac app, every message in a chat that held a picture smaller than 256 KB (a logo, an icon, a small screenshot) started about 30 seconds late, since December 2. The agent now starts as soon as you send. Cloud agent computers were not affected. It needs the newest Mac app.",
        ],
      },
      ja: {
        title: "Mac アプリ: 小さな画像のあるチャットがすぐに返信するように",
        changes: [
          "Mac アプリで、256 KB より小さい画像（ロゴ、アイコン、小さなスクリーンショットなど）を添付したチャットでは、12 月 2 日以降、どのメッセージも返信が始まるまで約 30 秒待たされていました。送信するとすぐにエージェントが動き始めるようになりました。クラウドのエージェントコンピューターには影響ありませんでした。最新の Mac アプリが必要です。",
        ],
      },
      "zh-CN": {
        title: "Mac 应用：带小图片的聊天恢复即时回复",
        changes: [
          "在 Mac 应用中，如果聊天里附有小于 256 KB 的图片（徽标、图标、小截图等），从 12 月 2 日起，每条消息都要多等约 30 秒智能体才开始回复。现在发送后智能体会立即开始。云端的智能体电脑不受影响。需要最新的 Mac 应用。",
        ],
      },
    },
  },
  {
    id: "2026-12-04-browser-tab-shared-servers-listed",
    kind: "app",
    date: "2026-12-04",
    copy: {
      en: {
        title: "The Browser tab is shared with the agent, and lists the servers left running",
        changes: [
          "In the Agent OS app on a Mac, you can click, scroll and type in the Browser tab at any time while the agent works: the Take control and Hand back buttons are gone, and Back, Forward, Reload and the address bar always work. Typing an address with no browser open opens one.",
          "Each running dev server is labeled with its port, tool and uptime. Select Preview here to load its home page in the Browser tab. Stop asks for confirmation. Servers have no time limit.",
          "The card an agent posts when it needs your hands on its browser has Show the browser and Done there, in place of Take control.",
          "A server started in a git worktree of a folder you picked for Claude Code Cody or Codex Ada is listed too, and opens in the agent's browser, like one started in the folder. The two now follow your project's own instructions for worktrees.",
          "Servers on your Mac open in the agent's browser only in chats you started in the app, never in a chat that came from Slack or another chat app.",
          "Needs agent computer 0.351.0. Stop for a server on your Mac, and servers in a worktree, also need the newest Agent OS app.",
        ],
      },
      ja: {
        title: "ブラウザタブはエージェントと共有に。起動したままのサーバーも一覧表示",
        changes: [
          "Mac の Agent OS アプリで、エージェントの作業中でも、ブラウザタブでいつでもクリック、スクロール、入力ができます。「操作する」「返す」ボタンはなくなり、戻る・進む・再読み込み・アドレスバーはいつでも使えます。ブラウザが開いていないときにアドレスを入力すると、ブラウザが開きます。",
          "実行中の開発サーバーごとに、ポート、ツール名、起動してからの時間が表示されます。「ここでプレビュー」を押すと、そのサーバーのトップページがブラウザタブに表示されます。「停止」は確認してから実行されます。サーバーに時間制限はありません。",
          "エージェントがブラウザ操作の手助けを求めるカードは、Mac アプリでは「操作する」の代わりに「ブラウザを表示」と「完了」になります。",
          "Claude Code Cody や Codex Ada 用に選んだフォルダーの git worktree で起動したサーバーも、フォルダー内のサーバーと同じように一覧に表示され、エージェントのブラウザで開けます。両エージェントは、worktree についてもプロジェクト自身の手順に従います。",
          "Mac 上のサーバーがエージェントのブラウザで開くのは、アプリで始めたチャットだけです。Slack などのチャットアプリから来たチャットでは開きません。",
          "エージェントコンピューター 0.351.0 が必要です。Mac 上のサーバーの「停止」と worktree のサーバーには、最新の Agent OS アプリも必要です。",
        ],
      },
      "zh-CN": {
        title: "浏览器标签页与智能体共用，并列出仍在运行的服务器",
        changes: [
          "在 Mac 上的 Agent OS 应用中，智能体工作时，你随时可以在浏览器标签页里点击、滚动和输入：“接管操作”和“交还”按钮已移除，后退、前进、刷新和地址栏始终可用。没有打开浏览器时输入地址，会打开浏览器。",
          "每个运行中的开发服务器都会显示端口、工具名称和运行时间。选择“在此预览”即可在浏览器标签页中查看该服务器的首页。停止服务器前会要求确认。服务器没有运行时限。",
          "智能体需要你亲手操作浏览器时发出的卡片，在 Mac 应用中显示“显示浏览器”和“完成”，不再是“接管操作”。",
          "在你为 Claude Code Cody 或 Codex Ada 选择的文件夹的 git worktree 中启动的服务器，也会像文件夹里的服务器一样列出，并能在智能体的浏览器中打开。这两个智能体现在也会按照项目自己关于 worktree 的说明来做。",
          "Mac 上的服务器只会在你在应用中发起的聊天里于智能体的浏览器中打开，来自 Slack 等聊天应用的聊天里不会打开。",
          "需要智能体电脑 0.351.0。停止 Mac 上的服务器以及 worktree 中的服务器，还需要最新的 Agent OS 应用。",
        ],
      },
    },
  },
  {
    id: "2026-12-04-mac-size",
    kind: "app",
    date: "2026-12-04",
    copy: {
      en: {
        title: "Choose how much of your Mac Agent OS may use",
        changes: [
          "In the Mac app, Settings → Overview now has a Compute card: how many CPUs and how much memory Agent OS runs with, and Change size to pick another. The extra memory goes to your agents, so more of them can work at once, with more room for browsers and coding runs.",
          "The sizes offered depend on your Mac: Agent OS uses at most half of its memory, so macOS and your other apps keep the rest. A 16 GB Mac can go from 6 GB to 8 GB, a 32 GB Mac up to 16 GB.",
          "A new size takes a restart of about half a minute. You can restart right away or later; your chats, files and agents are kept. Only the agent computer's owner can change the size, and it needs the newest Mac app.",
        ],
      },
      ja: {
        title: "Agent OS が Mac をどれだけ使うかを選べるように",
        changes: [
          "Mac アプリの「設定」→「概要」に「コンピューティング」カードが加わりました。Agent OS が使う CPU の数とメモリーの量が表示され、「サイズを変更」で別のサイズを選べます。増えたメモリーはエージェントに回り、同時に動けるエージェントが増え、ブラウザーやコーディングの実行にも余裕が出ます。",
          "選べるサイズは Mac によって異なります。Agent OS が使うのはメモリーの半分までで、残りは macOS やほかのアプリが使えます。16 GB の Mac なら 6 GB から 8 GB に、32 GB の Mac なら 16 GB まで増やせます。",
          "新しいサイズにするには 30 秒ほどの再起動が必要です。すぐに再起動することも、あとで再起動することもできます。チャット、ファイル、エージェントはそのまま残ります。サイズを変更できるのはエージェントコンピューターのオーナーだけで、最新の Mac アプリが必要です。",
        ],
      },
      "zh-CN": {
        title: "可以选择 Agent OS 使用多少 Mac 资源",
        changes: [
          "在 Mac 应用中，设置 → 概览新增了“计算”卡片：显示 Agent OS 使用的 CPU 数量和内存大小，点“更改规格”可以选择其他规格。增加的内存会给你的智能体使用，可以同时工作的智能体更多，浏览器和编程运行也更宽裕。",
          "可选的规格取决于你的 Mac：Agent OS 最多使用一半的内存，其余留给 macOS 和你的其他应用。16 GB 的 Mac 可以从 6 GB 调到 8 GB，32 GB 的 Mac 最多可到 16 GB。",
          "更换规格需要重新启动，大约半分钟。可以立即重新启动，也可以稍后；你的聊天、文件和智能体都会保留。只有智能体电脑的所有者可以更改规格，并且需要最新的 Mac 应用。",
        ],
      },
    },
  },
  {
    id: "2026-12-04-codex-ada-pictures",
    kind: "app",
    date: "2026-12-04",
    copy: {
      en: {
        title: "Codex Ada makes pictures on your ChatGPT plan",
        changes: [
          "Ask Codex Ada for a picture (an illustration, a mascot, an icon) and Codex now draws it with its own image tool, on the ChatGPT subscription its coding runs already use. Before, she turned on the image generation tool, which bills the OpenAI API key for every image. She can also start from a picture you give her. Press Update on Codex Ada in the Talent pool to get it.",
          "Claude Code Cody and Codex Ada now report back when a run they started in the background ends. Before, a run either of them put in the background itself could end with nobody told, and the chat stopped at their promise to report. Press Update on them in the Talent pool.",
        ],
      },
      ja: {
        title: "Codex Ada が ChatGPT のプランで画像を作ります",
        changes: [
          "Codex Ada に画像（イラスト、マスコット、アイコン）を頼むと、コーディングの実行と同じ ChatGPT サブスクリプションで、Codex が自分の画像ツールを使って描くようになりました。これまでは、1 枚ごとに OpenAI API キーに課金される画像生成ツールを有効にしていました。渡した画像をもとに描くこともできます。タレントプールで Codex Ada の「更新」を押すと反映されます。",
          "Claude Code Cody と Codex Ada は、バックグラウンドで開始した実行が終わると、結果を報告するようになりました。これまでは、自分でバックグラウンドに回した実行が誰にも知らされずに終わり、チャットが「終わったら報告します」のまま止まることがありました。タレントプールでそれぞれの「更新」を押してください。",
        ],
      },
      "zh-CN": {
        title: "Codex Ada 用你的 ChatGPT 套餐做图",
        changes: [
          "现在请 Codex Ada 做一张图（插画、吉祥物、图标）时，Codex 会用它自己的图像工具来画，走的是编码运行已在使用的 ChatGPT 订阅。以前她会启用图像生成工具，而那个工具每张图都向 OpenAI API 密钥计费。她也可以从你给的图片出发来画。在人才库中对 Codex Ada 点击“更新”即可获得。",
          "Claude Code Cody 和 Codex Ada 在后台启动的运行结束后，现在会回来汇报结果。以前，它们自己放到后台的运行可能在无人知晓的情况下结束，聊天就停在“结束后会汇报”那一句。请在人才库中分别点击“更新”。",
        ],
      },
    },
  },
  {
    id: "2026-12-04-audio-cards",
    kind: "app",
    date: "2026-12-04",
    copy: {
      en: {
        title: "Recordings and other audio in chat play from a card",
        changes: [
          "A recording you attach to a message, such as the two tracks of a recorded meeting, now shows as a card like other files: its name, a play button, a bar you can drag to any point, how long it runs, and a download button. Before, it showed the browser's own player, which looked different in every browser.",
          "When an agent names an audio file in its reply, it now shows the same card, so you can listen right there. The file is fetched from the agent computer when you first press play.",
          "Only one card plays at a time: starting another pauses the one playing.",
        ],
      },
      ja: {
        title: "チャットの録音や音声をカードで再生できるように",
        changes: [
          "メッセージに添付した録音（録音した会議の 2 つのトラックなど）が、他のファイルと同じカードで表示されるようになりました。ファイル名、再生ボタン、好きな位置へ動かせるバー、長さ、ダウンロードボタンが並びます。これまではブラウザ標準のプレーヤーで、ブラウザごとに見た目が違っていました。",
          "エージェントが返信で音声ファイルを示したときも同じカードで表示され、その場で聞けます。ファイルは、最初に再生ボタンを押したときにエージェントコンピューターから取得します。",
          "同時に再生されるのは 1 枚だけです。別のカードを再生すると、再生中のカードは一時停止します。",
        ],
      },
      "zh-CN": {
        title: "聊天中的录音和其他音频可在卡片中播放",
        changes: [
          "附加到消息中的录音（例如录制会议的两条音轨）现在和其他文件一样显示为卡片：文件名、播放按钮、可拖动到任意位置的进度条、时长和下载按钮。以前显示的是浏览器自带的播放器，在不同浏览器中外观各不相同。",
          "智能体在回复中给出音频文件时，也会显示同样的卡片，可以直接收听。第一次按下播放时，才会从智能体电脑获取该文件。",
          "同一时间只播放一张卡片：开始播放另一张时，正在播放的会暂停。",
        ],
      },
    },
  },
  {
    id: "2026-12-04-coding-pull-request-state",
    kind: "app",
    date: "2026-12-04",
    copy: {
      en: {
        title: "Coding chats show where their pull requests stand",
        changes: [
          "In the chat list, a pull request a Claude Code or Codex chat mentions now shows whether it is open, a draft, merged or closed, in GitHub’s colors. Come back to the window after merging on GitHub and it updates.",
          "In the cloud the state is read with the agent’s GitHub connection. In the Mac app it is read with the GitHub CLI (gh) signed in on your Mac, and needs the newest Mac app.",
          "A pull request mentioned only by its number now links to the chat’s repository when the chat names just one.",
        ],
      },
      ja: {
        title: "コーディングのチャットに、プルリクエストの状態が表示されます",
        changes: [
          "チャット一覧で、Claude Code や Codex のチャットに出てくるプルリクエストが、オープン・下書き・マージ済み・クローズのどれかを GitHub と同じ色で表示するようになりました。GitHub でマージしてからこの画面に戻ると、表示も更新されます。",
          "クラウドではエージェントの GitHub 接続で状態を読み取ります。Mac アプリでは、Mac でサインインしている GitHub CLI（gh）で読み取ります。最新の Mac アプリが必要です。",
          "番号だけで書かれたプルリクエストも、チャットに出てくるリポジトリが 1 つだけなら、そのリポジトリへのリンクになります。",
        ],
      },
      "zh-CN": {
        title: "编码对话会显示拉取请求的状态",
        changes: [
          "在对话列表中，Claude Code 或 Codex 对话里提到的拉取请求现在会以 GitHub 的配色显示其状态：开放、草稿、已合并或已关闭。在 GitHub 上合并后回到此窗口，状态会随之更新。",
          "在云端，状态通过智能体的 GitHub 连接读取。在 Mac 应用中，则通过你在 Mac 上登录的 GitHub CLI（gh）读取，需要最新版的 Mac 应用。",
          "只以编号提及的拉取请求，如果对话中只出现一个仓库，现在也会链接到该仓库。",
        ],
      },
    },
  },
  {
    id: "2026-12-03-browser-tab-mac-servers",
    kind: "app",
    date: "2026-12-03",
    copy: {
      en: {
        title: "The Browser tab offers your Mac’s dev server to the agent that started it",
        changes: [
          "In the Agent OS app on a Mac, a dev server running from a folder you picked for Claude Code Cody or Codex Ada is listed in that agent’s Browser tab while its browser is closed (Open localhost:3000), and “Open this page in your own browser” works for it. Needs agent computer 0.350.0 and the newest Agent OS app.",
        ],
      },
      ja: {
        title: "ブラウザタブに、起動したエージェント向けの Mac の開発サーバーを表示",
        changes: [
          "Mac の Agent OS アプリで、Claude Code Cody や Codex Ada 用に選んだフォルダーから動いている開発サーバーが、そのエージェントのブラウザが閉じているときのブラウザタブに表示されます（「localhost:3000 を開く」）。「このページを自分のブラウザで開く」も使えます。エージェントコンピューター 0.350.0 と最新の Agent OS アプリが必要です。",
        ],
      },
      "zh-CN": {
        title: "浏览器标签页为启动它的智能体列出你 Mac 上的开发服务器",
        changes: [
          "在 Mac 上的 Agent OS 应用中，从你为 Claude Code Cody 或 Codex Ada 选择的文件夹运行的开发服务器，会在该智能体浏览器关闭时列在它的浏览器标签页中（“打开 localhost:3000”），“在自己的浏览器中打开此页面”也可以使用。需要智能体电脑 0.350.0 和最新的 Agent OS 应用。",
        ],
      },
    },
  },
  {
    id: "2026-12-03-inbox-group-reply-stays",
    kind: "app",
    date: "2026-12-03",
    copy: {
      en: {
        title: "A reply in a group opens in the Inbox, and the Inbox stays reachable",
        changes: [
          "Selecting a notification about a reply in a group now opens that reply’s thread inside the Inbox, and you can move on to the next notification. Before, the thread opened in Agent HQ instead, and going back to the Inbox reopened the same notification and left again, so the Inbox could not be reached. Opening a thread from a group in Agent HQ works as before.",
        ],
      },
      ja: {
        title: "グループの返信が受信箱の中で開き、受信箱に戻れるように",
        changes: [
          "グループでの返信についての通知を選ぶと、その返信のスレッドが受信箱の中で開き、そのまま次の通知に進めるようになりました。これまではスレッドがエージェント本部で開き、受信箱に戻っても同じ通知が開き直されてまた移動してしまうため、受信箱を開けませんでした。エージェント本部のグループからスレッドを開く動作は変わりません。",
        ],
      },
      "zh-CN": {
        title: "群组中的回复会在收件箱中打开，收件箱也能正常返回",
        changes: [
          "选择关于群组回复的通知时，该回复所在的话题串现在会在收件箱中打开，你可以直接处理下一条通知。此前话题串会在智能体总部中打开，回到收件箱时又会重新打开同一条通知并再次跳走，导致无法进入收件箱。在智能体总部的群组中打开话题串的方式不变。",
        ],
      },
    },
  },
  {
    id: "2026-12-03-chat-your-messages-markdown-time",
    kind: "app",
    date: "2026-12-03",
    copy: {
      en: {
        title: "Your chat messages show formatting and when you sent them",
        changes: [
          "Lists, bold text, code, tables and links in a message you send now appear formatted, as they do in the agent’s replies. Every new line you type still starts a new line.",
          "Hover over one of your messages to see when it was sent, next to Copy. Hover over the time for the full date.",
        ],
      },
      ja: {
        title: "送信したメッセージに書式と送信時刻が表示されます",
        changes: [
          "送信したメッセージの箇条書き、太字、コード、表、リンクが、エージェントの返信と同じように書式付きで表示されます。入力した改行はそのまま改行として表示されます。",
          "自分のメッセージにカーソルを合わせると、「コピー」の横に送信時刻が表示されます。時刻にカーソルを合わせると、日付も含めて表示されます。",
        ],
      },
      "zh-CN": {
        title: "你发送的聊天消息会显示格式和发送时间",
        changes: [
          "你发送的消息中的列表、粗体、代码、表格和链接现在会像智能体的回复一样带格式显示。你输入的每个换行仍会另起一行。",
          "将鼠标悬停在你的消息上，即可在“复制”旁看到发送时间。悬停在时间上可查看完整日期。",
        ],
      },
    },
  },
  {
    id: "2026-12-03-coding-run-card-place",
    kind: "app",
    date: "2026-12-03",
    copy: {
      en: {
        title: "Claude Code and Codex cards sit where the run happened",
        changes: [
          "In a chat with Claude Code Cody or Codex Ada, a run that finishes while the agent is still replying now shows its card above the answer that reports it, not under it. A run still going when the agent replies keeps its card under the agent's message, where its steps keep coming in.",
        ],
      },
      ja: {
        title: "Claude Code と Codex のカードが実行した位置に表示されます",
        changes: [
          "Claude Code Cody や Codex Ada とのチャットで、エージェントの返信中に終わった実行のカードは、その結果を伝える回答の下ではなく上に表示されるようになりました。エージェントが返信した後も続いている実行のカードは、これまでどおりエージェントのメッセージの下に表示され、作業の手順が引き続き流れます。",
        ],
      },
      "zh-CN": {
        title: "Claude Code 和 Codex 的卡片显示在运行发生的位置",
        changes: [
          "在与 Claude Code Cody 或 Codex Ada 的聊天中，在智能体回复过程中就已结束的运行，其卡片现在显示在报告结果的回答上方，而不是下方。智能体回复后仍在继续的运行，其卡片仍显示在智能体消息下方，工作步骤会继续实时更新。",
        ],
      },
    },
  },
  {
    id: "2026-12-03-talent-updates-keep-going",
    kind: "app",
    date: "2026-12-03",
    copy: {
      en: {
        title: "The Talent pool keeps track of specialist updates when you leave it",
        changes: [
          "After you press Update or Update all in the Talent pool, you can move to another page. The updates keep running one after another, and a message tells you when they are done. Back in the Talent pool, each row shows whether it is still queued, updating or up to date, or why it failed.",
          "Before, the updates finished but leaving the page lost track of them, so specialists could still look out of date when you came back. After a reload, an update that is still running now shows as updating instead of offering Update again. Reloading or closing the tab while updates are running asks you to confirm first, because that stops the ones that have not started.",
        ],
      },
      ja: {
        title: "タレントプールを離れても、スペシャリストの更新の進み具合がわかるように",
        changes: [
          "タレントプールで「更新」や「すべて更新」を押したあと、別のページに移動できます。更新は順番に続き、終わるとメッセージでお知らせします。タレントプールに戻ると、各行に順番待ち・更新中・最新です、または失敗した理由が表示されます。",
          "これまでは更新自体は終わっていても、ページを離れると進み具合がわからなくなり、戻ったときにスペシャリストがまだ古いバージョンのように見えることがありました。再読み込みしたあとも、まだ続いている更新は「更新」ボタンではなく更新中と表示されます。更新中にタブを再読み込みしたり閉じたりすると、確認が表示されるようになりました。まだ始まっていない更新はそこで止まるためです。",
        ],
      },
      "zh-CN": {
        title: "离开人才库后，仍能看到专家更新的进度",
        changes: [
          "在人才库中按下“更新”或“全部更新”后，可以前往其他页面。更新会依次继续进行，完成后会有消息提示。回到人才库时，每一行都会显示正在排队、正在更新、已是最新，或失败的原因。",
          "此前更新其实已经完成，但离开页面后会失去更新进度，回来时专家可能看起来仍是旧版本。现在刷新页面后，仍在进行的更新会显示为正在更新，而不是再次提供“更新”按钮。在更新进行中刷新或关闭标签页时，会先请你确认，因为尚未开始的更新会因此停止。",
        ],
      },
    },
  },
  {
    id: "2026-12-03-mcp-busy-sign-in-service",
    kind: "app",
    date: "2026-12-03",
    copy: {
      en: {
        title: "freee and other MCP connections no longer ask to reconnect when the service is busy",
        changes: [
          "A connection to freee could show Reconnect about an hour after signing in, with “You have exceeded the rate limit for token requests”. freee’s sign-in service had turned one request away because it was busy, and the sign-in itself was still good. The connection now stays signed in and is renewed on the next try.",
          "While the service is busy, the agent may say it can’t reach that connection for a minute. Reconnect appears only when the sign-in itself has ended. If a connection already shows Reconnect for this reason, press it once: it renews without a sign-in screen.",
        ],
      },
      ja: {
        title: "freee などの MCP 接続が、サービスの混雑で再接続を求めなくなりました",
        changes: [
          "freee への接続が、サインインから 1 時間ほどで「You have exceeded the rate limit for token requests」と表示して再接続を求めることがありました。freee のサインインサービスが混雑で 1 回のリクエストを断っただけで、サインイン自体は有効でした。今後は接続がサインインしたまま保たれ、次の機会に更新されます。",
          "サービスが混雑している間は、エージェントが 1 分ほどその接続を使えないと伝えることがあります。再接続が表示されるのは、サインイン自体が終了したときだけです。この理由ですでに再接続が表示されている接続は、一度押してください。サインイン画面なしで更新されます。",
        ],
      },
      "zh-CN": {
        title: "freee 等 MCP 连接不再因服务繁忙而要求重新连接",
        changes: [
          "与 freee 的连接有时会在登录约一小时后显示“You have exceeded the rate limit for token requests”并要求重新连接。实际上只是 freee 的登录服务因繁忙拒绝了一次请求，登录本身仍然有效。现在连接会保持登录状态，并在下一次尝试时续期。",
          "服务繁忙期间，智能体可能会说明暂时（约一分钟）无法使用该连接。只有登录本身失效时才会显示“重新连接”。如果某个连接已因此显示“重新连接”，按一次即可续期，不会出现登录页面。",
        ],
      },
    },
  },
  {
    id: "2026-12-03-thread-file-grid",
    kind: "app",
    date: "2026-12-03",
    copy: {
      en: { title: "Generated files are together in chat", changes: ["Open Files to see this thread’s generated files as cards. Each card shows a miniature of the file and when it was edited. Sort by most recently edited, least recently edited or filename. Select a card to preview it, or switch to the folder tree to browse the workspace. With no chat open, Files shows the folder tree."] },
      ja: { title: "チャットで作成したファイルを一覧表示", changes: ["「ファイル」を開くと、このスレッドで作成したファイルがカードで並び、内容のサムネイルと更新日時が表示されます。更新が新しい順・古い順・名前順に並べ替えられます。カードを選んでプレビューを開いたり、ツリーに切り替えてフォルダーをたどったりできます。チャットを開いていないときは、フォルダーのツリーが表示されます。"] },
      "zh-CN": { title: "在聊天中查看生成的文件", changes: ["打开“文件”，即可以卡片形式查看此对话生成的文件。每张卡片都显示内容缩略图和修改时间，可按修改时间从新到旧、从旧到新或按文件名排序。选择卡片可预览文件，也可切换到文件夹树浏览工作区。未打开对话时，“文件”显示文件夹树。"] },
    },
  },
  {
    id: "2026-12-03-coding-output-markdown",
    kind: "app",
    date: "2026-12-03",
    copy: {
      en: {
        title: "Claude Code and Codex output is formatted in chat",
        changes: [
          "Open a Claude Code or Codex run to read its formatted output at full height in the chat. Wide tables scroll sideways. Claude Code runs have a warm tinted background.",
          "Once a run's live steps are gone (an hour later, or after the agent computer restarts), its card still shows the run's last message, formatted. This needs agent computer 0.347.0 or later.",
        ],
      },
      ja: {
        title: "Claude Code と Codex の出力がチャットで整形表示に",
        changes: [
          "Claude Code や Codex の実行を開くと、整形された出力をチャット内で最後まで続けて読めます。幅の広い表は横にスクロールできます。Claude Code の実行は淡い暖色の背景で区別できます。",
          "実行のライブ表示が消えた後（1 時間後、またはエージェントコンピューターの再起動後）も、カードには実行の最後のメッセージが整形して表示されます。エージェントコンピューター 0.347.0 以降が必要です。",
        ],
      },
      "zh-CN": {
        title: "Claude Code 和 Codex 的输出在聊天中按格式显示",
        changes: [
          "展开 Claude Code 或 Codex 的运行卡片，即可在聊天中连续阅读排版后的完整输出。较宽的表格可横向滚动。Claude Code 的卡片采用暖色背景，方便辨认。",
          "运行的实时步骤消失之后（一小时后，或智能体电脑重启后），卡片仍会按格式显示这次运行的最后一条消息。需要智能体电脑 0.347.0 或更新版本。",
        ],
      },
    },
  },
  {
    id: "2026-12-03-chat-message-index-scrollbar",
    kind: "app",
    date: "2026-12-03",
    copy: {
      en: {
        title: "A cleaner message index in long chats",
        changes: ["Long chats show more message markers at once, with the extra scrollbar hidden. The longer marker shows which message you’re reading, and you can select any marker to jump there."],
      },
      ja: {
        title: "長いチャットの目印をすっきり表示",
        changes: ["長いチャットでは一度に見えるメッセージの目印が増え、目印の横にあったスクロールバーも非表示になりました。長い目印は今読んでいるメッセージを示します。別の目印を選ぶと、そのメッセージに移動できます。"],
      },
      "zh-CN": {
        title: "长对话中的消息标记更简洁",
        changes: ["长对话中可以同时看到更多消息标记，标记旁多余的滚动条也已隐藏。较长的标记代表当前阅读的消息，选择其他标记即可跳转到对应消息。"],
      },
    },
  },
  {
    id: "2026-12-03-ai-visibility-ivy",
    kind: "app",
    date: "2026-12-03",
    copy: {
      en: { title: "AI Visibility Ivy joins Talent", changes: ["Open Set up in Ivy’s chat to have your Project Manager prepare a dashboard, tracked prompts and run history. Compare your brand’s citations and rankings with competitors and draft content for priority gaps using the same search samples. Sampling needs agent computer 0.346.0 or later."] },
      ja: { title: "タレントに AI検索分析 Ivy が登場", changes: ["チャットの「セットアップ」からプロジェクトマネージャーにダッシュボード・質問・計測履歴の準備を依頼できます。同じ回答で自社と競合の引用・順位を比較し、改善優先度の高い質問から原稿を書けます。計測にはエージェントコンピューター 0.346.0 以降が必要です。"] },
      "zh-CN": { title: "AI 搜索分析 Ivy 加入人才库", changes: ["从聊天的“配置”入口请项目经理创建仪表板、跟踪问题和采集历史。用同一批回答对比自家与竞对的引用和排名，再按优先级起草要补的内容。采集回答需要智能体电脑 0.346.0 或更新版本。"] },
    },
  },
  {
    id: "2026-12-03-coding-chat-row",
    kind: "app",
    date: "2026-12-03",
    copy: {
      en: {
        title: "A coding chat’s folder or repository is on its row in the list",
        changes: [
          "In Claude Code Cody and Codex Ada chats, the folder or GitHub repository a chat works in is shown on the chat’s row in the list, and when the chat is selected the highlight now covers that line too. It is no longer repeated under each message you send.",
          "While an agent’s long run (Claude Code, Codex or a command) goes on in the background, its chat’s row says “Working in the background” in grey instead of an orange “Waiting for …”. Hover over it to see what is running.",
        ],
      },
      ja: {
        title: "コーディングチャットのフォルダーやリポジトリは一覧の行に表示",
        changes: [
          "Claude Code Cody と Codex Ada のチャットでは、作業しているフォルダーや GitHub リポジトリが一覧のチャットの行に表示されます。チャットを選ぶと、その行までまとめてハイライトされるようになりました。送信したメッセージの下に毎回表示されることはなくなりました。",
          "エージェントの長い実行（Claude Code、Codex、コマンド）がバックグラウンドで続いている間、チャットの行にはオレンジ色の「…の完了待ち」ではなく、灰色の「バックグラウンドで作業中」が表示されます。何が動いているかは、カーソルを合わせると表示されます。",
        ],
      },
      "zh-CN": {
        title: "编码聊天的文件夹或仓库显示在列表中该聊天的一行",
        changes: [
          "在 Claude Code Cody 和 Codex Ada 的聊天中，聊天所使用的文件夹或 GitHub 仓库会显示在列表里该聊天的一行；选中聊天时，高亮现在也会覆盖这一行。它不再重复显示在你发送的每条消息下方。",
          "当智能体的长时间运行（Claude Code、Codex 或命令）在后台进行时，聊天所在的一行会以灰色显示“后台工作中”，而不再是橙色的“等待 … 完成”。将鼠标悬停在上面即可看到正在运行的内容。",
        ],
      },
    },
  },
  {
    id: "2026-12-03-voice-picker",
    kind: "app",
    date: "2026-12-03",
    copy: {
      en: {
        title: "Choose a voice for Kai before you start",
        changes: [
          "Voice Kai's welcome screen puts voice selection and sample playback above the message box. Browse your account's voices or the Voice Library, listen, and choose the voice for your audio.",
          "After you choose, the list collapses to a card where you can play the sample or change voices. The question mark beside the ElevenLabs logo explains how library voices are saved and which account pays for generated audio.",
          "Your choice is remembered for this agent in your browser and used when generating audio. Ongoing chats keep a compact voice picker beside Send. Requires agent computer 0.344.0 and an ElevenLabs key available to the agent.",
        ],
      },
      ja: {
        title: "依頼する前に Kai の声を選べます",
        changes: [
          "Voice Kai の最初の画面で、入力欄の上から声を選び、サンプルを試聴できます。アカウントの声やボイスライブラリーから、作る音声に使う声を選んでください。",
          "声を選ぶと一覧が閉じ、選んだ声のカードから試聴や変更ができます。ElevenLabs ロゴの横の「？」を押すと、ライブラリーの声の保存先と、音声生成の料金がどのアカウントに請求されるかを確認できます。",
          "選んだ声は、このエージェント用にブラウザーで記憶され、音声の生成に使われます。会話中は送信ボタンの横から変更できます。エージェントコンピューター 0.344.0 と、エージェントが使える ElevenLabs キーが必要です。",
        ],
      },
      "zh-CN": {
        title: "开始前先为 Kai 选择声音",
        changes: [
          "Voice Kai 的欢迎页在输入框上方提供声音选择和试听。浏览账户中的声音或声音库，试听后选择生成音频时使用的声音。",
          "选好后，列表会收起。你可以在声音卡片上试听或更换声音。点击 ElevenLabs 标志旁的问号，即可查看声音库中的声音会保存到哪里，以及生成音频的费用由哪个账户承担。",
          "浏览器会为这个智能体记住你的选择，并在生成音频时使用。对话中仍可从发送按钮旁的精简选择器更换声音。需要智能体电脑 0.344.0，以及允许该智能体使用的 ElevenLabs 密钥。",
        ],
      },
    },
  },
  {
    id: "2026-12-03-channel-files-agent-owner",
    kind: "app",
    date: "2026-12-03",
    copy: {
      en: {
        title: "Files sent to an agent through a chat channel stay with the agent’s owner",
        changes: [
          "Privacy fix: a picture or file someone sends an agent through a chat channel (Lark, Slack, LINE and others) is saved in the Drive of the agent’s owner. It used to be saved in the agent computer owner’s Drive, where the owner saw what other members’ agents received.",
          "Files received before this change stay where they were saved.",
        ],
      },
      ja: {
        title: "チャットチャンネルでエージェントに届いたファイルはエージェントの所有者のドライブに",
        changes: [
          "プライバシーの修正：Lark、Slack、LINE などのチャットチャンネルでエージェントに送られた画像やファイルは、エージェントの所有者のドライブに保存されるようになりました。これまではエージェントコンピューターの所有者のドライブに保存され、所有者がほかのメンバーのエージェントに届いたファイルを見られる状態でした。",
          "これまでに届いたファイルは、保存された場所にそのまま残ります。",
        ],
      },
      "zh-CN": {
        title: "通过聊天渠道发给智能体的文件保存在智能体所有者的云盘中",
        changes: [
          "隐私修复：通过 Lark、Slack、LINE 等聊天渠道发给智能体的图片和文件，现在保存在该智能体所有者的云盘中。此前它们保存在智能体电脑所有者的云盘中，所有者因此能看到其他成员的智能体收到的文件。",
          "此前收到的文件仍保留在原来保存的位置。",
        ],
      },
    },
  },
  {
    id: "2026-12-03-mac-coding-folder",
    kind: "app",
    date: "2026-12-03",
    copy: {
      en: {
        title: "Coding agents work in a folder on your Mac",
        changes: [
          "In the Agent OS app on a Mac, Claude Code Cody and Codex Ada can work in a folder on the Mac itself. Press the folder button beside the message box, pick “Choose a folder on this Mac…” and choose the project folder in the Finder. The agent then runs Claude Code or Codex on your Mac, in that folder, and changes the files there directly. Nothing is copied or cloned, and the tools you have installed on the Mac are the ones it uses.",
          "An agent can work only in a folder you chose for it, and only when you, the owner of the Mac, ask in the app. Claude Code runs in its auto mode and Codex with its automatic review, whatever the agent types. Settings → Overview lists the folders under “Folders on this Mac”, with a Remove button for each.",
          "It needs the newest Agent OS app for Mac (the in-app update alone does not add the folder button), agent computer 0.345.0, and Claude Code or Codex installed and signed in on the Mac. Agent OS Cloud keeps the GitHub repository picker.",
        ],
      },
      ja: {
        title: "コーディングエージェントが Mac のフォルダーで作業",
        changes: [
          "Mac の Agent OS アプリで、Claude Code Cody と Codex Ada が Mac 上のフォルダーで作業できるようになりました。メッセージ入力欄の横にあるフォルダーボタンを押し、「この Mac のフォルダーを選ぶ…」から Finder でプロジェクトのフォルダーを選びます。エージェントはそのフォルダーの中で、Mac 上の Claude Code または Codex を動かし、ファイルを直接変更します。コピーもクローンも行わず、Mac にインストール済みのツールをそのまま使います。",
          "エージェントが作業できるのは、あなたがそのエージェントのために選んだフォルダーだけです。Mac の所有者であるあなたがアプリで依頼したときに限られます。エージェントがどんな指定をしても、Claude Code は auto モードで、Codex は自動レビュー付きで動きます。選んだフォルダーは「設定 → 概要」の「この Mac のフォルダー」に並び、それぞれ削除できます。",
          "最新の Mac 版 Agent OS アプリ（アプリ内アップデートだけではフォルダーボタンは追加されません）、エージェントコンピューター 0.345.0、そして Mac にインストールしてサインイン済みの Claude Code または Codex が必要です。Agent OS Cloud では、これまで通り GitHub リポジトリを選びます。",
        ],
      },
      "zh-CN": {
        title: "编码智能体可在 Mac 的文件夹中工作",
        changes: [
          "在 Mac 上的 Agent OS 应用中，Claude Code Cody 和 Codex Ada 可以直接在 Mac 上的文件夹中工作。点击消息输入框旁的文件夹按钮，选择“选择这台 Mac 上的文件夹…”，然后在访达中选择项目文件夹。智能体会在该文件夹中运行这台 Mac 上的 Claude Code 或 Codex，并直接修改其中的文件。不会复制或克隆任何内容，使用的就是你在 Mac 上已安装的工具。",
          "智能体只能在你为它选择的文件夹中工作，而且只有作为这台 Mac 所有者的你在应用中提出请求时才可以。无论智能体输入什么参数，Claude Code 都以 auto 模式运行，Codex 都带自动审查运行。“设置 → 概览”的“这台 Mac 上的文件夹”中会列出这些文件夹，每个都可以移除。",
          "需要最新的 Mac 版 Agent OS 应用（仅靠应用内更新不会出现文件夹按钮）、智能体电脑 0.345.0，以及在 Mac 上已安装并登录的 Claude Code 或 Codex。Agent OS Cloud 仍然使用 GitHub 仓库选择器。",
        ],
      },
    },
  },
  {
    id: "2026-12-03-stuck-wake-recovery",
    kind: "app",
    date: "2026-12-03",
    copy: {
      en: {
        title: "Agent computers that fail to wake recover by themselves",
        changes: [
          "An agent computer could stay asleep for days after its nightly sleep, even inside its working hours, and pressing Wake agent computer didn't help. Inside working hours, Agent OS now notices and starts it again within about 10 minutes.",
        ],
      },
      ja: {
        title: "起動できなかったエージェントコンピューターが自動で復旧するように",
        changes: [
          "夜間のスリープ後、稼働時間内でもエージェントコンピューターが何日もスリープしたままになり、「エージェントコンピューターを起動」を押しても起動しないことがありました。稼働時間内であれば、Agent OS がこれを検知し、10 分ほどで起動し直すようになりました。",
        ],
      },
      "zh-CN": {
        title: "未能唤醒的智能体电脑会自动恢复",
        changes: [
          "智能体电脑在夜间休眠后，即使在工作时间内也可能连续数天保持休眠，点击“唤醒智能体电脑”也无效。现在在工作时间内，Agent OS 会发现这种情况，并在约 10 分钟内重新启动它。",
        ],
      },
    },
  },
  {
    id: "2026-12-02-coding-repository-picker",
    kind: "app",
    date: "2026-12-02",
    copy: {
      en: {
        title: "Choose a GitHub repository in coding chats",
        changes: ["In Claude Code Cody and Codex Ada chats, choose the repository using the orange Git icon beside the connection icons. New chats on this device remember your last repository for that agent. Each message keeps its selection, including messages sent from the queue. The thread list shows repositories, referenced PRs and worktree branches for coding agents and their clones."],
      },
      ja: {
        title: "コーディングチャットで GitHub リポジトリを選択",
        changes: ["Claude Code Cody と Codex Ada のチャットで、接続アイコンの隣にあるオレンジ色の Git アイコンからリポジトリを選べます。この端末で新しいチャットを開くと、そのエージェントで最後に選んだリポジトリが表示されます。キューに入れたメッセージにも、その時に選んだリポジトリが付きます。元のエージェントでもクローンでも、スレッド一覧でリポジトリ、話題に出た PR、作業ツリーのブランチを確認できます。"],
      },
      "zh-CN": {
        title: "在编程聊天中选择 GitHub 仓库",
        changes: ["在 Claude Code Cody 和 Codex Ada 的聊天中，可通过连接图标旁的橙色 Git 图标选择仓库。在这台设备上打开新聊天时，会记住你上次为该智能体选择的仓库。每条消息都会保留当时选择的仓库，排队发送的消息也一样。编程智能体及其克隆的会话列表还会显示仓库、提到的 PR 和工作树分支。"],
      },
    },
  },
  {
    id: "2026-12-02-drive-file-locations",
    kind: "app",
    date: "2026-12-02",
    copy: {
      en: {
        title: "Find agent files and uploads in Drive",
        changes: [
          "Drive opens on Recent. Open Agent files to browse each agent’s working folders, including in the cloud. The My files shortcut has been removed from the organization chart.",
          "Uploads and chat attachments are under Cloud files, or Saved files on Mac. Open the same section to find sharing and storage usage.",
        ],
      },
      ja: {
        title: "エージェントのファイルとアップロードをドライブに集約",
        changes: [
          "ドライブを開くと「最近」が表示されます。クラウド版でも「エージェントのファイル」から各エージェントの作業フォルダーを開けます。組織図から「自分のファイル」ボタンを削除しました。",
          "アップロードしたファイルとチャットの添付ファイルは「クラウドファイル」（Mac では「保存済みファイル」）にあります。共有とストレージ使用量も同じ場所から確認できます。",
        ],
      },
      "zh-CN": {
        title: "在云盘中查看智能体文件和上传的文件",
        changes: [
          "打开云盘时会先显示最近的文件。云端版也可以从“智能体文件”浏览各智能体的工作文件夹。组织架构图中的“我的文件”按钮已移除。",
          "上传的文件和聊天附件都在“云端文件”中（Mac 上为“已保存的文件”）。共享和存储用量也可以在同一处查看。",
        ],
      },
    },
  },
  {
    id: "2026-12-02-picture-pill-height",
    kind: "app",
    date: "2026-12-02",
    copy: {
      en: {
        title: "Picture attachments in sent messages are the same size as other files",
        changes: [
          "In a message you sent, a picture's file label stood almost three times as tall as a PDF's beside it. It is now the same height.",
        ],
      },
      ja: {
        title: "送信したメッセージの画像の添付表示が他のファイルと同じ大きさに",
        changes: [
          "送信したメッセージで、画像のファイル表示が、隣の PDF の表示の 3 倍近い高さになっていました。同じ高さで表示されるようになりました。",
        ],
      },
      "zh-CN": {
        title: "已发送消息中的图片附件与其他文件大小一致",
        changes: [
          "在你发送的消息中，图片的文件标签比旁边 PDF 的标签高出将近三倍。现在高度相同。",
        ],
      },
    },
  },
  {
    id: "2026-12-02-mac-meeting-sound-at-the-right-speed",
    kind: "app",
    date: "2026-12-02",
    copy: {
      en: {
        title: "Online meetings recorded in the Mac app play at the right speed",
        changes: [
          "In the Mac app, the meeting track of an online meeting came out three times too fast and mostly silent when you listened through Bluetooth earbuds or headphones. They switch to a lower sound quality while their microphone is in use, and the recording did not follow. The meeting track is now recorded the same way whatever the Mac plays through.",
          "On a Mac with a display that has its own microphones, such as a Studio Display, the meeting track could hold the wrong sound while a call was running. It now holds only what the Mac plays.",
          "This needs a new copy of the Mac app. The update button inside the app does not bring it, because that button does not replace the app itself.",
        ],
      },
      ja: {
        title: "Mac アプリで録音したオンライン会議が正しい速さで再生されるように",
        changes: [
          "Mac アプリで、Bluetooth のイヤホンやヘッドホンで聞きながらオンライン会議を録音すると、会議側のトラックが 3 倍速になり、大部分が無音になっていました。Bluetooth のイヤホンはマイクの使用中に音質の低いモードに切り替わりますが、録音がそれに合わせていませんでした。会議側のトラックは、Mac の音の出力先に関係なく同じ方法で録音するようになりました。",
          "Studio Display のように独自のマイクを持つディスプレイを使っている Mac で、通話中に会議側のトラックへ別の音が入ることがありました。Mac で再生される音だけを録音するようになりました。",
          "Mac アプリの新しいコピーが必要です。アプリ内の更新ボタンはアプリ本体を置き換えないため、この修正は届きません。",
        ],
      },
      "zh-CN": {
        title: "在 Mac 应用中录制的线上会议以正确的速度播放",
        changes: [
          "在 Mac 应用中，用蓝牙耳机收听并录制线上会议时，会议音轨会以三倍速播放，而且大部分是静音。蓝牙耳机在麦克风使用期间会切换到音质较低的模式，而录音没有随之调整。现在无论 Mac 通过什么设备播放声音，会议音轨都以同样的方式录制。",
          "在使用 Studio Display 等自带麦克风的显示器的 Mac 上，通话期间会议音轨可能会录到别的声音。现在只录制 Mac 播放的声音。",
          "需要新版 Mac 应用。应用内的更新按钮不会替换应用本身，因此无法带来此修复。",
        ],
      },
    },
  },
  {
    id: "2026-12-02-key-warning-and-mac-permissions",
    kind: "app",
    date: "2026-12-02",
    copy: {
      en: {
        title: "Easier access to missing API keys and Mac recording settings",
        changes: ["The key alert sits directly above your account avatar. In Settings → Overview, audio input links to the missing OpenAI key, and the Mac permissions card has a switch for recording reminders."],
      },
      ja: {
        title: "API キーと Mac の録音設定を見つけやすく",
        changes: ["不足している API キーのお知らせをアカウントのアイコンのすぐ上に移しました。「設定 → 概要」の音声入力から OpenAI API キーを追加でき、Mac のアクセス権のカードで録音のリマインダーを切り替えられます。"],
      },
      "zh-CN": {
        title: "更方便地设置 API 密钥和 Mac 录音提醒",
        changes: ["缺少 API 密钥时，提醒会显示在账户头像正上方。在“设置 → 概览”中，可从语音输入设置直接添加 OpenAI 密钥，并在 Mac 权限卡片中开关录音提醒。"],
      },
    },
  },
  {
    id: "2026-12-02-built-in-clis-read-as-installed",
    kind: "app",
    date: "2026-12-02",
    copy: {
      en: {
        title: "Built-in CLIs show as installed, and Codex Ada updates again",
        changes: [
          "Settings → CLI now shows Codex, Lark and Google Workspace as installed on every agent computer, because every agent computer has them built in. Before, they showed as not installed unless someone had installed them again.",
          "Updating Codex Ada in the Talent pool no longer stops with \"not installed in this agent computer yet\", and no longer downloads Codex again when an owner presses it.",
        ],
      },
      ja: {
        title: "組み込みの CLI がインストール済みと表示され、Codex Ada を再び更新できるように",
        changes: [
          "設定 → CLI で、Codex、Lark、Google Workspace がすべてのエージェントコンピューターでインストール済みと表示されるようになりました。どのエージェントコンピューターにも最初から組み込まれているためです。これまでは、改めてインストールしない限り未インストールと表示されていました。",
          "タレントプールで Codex Ada を更新しても、「このエージェントコンピューターにはまだインストールされていません」で止まらなくなり、オーナーが押したときに Codex を再ダウンロードすることもなくなりました。",
        ],
      },
      "zh-CN": {
        title: "内置 CLI 显示为已安装，Codex Ada 可以再次更新",
        changes: [
          "设置 → CLI 现在会在每台智能体电脑上把 Codex、Lark 和 Google Workspace 显示为已安装，因为每台智能体电脑都内置了它们。此前，除非有人重新安装过，它们都显示为未安装。",
          "在人才库中更新 Codex Ada 时，不会再因“尚未在这台智能体电脑上安装”而停止，所有者点击时也不会再重新下载 Codex。",
        ],
      },
    },
  },
  {
    id: "2026-12-02-coding-run-live-steps",
    kind: "app",
    date: "2026-12-02",
    copy: {
      en: {
        title: "A clearer view of Codex and Claude Code at work",
        changes: [
          "The card that follows a coding run in chat is rebuilt. Its header counts the time (\"Working for 2m 31s\"), what the tool writes reads as text, and each step is one line that says what happened.",
          "Several steps in a row are summed up in one line, such as \"Ran 2 commands · Changed 1 file\". Select it to see each step. A failed command is marked, and opening it shows the full command and its exit code.",
          "While the run works you see the step it is on. When it is done the card folds to one line with how long it took and what it came to. A failed run stays open.",
          "Codex runs appear in this card on agent computer 0.341.0 and later. On an earlier version, Claude Code runs keep showing their steps without the detail.",
        ],
      },
      ja: {
        title: "Codex と Claude Code の作業がより分かりやすく",
        changes: [
          "チャットでコーディングの実行を追うカードを作り直しました。見出しに経過時間（「作業中（2分31秒）」）を表示し、ツールが書いた文章はそのまま読め、各ステップは何が起きたかを 1 行で示します。",
          "連続する複数のステップは「コマンドを 2 件実行 · ファイルを 1 件変更」のように 1 行にまとめます。選択すると各ステップを確認できます。失敗したコマンドには印が付き、開くとコマンド全体と終了コードが表示されます。",
          "実行中は、いま進めているステップが表示されます。完了すると、かかった時間と結果をまとめた 1 行に折りたたまれます。失敗した実行は開いたままになります。",
          "Codex の実行は、エージェントコンピューター 0.341.0 以降でこのカードに表示されます。それより前のバージョンでは、Claude Code の実行は内容なしのステップ表示のままです。",
        ],
      },
      "zh-CN": {
        title: "更清楚地查看 Codex 和 Claude Code 的工作过程",
        changes: [
          "聊天中跟踪编码运行的卡片已重新设计。标题会显示已用时间（“工作中，已用 2分31秒”），工具写下的内容以文字显示，每个步骤用一行说明发生了什么。",
          "连续的多个步骤会合并为一行，例如“运行了 2 条命令 · 修改了 1 个文件”，选择它即可查看每个步骤。失败的命令会被标出，展开后显示完整命令和退出码。",
          "运行期间会显示当前所在的步骤。运行结束后，卡片折叠为一行，说明用时和结果。失败的运行会保持展开。",
          "Codex 的运行在智能体电脑 0.341.0 及以上版本显示在这张卡片中。在更早的版本上，Claude Code 的运行仍只显示不含具体内容的步骤。",
        ],
      },
    },
  },
  {
    id: "2026-12-02-coding-runs-start-in-the-background",
    kind: "app",
    date: "2026-12-02",
    copy: {
      en: {
        title: "Cody and Ada start coding runs in the background",
        changes: [
          "Claude Code Cody and Codex Ada now start a coding run in the background from the first try whenever it writes or changes something. Before, a run they expected to be short was started with a time limit of a few minutes, cut off before it wrote anything, and started over.",
          "A run that was cut off is no longer tried again the same way: they look at what it left and start the next one in the background.",
          "They tell Claude Code and Codex not to install test tools or download a browser to check a page. They check the page in their own browser.",
          "Claude Code Cody 1.10.0 and Codex Ada 1.4.0 carry this. To get it on an agent you already have, press Update on it in the Talent pool.",
        ],
      },
      ja: {
        title: "Cody と Ada がコーディングの実行を最初からバックグラウンドで開始",
        changes: [
          "Claude Code Cody と Codex Ada は、何かを書いたり変更したりするコーディングの実行を、最初からバックグラウンドで開始するようになりました。これまでは、短く済むと見込んだ実行を数分の制限時間付きで始め、何も書かないうちに打ち切られて、やり直すことがありました。",
          "打ち切られた実行を同じやり方で繰り返すこともなくなりました。残ったものを確認してから、次の実行をバックグラウンドで開始します。",
          "ページの確認のためにテストツールをインストールしたりブラウザをダウンロードしたりしないよう、Claude Code と Codex に伝えます。ページは自分のブラウザで確認します。",
          "Claude Code Cody 1.10.0 と Codex Ada 1.4.0 がこの変更を含みます。すでにいるエージェントに反映するには、タレントプールでそのエージェントの「更新」を押してください。",
        ],
      },
      "zh-CN": {
        title: "Cody 和 Ada 从一开始就在后台启动编码运行",
        changes: [
          "凡是要写入或改动内容的编码运行，Claude Code Cody 和 Codex Ada 现在从一开始就在后台启动。此前，它们会给预计很快完成的运行设几分钟的时间限制，结果还没写出任何内容就被中断，只能重来。",
          "被中断的运行不会再用同样的方式重试：它们会先查看留下了什么，再在后台启动下一次运行。",
          "它们会告诉 Claude Code 和 Codex 不要为了检查页面去安装测试工具或下载浏览器，页面由它们用自己的浏览器检查。",
          "Claude Code Cody 1.10.0 和 Codex Ada 1.4.0 包含这些变更。要让已有的智能体用上，请在人才库中点击它的“更新”。",
        ],
      },
    },
  },
  {
    id: "2026-12-01-chat-background-run-result",
    kind: "app",
    date: "2026-12-01",
    copy: {
      en: {
        title: "Background run results in chat",
        changes: ["When a background command ends, a status line above the agent’s reply shows the outcome and elapsed time when available. Open Details to see the command, exit code and output."],
      },
      ja: {
        title: "バックグラウンド実行の結果をチャットに表示",
        changes: ["バックグラウンドでコマンドが終了すると、エージェントの返信の上に実行結果と所要時間が表示されます。「詳細」を開くと、コマンド、終了コード、出力を確認できます。"],
      },
      "zh-CN": {
        title: "在聊天中查看后台运行结果",
        changes: ["后台命令结束后，智能体回复上方会显示运行结果，并在有记录时显示耗时。展开“详情”即可查看命令、退出码和输出。"],
      },
    },
  },
  {
    id: "2026-12-01-mac-meeting-prompts",
    kind: "app",
    date: "2026-12-01",
    copy: {
      en: {
        title: "Your Mac can remind you to record a meeting",
        changes: ["With a meeting-minutes agent installed, the new Mac app offers to record when another app, including a dictation app such as Typeless, uses the microphone for 10 seconds. After everyone knows, start recording from the card. A live waveform in the upper-left square responds to your microphone and Mac audio. Click the square to open the controls. You can open the agent’s chat, pause and resume both tracks, or stop to attach them to the draft. Turn reminders off in Settings → Overview or mute an individual app on its reminder."],
      },
      ja: {
        title: "Mac で会議の録音を始めるタイミングをお知らせ",
        changes: ["議事録を作成できるエージェントがいると、新しい Mac アプリでは、Typeless などの音声入力アプリを含むほかのアプリがマイクを10秒間使い続けたときに録音を提案します。参加者全員に伝えたうえでクリックすると録音が始まり、画面左上のアイコンにマイクや Mac の音に反応する波形が表示されます。クリックすると録音の操作が開き、一時停止・再開でき、停止すると2つの音声ファイルが下書きに添付されます。アイコンをクリックするとチャットが開きます。「設定 → 概要」で提案をオフにするか、提案が出たときにアプリごとにオフにできます。"],
      },
      "zh-CN": {
        title: "Mac 可以提醒你录制会议",
        changes: ["添加能整理会议纪要的智能体后，当其他应用（包括 Typeless 等语音输入应用）连续使用麦克风达 10 秒，新版 Mac 应用会询问是否录音。确认所有参会者知情后，点击即可开始。录音时，屏幕左上角的小方块会显示随麦克风和 Mac 声音变化的波形。点击方块即可展开控件，暂停、继续或停止录音。停止后，两条音轨会附加到聊天草稿中。点击头像即可打开智能体的聊天。可在“设置 → 概览”关闭提醒，也可在提示中忽略单个应用。"],
      },
    },
  },
  {
    id: "2026-12-01-mac-app-records-the-meeting-sound",
    kind: "app",
    date: "2026-12-01",
    copy: {
      en: {
        title: "The Mac app records online meetings, and you choose the microphone",
        changes: [
          "In the Mac app, recording a meeting now has two choices: In person and Online meeting. Online meeting records your microphone and everything the Mac plays, as two tracks, with no screen sharing, so it covers a meeting in any browser and in the Zoom or Teams app. macOS asks once whether Agent OS may record the sound the Mac plays.",
          "The recording setup has a microphone menu, in the Mac app and in a browser. Choose which microphone records, or leave it on the system default. If the chosen microphone is not connected when you start, the default records and the recording says so.",
          "Settings → Overview in the Mac app has a new card, Permissions on this Mac: the microphone and this Mac’s sound, each with its state, a button that has macOS ask, and a button that opens the right list in System Settings. When the Mac’s sound is not allowed, the recorder says so before it starts.",
          "To record one browser tab and nothing else, Details in the recording setup opens the same page in Chrome or Edge, already signed in.",
          "This needs a new copy of the Mac app. The update button inside the app does not bring it, because that button does not replace the app itself.",
        ],
      },
      ja: {
        title: "Mac アプリでオンライン会議を録音でき、マイクも選べるように",
        changes: [
          "Mac アプリで会議を録音するときの選択肢は、「対面」と「オンライン会議」の 2 つです。「オンライン会議」は、マイクと Mac で再生されるすべての音を、画面共有なしで 2 つのトラックとして録音します。ブラウザで開いた会議にも、Zoom や Teams のアプリの会議にも使えます。macOS が一度だけ、Agent OS が Mac の音を録音してよいかを尋ねます。",
          "録音の設定にマイクのメニューを追加しました。Mac アプリでもブラウザでも使えます。録音に使うマイクを選ぶか、システムの既定のままにできます。選んだマイクが録音の開始時に接続されていない場合は、既定のマイクで録音し、そのことを表示します。",
          "Mac アプリの「設定 → 概要」に「この Mac での許可」カードを追加しました。マイクと「この Mac の音」のそれぞれについて、現在の状態、macOS に確認を出すボタン、システム設定の該当する一覧を開くボタンがあります。この Mac の音が許可されていない場合、録音は始める前にそれを知らせます。",
          "ブラウザのタブ 1 つだけを録音したい場合は、録音の設定の「詳細」から、同じページを Chrome または Edge でサインイン済みの状態で開けます。",
          "新しい Mac アプリが必要です。アプリ内の更新ボタンはアプリ本体を入れ替えないため、この変更は届きません。",
        ],
      },
      "zh-CN": {
        title: "Mac 应用可以录制线上会议，并可选择麦克风",
        changes: [
          "在 Mac 应用中录制会议时，现在有两个选项：“面对面”和“线上会议”。“线上会议”会把你的麦克风和 Mac 播放的所有声音录成两条音轨，无需共享屏幕，浏览器中的会议和 Zoom、Teams 应用中的会议都适用。macOS 会询问一次是否允许 Agent OS 录制 Mac 的声音。",
          "录音设置中新增了麦克风菜单，在 Mac 应用和浏览器中都可以使用。可以选择用哪个麦克风录音，也可以保持系统默认。如果开始录音时所选的麦克风没有连接，会改用默认麦克风录音，并在录音中说明。",
          "Mac 应用的“设置 → 概览”新增“这台 Mac 上的权限”卡片：麦克风和“这台 Mac 的声音”各自显示当前状态，并提供让 macOS 发出询问的按钮，以及打开系统设置中对应列表的按钮。如果这台 Mac 的声音未被允许，录音会在开始前说明。",
          "只想录制一个浏览器标签页时，可以从录音设置的“详情”中在 Chrome 或 Edge 里打开同一页面，并且已经登录。",
          "这需要新的 Mac 应用。应用内的更新按钮不会替换应用本身，所以不会带来这项变更。",
        ],
      },
    },
  },
  {
    id: "2026-12-01-files-card-one-width",
    kind: "app",
    date: "2026-12-01",
    copy: {
      en: {
        title: "The Files card keeps its width when you switch tabs",
        changes: [
          "In the Mac app, the card beside a chat with an agent that has a Browser or Terminal tab is now as wide on its Files tab as on those two, and can be dragged just as wide. Switching between Files, Browser and Terminal no longer makes the card narrower or wider.",
        ],
      },
      ja: {
        title: "タブを切り替えてもファイルカードの幅が変わらないように",
        changes: [
          "Mac アプリで、ブラウザやターミナルのタブがあるエージェントとのチャットでは、横のカードがファイルタブでもその 2 つと同じ幅になり、同じ幅までドラッグで広げられるようになりました。ファイル、ブラウザ、ターミナルを切り替えても、カードが狭くなったり広くなったりしません。",
        ],
      },
      "zh-CN": {
        title: "切换标签时文件卡片保持宽度",
        changes: [
          "在 Mac 应用中，与带有浏览器或终端标签的智能体聊天时，旁边的卡片在文件标签下也与这两个标签一样宽，并且可以拖到同样的宽度。在文件、浏览器和终端之间切换时，卡片不再变窄或变宽。",
        ],
      },
    },
  },
  {
    id: "2026-12-01-first-project",
    kind: "app",
    date: "2026-12-01",
    copy: {
      en: {
        title: "Starting your first project",
        changes: ["On the empty Projects page, choose an example to put an editable request in the Project Manager chat, describe your own idea, or create a blank project."],
      },
      ja: {
        title: "最初のプロジェクトを始めやすく",
        changes: ["プロジェクトがまだないときは、例を選ぶとプロジェクトマネージャーへの依頼文が入り、編集してから送れます。自分の言葉で相談したり、空のプロジェクトを作ったりすることもできます。"],
      },
      "zh-CN": {
        title: "开始第一个项目",
        changes: ["项目列表为空时，选择示例即可在项目经理的聊天框中填入请求，编辑后再发送。也可以直接输入想法，或创建空白项目。"],
      },
    },
  },
  {
    id: "2026-12-01-mac-app-microphone",
    kind: "app",
    date: "2026-12-01",
    copy: {
      en: {
        title: "The Mac app can use the microphone",
        changes: [
          "In the Mac app, recording a meeting in person and dictating a message can now use the microphone. macOS asks once whether Agent OS may use it. Before, the Mac app could not be given the microphone at all.",
          "This needs a new copy of the Mac app. The update button inside the app does not bring it, because that button does not replace the app itself.",
          "When the microphone is refused in the Mac app, the message now says where to allow it: System Settings → Privacy & Security → Microphone.",
        ],
      },
      ja: {
        title: "Mac アプリでマイクが使えるように",
        changes: [
          "Mac アプリで、対面の会議の録音とメッセージの音声入力にマイクを使えるようになりました。macOS が一度だけ、Agent OS にマイクの使用を許可するかを尋ねます。これまで Mac アプリにはマイクを許可する方法がありませんでした。",
          "新しい Mac アプリが必要です。アプリ内の更新ボタンはアプリ本体を入れ替えないため、この変更は届きません。",
          "Mac アプリでマイクが拒否されたときのメッセージが、許可する場所を案内するようになりました。「システム設定 → プライバシーとセキュリティ → マイク」です。",
        ],
      },
      "zh-CN": {
        title: "Mac 应用可以使用麦克风了",
        changes: [
          "在 Mac 应用中，录制面对面的会议和口述消息现在可以使用麦克风。macOS 会询问一次是否允许 Agent OS 使用麦克风。以前 Mac 应用根本无法获得麦克风权限。",
          "这需要新的 Mac 应用。应用内的更新按钮不会替换应用本身，所以不会带来这项变更。",
          "在 Mac 应用中麦克风被拒绝时，提示信息现在会说明在哪里允许：“系统设置 → 隐私与安全性 → 麦克风”。",
        ],
      },
    },
  },
  {
    id: "2026-12-01-key-buttons-open-the-missing-key",
    kind: "app",
    date: "2026-12-01",
    copy: {
      en: {
        title: "The key buttons open Keychain on the missing key",
        changes: [
          "The key button above a chat now opens Settings → Keychain on the key that agent is missing. It used to open on the first key any agent was missing, which could be a different one.",
          "In the Mac app, the key button above a chat and the key in the icon rail now open Keychain for a key such as ElevenLabs. They used to open the model setup screen, which has no place for it. While a model is all that is missing, they still open that screen, where you can also choose your ChatGPT plan.",
        ],
      },
      ja: {
        title: "鍵のボタンが、足りないキーの位置でキーチェーンを開くように",
        changes: [
          "チャットの上の鍵のボタンは、そのエージェントに足りないキーの位置で「設定 → キーチェーン」を開くようになりました。これまでは、いずれかのエージェントに足りない最初のキーが開き、別のキーになることがありました。",
          "Mac アプリで、チャットの上の鍵のボタンとアイコンバーの鍵は、ElevenLabs などのキーが足りないときにキーチェーンを開くようになりました。これまではモデルの設定画面が開き、そこでは追加できませんでした。足りないのがモデルだけの間は、これまでどおりモデルの設定画面が開き、ChatGPT プランもそこで選べます。",
        ],
      },
      "zh-CN": {
        title: "钥匙按钮会打开钥匙串并定位到缺少的密钥",
        changes: [
          "聊天上方的钥匙按钮现在会打开“设置 → 钥匙串”，并定位到该智能体缺少的密钥。以前打开的是任意智能体缺少的第一个密钥，可能不是同一个。",
          "在 Mac 应用中，缺少 ElevenLabs 等密钥时，聊天上方的钥匙按钮和图标栏里的钥匙现在会打开钥匙串。以前打开的是模型设置画面，那里无法添加这类密钥。只缺少模型时，仍会打开模型设置画面，也可以在那里选择 ChatGPT 套餐。",
        ],
      },
    },
  },
  {
    id: "2026-12-01-watch-an-agent-browse",
    kind: "app",
    date: "2026-12-01",
    copy: {
      en: {
        title: "The Browser tab in the Mac app shows the agent browsing, live",
        changes: [
          "For an agent that browses, the Browser tab beside a chat now shows the agent's own browser while it works in this chat: the page it has open, live. The tab comes to the front by itself when the agent starts using its browser.",
          "Take control lets you click and type in the agent's browser yourself, for a sign-in or a step it can't do. The agent waits until you press Hand back. Take control also opens the agent's browser when it is closed, on a server an agent is running if there is one.",
          "The picture is as sharp as your screen. In the Mac app the agent's browser draws at double density, and the live view is sent at the size it is shown. The Take control window that opens from a chat card is sharper too, and neither ends after 15 minutes.",
          "The page fills the card: while the tab shows, the agent's page becomes as tall as the card, at the same width, so the text stays the size it was and you see more of the page.",
          "The tab no longer holds a second browser of your own. A link to localhost in a chat, and the last button of the tab, open the page in your Mac's own browser, where a server an agent runs answers at the same address.",
          "Typing localhost and a port in the agent's address bar opens it over http.",
          "The Terminal tab now shows only for agents that run a coding tool: Claude Code Cody and Codex Ada.",
          "Because you can watch the browser, agents no longer post a screenshot after every step in the Mac app: only the result, or when you ask. Browser Ben 1.19.0 carries this for his own instructions.",
        ],
      },
      ja: {
        title: "Mac アプリの「ブラウザ」タブが、エージェント自身のブラウザのライブ表示になりました",
        changes: [
          "ブラウザを使うエージェントとのチャットでは、「ブラウザ」タブに、エージェント自身のブラウザが表示されます。このチャットで開いているページを、作業している様子のままライブで見られます。エージェントがブラウザを使い始めると、タブは自動で前面に表示されます。",
          "「操作する」を押すと、エージェントのブラウザを自分でクリック・入力できます。サインインや、エージェントにはできない手順のためのものです。「返す」を押すまでエージェントは待ちます。ブラウザが閉じているときは「操作する」で開き、エージェントが動かしているサーバーがあればそのページから始まります。",
          "表示は画面と同じ精細さです。Mac アプリではエージェントのブラウザが 2 倍の密度で描画され、ライブ表示は表示サイズに合わせて送られます。チャットのカードから開く「操作する」ウィンドウも鮮明になり、どちらも 15 分で終了しなくなりました。",
          "ページはカードいっぱいに表示されます。タブを表示している間、エージェントのページは幅をそのままに、カードと同じ高さになります。文字の大きさは変わらず、ページのより多くの部分が見えます。",
          "タブの中に、自分用のもう一つのブラウザはなくなりました。チャット内の localhost へのリンクと、タブの最後のボタンは、Mac のブラウザでページを開きます。エージェントが動かしているサーバーは、そこでも同じアドレスで応答します。",
          "エージェントのアドレスバーに localhost とポートを入力すると、http で開きます。",
          "「ターミナル」タブは、コーディングツールを動かすエージェント（Claude Code Cody と Codex Ada）のチャットにだけ表示されるようになりました。",
          "ブラウザを見られるようになったため、Mac アプリではエージェントが操作のたびにスクリーンショットを投稿しなくなりました。投稿するのは結果か、頼まれたときだけです。Browser Ben 1.19.0 の指示にもこの変更が含まれます。",
        ],
      },
      "zh-CN": {
        title: "Mac 应用的“浏览器”标签页现在实时显示智能体自己的浏览器",
        changes: [
          "与会使用浏览器的智能体聊天时，“浏览器”标签页现在显示智能体自己的浏览器：它在这个对话中打开的页面，实时呈现。智能体开始使用浏览器时，标签页会自动切换到前面。",
          "点击“接管操作”后，你可以亲自在智能体的浏览器中点击和输入，用于登录或它无法完成的步骤。在你点击“交还”之前，智能体会等待。浏览器关闭时，“接管操作”也会把它打开；如果有智能体正在运行的服务器，会从那个页面开始。",
          "画面与你的屏幕一样清晰。在 Mac 应用中，智能体的浏览器以两倍密度绘制，实时画面按显示大小传送。从聊天卡片打开的“接管操作”窗口也更清晰，两者都不再在 15 分钟后结束。",
          "页面会填满卡片：标签页显示期间，智能体的页面宽度不变，高度与卡片一致，文字大小不变，可以看到更多内容。",
          "标签页里不再有另一个属于你自己的浏览器。聊天中指向 localhost 的链接，以及标签页的最后一个按钮，会在 Mac 自己的浏览器中打开页面；智能体运行的服务器在那里用相同的地址响应。",
          "在智能体的地址栏输入 localhost 和端口，会用 http 打开。",
          "“终端”标签页现在只在运行编码工具的智能体（Claude Code Cody 和 Codex Ada）的对话中显示。",
          "因为你可以直接观看浏览器，在 Mac 应用中智能体不再每一步都发送截图：只发送结果，或在你要求时发送。Browser Ben 1.19.0 的指令也包含这项变更。",
        ],
      },
    },
  },
  {
    id: "2026-12-01-cody-and-ada-check-in-a-browser",
    kind: "app",
    date: "2026-12-01",
    copy: {
      en: {
        title: "Cody and Ada check what they build in a browser",
        changes: [
          "Claude Code Cody and Codex Ada now have a browser of their own, the same kind Browser Ben uses. When they build a page or a web app, they open it, try it, and show you a screenshot before they report.",
          "A web server they start keeps running after their coding run ends. In the Mac app, the link they give you works on your Mac too.",
          "Update Cody and Ada from the Talent pool to get this.",
        ],
      },
      ja: {
        title: "Cody と Ada が作ったものをブラウザで確認",
        changes: [
          "Claude Code Cody と Codex Ada が、Browser Ben と同じ種類の専用ブラウザを使えるようになりました。ページや Web アプリを作ると、報告の前に自分で開いて操作を確かめ、スクリーンショットを表示します。",
          "起動した Web サーバーは、コーディングの実行が終わった後も動き続けます。Mac アプリでは、伝えられたリンクは Mac でもそのまま開けます。",
          "利用するには、人材プールで Cody と Ada を更新してください。",
        ],
      },
      "zh-CN": {
        title: "Cody 和 Ada 会在浏览器中检查自己构建的成果",
        changes: [
          "Claude Code Cody 和 Codex Ada 现在拥有自己的浏览器，与 Browser Ben 使用的是同一种。构建页面或 Web 应用后，它们会在汇报前自行打开、试用，并向你展示截图。",
          "它们启动的 Web 服务器在编码运行结束后仍会继续运行。在 Mac 应用中，它们给出的链接在你的 Mac 上也能打开。",
          "请在人才库中更新 Cody 和 Ada 以使用此功能。",
        ],
      },
    },
  },
  {
    id: "2026-12-01-compact-hq-activity-badge",
    kind: "app",
    date: "2026-12-01",
    copy: {
      en: { title: "Shorter HQ activity badge", changes: ["The HQ chart now shows a compact count such as “1 working”. Select it to see the agents’ names."] },
      ja: { title: "HQ の稼働表示を短くしました", changes: ["HQ の組織図では、作業中のエージェント数を「作業中 1体」のように表示します。押すと名前を確認できます。"] },
      "zh-CN": { title: "HQ 的工作状态标签更简洁", changes: ["HQ 组织图现在用“工作中 1 个”这样的简短标签显示正在工作的智能体数量。点击即可查看名称。"] },
    },
  },
  {
    id: "2026-12-01-hq-and-computer-activity",
    kind: "app",
    date: "2026-12-01",
    copy: {
      en: {
        title: "See who’s working and what an update would interrupt",
        changes: [
          "The HQ chart counts the working agents visible to you. Select the count to see their names.",
          "When a cloud agent computer update is available, Settings shows how many runs are in progress across the computer. If runs are still active when you confirm, you can cancel or stop them and update.",
        ],
      },
      ja: {
        title: "作業中のエージェントと更新で中断される実行を確認",
        changes: [
          "HQ の組織図に、あなたが表示できるエージェントのうち何体が作業中かを表示します。件数を選択すると名前を確認できます。",
          "クラウドのエージェントコンピューターを更新できるとき、設定にコンピューター全体の実行中の件数が表示されます。更新の確認時にまだ実行中なら、キャンセルするか、実行を停止して更新するかを選べます。",
        ],
      },
      "zh-CN": {
        title: "查看哪些智能体正在工作，以及更新会中断多少项任务",
        changes: [
          "HQ 组织图会显示你可以查看的智能体中有多少个正在工作。选择数量即可查看它们的名称。",
          "云端智能体电脑有可用更新时，设置会显示整台电脑上正在运行的任务数。如果确认更新时仍有任务在运行，你可以取消，也可以停止运行并更新。",
        ],
      },
    },
  },
  {
    id: "2026-12-01-cody-fuller-tasks",
    kind: "app",
    date: "2026-12-01",
    copy: {
      en: {
        title: "Claude Code Cody hands over fuller tasks and checks how each run ended",
        changes: [
          "Claude Code Cody now writes each task for Claude Code with what done means, a check Claude Code can run by itself, and to stop and say so instead of guessing.",
          "Before Cody trusts a reply it checks how the run ended, so a refused action or a failed run no longer passes as done. When Claude Code stops because it needs something, Cody answers from the conversation or asks you, and does not start the same task again.",
          "A follow-up continues the same Claude Code session, and a long task no longer breaks on quotes in the command.",
          "Claude Code Cody 1.8.0 carries this. An agent whose instructions you have not edited updates by itself; an edited one is offered the update in Talent.",
        ],
      },
      ja: {
        title: "Claude Code Cody がより詳しいタスクを渡し、各実行の終わり方を確認",
        changes: [
          "Claude Code Cody は、Claude Code に渡すタスクに、何をもって完了とするか、Claude Code が自分で実行できる確認方法、推測で進めず止まって報告することを書くようになりました。",
          "Cody は返答を信じる前に実行の終わり方を確認します。拒否された操作や失敗した実行が完了として通ることはなくなりました。Claude Code が何かを必要として止まったときは、Cody が会話の内容から答えるか、あなたに尋ねます。同じタスクをそのままやり直すことはありません。",
          "追加の依頼は同じ Claude Code セッションで続けます。長いタスクがコマンド内の引用符で壊れることもなくなりました。",
          "Claude Code Cody 1.8.0 がこの変更を含みます。指示を編集していないエージェントは自動で更新され、編集済みのエージェントには Talent に更新が表示されます。",
        ],
      },
      "zh-CN": {
        title: "Claude Code Cody 交出更完整的任务，并确认每次运行是怎么结束的",
        changes: [
          "Claude Code Cody 现在会在交给 Claude Code 的任务里写明怎样才算完成、Claude Code 自己能运行的检查方法，以及遇到不确定时停下来说明而不是猜。",
          "Cody 在相信回复之前会先确认运行是怎么结束的，被拒绝的操作或失败的运行不会再被当成已完成。Claude Code 因为缺少某样东西而停下时，Cody 会根据对话内容回答或者询问你，不会把同一个任务原样再跑一遍。",
          "后续要求会接着同一个 Claude Code 会话进行，较长的任务也不会再因为命令里的引号而出错。",
          "Claude Code Cody 1.8.0 包含这些变更。未编辑过指令的智能体会自动更新；编辑过的会在 Talent 中显示可用更新。",
        ],
      },
    },
  },
  {
    id: "2026-12-01-claude-code-live-activity",
    kind: "app",
    date: "2026-12-01",
    copy: {
      en: { title: "Live Claude Code activity", changes: ["Expand the Claude Code row under Cody’s reply to follow its work. The same row shows the outcome, duration and run details when the session ends. Requires agent computer 0.337.0 or later."] },
      ja: { title: "Claude Code の作業状況をライブ表示", changes: ["Cody の返信の下にある Claude Code の行を開くと、作業の進み具合を確認できます。終了後は同じ行に結果と所要時間、実行の詳細が表示されます。エージェントコンピューター 0.337.0 以降で利用できます。"] },
      "zh-CN": { title: "实时查看 Claude Code 工作进度", changes: ["展开 Cody 回复下方的 Claude Code 行即可实时查看工作进度。会话结束后，同一行会显示结果、用时和运行详情。需要智能体电脑 0.337.0 或更高版本。"] },
    },
  },
  {
    id: "2026-12-01-chat-waiting-for-coding-session",
    kind: "app",
    date: "2026-12-01",
    copy: {
      en: {
        title: "Waiting for a coding session",
        changes: ["With agent computer 0.336.0 or later, the conversation row and the agent in the sidebar show when Claude Code or Codex is still running. You can send another message while you wait."],
      },
      ja: {
        title: "コーディングセッションの完了待ちを表示",
        changes: ["エージェントコンピューター 0.336.0 以降では、エージェントが Claude Code や Codex の完了を待っていることが会話一覧とサイドバーのエージェント名の下に表示されます。待っている間もメッセージを送れます。"],
      },
      "zh-CN": {
        title: "聊天中显示编程会话的等待状态",
        changes: ["使用 0.336.0 或更高版本的智能体电脑时，会话列表和侧栏中的智能体会显示正在等待 Claude Code 或 Codex 完成。等待期间也可以发送消息。"],
      },
    },
  },
  {
    id: "2026-11-30-mac-app-browser-and-terminal",
    kind: "app",
    date: "2026-11-30",
    copy: {
      en: {
        title: "A browser and a terminal in the Mac app",
        changes: [
          "The Files card beside a chat has a Browser tab. When an agent starts a web server, its page opens there: a real browser page with an address bar, Back, Forward and Reload. A link to localhost in a chat opens there too.",
          "The same address works in any browser on your Mac: localhost and the port the agent used.",
          "The same card has a Terminal tab (or press Control-`): a shell in that agent's own part of the agent computer, in the folder the agent works in, with the agent's tools signed in. Switching to another tab leaves the shell running.",
        ],
      },
      ja: {
        title: "Mac アプリにブラウザとターミナルを追加",
        changes: [
          "チャット横の「ファイル」カードに「ブラウザ」タブが加わりました。エージェントが Web サーバーを起動すると、そのページがここに表示されます。アドレスバーと「戻る」「進む」「再読み込み」を備えた、実際のブラウザーページです。チャット内の localhost へのリンクもここで開きます。",
          "同じアドレスは Mac のどのブラウザーでも使えます。localhost と、エージェントが使ったポートです。",
          "同じカードに「ターミナル」タブもあります（Control-` でも開けます）。エージェントコンピューター内のそのエージェント専用の領域で動くシェルで、エージェントが作業するフォルダーから始まり、エージェントのツールはサインイン済みのまま使えます。別のタブに切り替えてもシェルは動き続けます。",
        ],
      },
      "zh-CN": {
        title: "Mac 应用新增浏览器和终端",
        changes: [
          "聊天旁的“文件”卡片新增了“浏览器”标签页。智能体启动 Web 服务器后，页面会在这里打开：这是一个真正的浏览器页面，带有地址栏以及后退、前进和重新加载。聊天中指向 localhost 的链接也会在这里打开。",
          "同一个地址可以在 Mac 上的任何浏览器中使用：localhost 加上智能体使用的端口。",
          "同一张卡片还有“终端”标签页（也可以按 Control-`）：它是在智能体电脑里该智能体自己的区域运行的 Shell，从智能体工作的文件夹开始，智能体的工具保持已登录状态。切换到其他标签页后 Shell 会继续运行。",
        ],
      },
    },
  },
  {
    id: "2026-11-30-coding-cli-usage-version",
    kind: "app",
    date: "2026-11-30",
    copy: {
      en: {
        title: "Usage and version in the coding model picker",
        changes: [
          "Open Usage and version beside Model in a Claude Code or Codex chat to see plan usage and the installed CLI version. An amber dot on the picker and tab signals an available update. An owner or admin can update the CLI there. Inline Claude Code usage needs agent computer 0.334.0 or later.",
        ],
      },
      ja: {
        title: "モデル選択画面で使用量とバージョンを確認",
        changes: [
          "Claude Code または Codex のチャットで「モデル」の隣の「使用量とバージョン」を開くと、プランの使用量と CLI のバージョンを確認できます。新しいバージョンがあると、モデル選択ボタンとタブにオレンジ色の点が付きます。オーナーと管理者はその場で CLI を更新できます。Claude Code の使用量を表示するには、エージェントコンピューター 0.334.0 以降が必要です。",
        ],
      },
      "zh-CN": {
        title: "在编程模型选择器中查看用量和版本",
        changes: [
          "在 Claude Code 或 Codex 聊天中打开「模型」旁的「用量和版本」，即可查看套餐用量和已安装的 CLI 版本。有新版本时，选择器和标签页上会出现一个橙色圆点。所有者或管理员可以直接更新 CLI。在此查看 Claude Code 用量需要智能体电脑 0.334.0 或更高版本。",
        ],
      },
    },
  },
  {
    id: "2026-11-30-chat-scrollbar-hides",
    kind: "app",
    date: "2026-11-30",
    copy: {
      en: {
        title: "The chat scrollbar shows only while you scroll",
        changes: [
          "In a chat and on an agent's page, the scrollbar appears while you scroll and hides a second after you stop, also on a Mac with a mouse and in the Mac app. Point at the right edge to bring it back and drag it.",
        ],
      },
      ja: {
        title: "チャットのスクロールバーはスクロール中だけ表示",
        changes: [
          "チャットとエージェントのページでは、スクロールバーはスクロール中に表示され、止めて 1 秒ほどで消えます。マウスをつないだ Mac や Mac アプリでも同じです。右端にポインターを合わせると再び表示され、ドラッグできます。",
        ],
      },
      "zh-CN": {
        title: "聊天滚动条仅在滚动时显示",
        changes: [
          "在聊天和智能体页面中，滚动条会在滚动时出现，停止约 1 秒后消失；连接鼠标的 Mac 和 Mac 应用中也是如此。将指针移到右边缘即可重新显示并拖动。",
        ],
      },
    },
  },
  {
    id: "2026-11-30-sidebar-without-lines",
    kind: "app",
    date: "2026-11-30",
    copy: {
      en: {
        title: "A cleaner sidebar on the web",
        changes: [
          "The sidebar and the page header no longer have lines between them. The sidebar's tint marks its edge, and a thin line separates the icons from the list.",
          "The agent computer's name sits at the top of the sidebar, level with the page title. Your avatar sits at the bottom of the icons, on the same teal-to-blue gradient as the Send button, and stays there when the sidebar is closed.",
          "In HQ, the selected tab shows its name and agent names use the whole row. Empty Groups and Project chats each offer a first step.",
          "The scrollbar beside a chat is slimmer in Chrome and Safari. Drag the sidebar edge to resize it: the grip shows when you point at it.",
        ],
      },
      ja: {
        title: "Web 版のサイドバーをすっきり",
        changes: [
          "サイドバーとページ上部の間の線をなくしました。サイドバーは背景色で区別され、アイコンと一覧の間には細い区切り線が入ります。",
          "エージェントコンピューター名はサイドバーの上端に、ページのタイトルと同じ高さで表示されます。アバターはアイコン列の下に、送信ボタンと同じ青緑から青のグラデーションで表示され、サイドバーを閉じても残ります。",
          "エージェント本部では、選択中のタブに名前が表示され、エージェント名は行いっぱいに表示されます。グループやプロジェクトの会話がまだないときは、最初の操作を案内します。",
          "Chrome と Safari では、チャット横のスクロールバーが細くなりました。サイドバーの端をドラッグすると幅を変えられます。つまみはポインターを合わせると表示されます。",
        ],
      },
      "zh-CN": {
        title: "网页版侧栏更简洁",
        changes: [
          "侧栏与页面顶部之间不再有分隔线。侧栏以底色区分，图标与列表之间有一条细分隔线。",
          "智能体电脑名称位于侧栏顶部，与页面标题对齐。你的头像位于图标列底部，采用与发送按钮相同的青绿到蓝色渐变，收起侧栏后也会保留。",
          "在智能体总部，当前标签页会显示名称，智能体名称可用满整行。还没有群组或项目对话时，会提示第一步操作。",
          "在 Chrome 和 Safari 中，聊天区旁的滚动条更细。拖动侧栏边缘可调整宽度，指针移到边缘时会显示拖动条。",
        ],
      },
    },
  },
  {
    id: "2026-11-30-mac-app-window-bar",
    kind: "app",
    date: "2026-11-30",
    copy: {
      en: {
        title: "Back, Forward and Reload in the Mac app window",
        changes: [
          "The Mac app window no longer has a title bar. The app runs to the top edge of the window, and Back, Forward and Reload (⌘[, ⌘] and ⌘R) sit beside the window buttons.",
          "A thin line separates the navigation icons from the workspace list in the expanded sidebar. The HQ search field lines up with Inbox. Drag the sidebar edge to resize it.",
          "The selected HQ tab shows its name. Agent names use the full row until you hover or focus it to open settings.",
          "When Groups is empty, choose “Create group” below the hint. When Projects has no chats yet, choose “Browse projects” to open the project list.",
          "Click the computer name at the top for computer settings, or your avatar at the bottom left for account settings. Your initials appear on the same teal-to-blue gradient as the Send button.",
          "The scrollbar beside a chat is slimmer. You can also grab it just to either side of the visible bar.",
        ],
      },
      ja: {
        title: "Mac アプリのウィンドウに「戻る」「進む」「再読み込み」ボタン",
        changes: [
          "Mac アプリのウィンドウからタイトルバーがなくなりました。アプリがウィンドウの上端まで広がり、ウィンドウのボタンの横に「戻る」「進む」「再読み込み」（⌘[、⌘]、⌘R）が並びます。",
          "サイドバーを広げると、ナビゲーションアイコンとワークスペースの一覧の間に細い区切り線が表示されます。エージェント本部の検索欄と受信箱のアイコンが同じ高さに並びます。右端をドラッグすると幅を調整できます。",
          "エージェント本部では、選択中のタブに名前が表示されます。エージェント名は行の右端まで表示され、行にポインターやキーボードのフォーカスを合わせると設定ボタンが現れます。",
          "グループがまだないときは、案内文の下の「グループを作成」から始められます。プロジェクトの会話がまだないときは、「プロジェクト一覧へ」から一覧を開けます。",
          "上部のコンピューター名からコンピューター設定を、左下のアバターからアカウント設定を開けます。イニシャルの背景には、送信ボタンと同じ青緑から青のグラデーションを使っています。",
          "チャット横のスクロールバーが細くなりました。バーのすぐ左右からもドラッグできます。",
        ],
      },
      "zh-CN": {
        title: "Mac 应用窗口新增后退、前进和重新加载按钮",
        changes: [
          "Mac 应用的窗口不再有标题栏。应用内容延伸到窗口顶部，后退、前进和重新加载按钮（⌘[、⌘]、⌘R）位于窗口按钮旁边。",
          "展开侧栏时，导航图标和工作区列表之间会显示一条细分隔线。智能体总部的搜索框与收件箱图标水平对齐。拖动侧栏右边缘即可调整宽度。",
          "智能体总部会显示当前标签页的名称。智能体名称可以用满整行，鼠标悬停或键盘焦点移入时会显示设置按钮。",
          "还没有群组时，点击提示下方的“创建群组”即可开始。还没有项目对话时，点击“浏览项目”即可打开项目列表。",
          "点击顶部的电脑名称可打开电脑设置，点击左下角的头像可打开账户设置。姓名首字母头像采用与发送按钮相同的青绿到蓝色渐变背景。",
          "聊天区旁的滚动条更细，也可以从紧贴滚动条两侧的位置拖动。",
        ],
      },
    },
  },
  {
    id: "2026-11-30-mac-app-force-quit",
    kind: "app",
    date: "2026-11-30",
    copy: {
      en: {
        title: "The Mac app opens again after a force quit or a crash",
        changes: [
          "If the Mac app is force-quit or crashes, Agent OS now stops with it, in order, and the next launch starts as usual. Before, it kept running out of sight, and the app could not be opened again until the Mac was restarted.",
        ],
      },
      ja: {
        title: "Mac アプリが強制終了やクラッシュのあとも開けるように",
        changes: [
          "Mac アプリが強制終了されたりクラッシュしたりすると、Agent OS もいっしょに順序どおり停止し、次回は通常どおり起動します。これまでは見えないところで動き続け、Mac を再起動するまでアプリを開けませんでした。",
        ],
      },
      "zh-CN": {
        title: "Mac 应用在强制退出或崩溃后可以再次打开",
        changes: [
          "Mac 应用被强制退出或崩溃时，Agent OS 会随之按顺序停止，下次启动与平时一样。此前它会在看不见的地方继续运行，在重启 Mac 之前无法再次打开应用。",
        ],
      },
    },
  },
  {
    id: "2026-11-29-mac-app-cut-off",
    kind: "app",
    date: "2026-11-29",
    copy: {
      en: {
        title: "The Mac app keeps its data when it is cut off",
        changes: [
          "If the Mac app is cut off while it runs (a force quit, a crash), it starts again with your chats, files and agents whole. At most the last few seconds before it was cut off are lost.",
          "Agent OS checks its disks at every start and puts right what a cut-off left behind.",
        ],
      },
      ja: {
        title: "Mac アプリが強制終了されてもデータを保持",
        changes: [
          "Mac アプリが実行中に強制終了されたりクラッシュしたりしても、次回の起動時にチャット、ファイル、エージェントはそのまま残ります。失われる可能性があるのは、中断される直前の数秒間の内容だけです。",
          "起動のたびにディスクを確認し、中断によって残った不整合を修復します。",
        ],
      },
      "zh-CN": {
        title: "Mac 应用被强制中断后仍保留数据",
        changes: [
          "Mac 应用在运行中被强制退出或崩溃后，再次启动时聊天、文件和智能体保持完整。最多只会丢失中断前最后几秒的内容。",
          "每次启动时都会检查磁盘，并修复中断留下的问题。",
        ],
      },
    },
  },
  {
    id: "2026-11-29-mac-app-icon-and-licences",
    kind: "app",
    date: "2026-11-29",
    copy: {
      en: {
        title: "The Mac app has an icon and lists its open-source licences",
        changes: [
          "The Mac app now has its own icon in the Dock and in the Finder.",
          "Agent OS → Open-Source Licences opens the list of the software inside the app and the licence of each part. The list arrives with the app's download and with each update.",
        ],
      },
      ja: {
        title: "Mac アプリにアイコンとオープンソースライセンスの一覧を追加",
        changes: [
          "Mac アプリ専用のアイコンが Dock と Finder に表示されます。",
          "「Agent OS → Open-Source Licences」で、アプリに含まれるソフトウェアとそれぞれのライセンスの一覧を開けます。一覧はアプリのダウンロードと、各アップデートに含まれます。",
        ],
      },
      "zh-CN": {
        title: "Mac 应用有了图标，并列出其开源许可",
        changes: [
          "Mac 应用现在在程序坞和访达中显示自己的图标。",
          "通过“Agent OS → Open-Source Licences”可以打开应用所含软件及其许可的清单。清单随应用下载和每次更新一起提供。",
        ],
      },
    },
  },
  {
    id: "2026-11-29-mac-app-updates",
    kind: "app",
    date: "2026-11-29",
    copy: {
      en: {
        title: "Update the Mac app with one button",
        changes: [
          "The Mac app looks for a new version by itself, downloads only what changed, and gets it ready while you work. A button then appears at the bottom of the left rail: press Restart and update to install it. Your chats, files and agents are kept.",
          "If agents are working, the button says how many runs a restart would end and asks before it goes ahead.",
          "If a new version does not start, the Mac goes back to the version you had, with your data as it was before the update.",
          "Settings → Overview shows the version, has Check for updates, and lets you turn the automatic download off.",
        ],
      },
      ja: {
        title: "Mac アプリをボタン 1 つで更新",
        changes: [
          "Mac アプリが新しいバージョンを自動で確認し、変更された部分だけをダウンロードして、作業中に準備します。準備ができると左のレール下部にボタンが表示され、「再起動して更新」を押すとインストールされます。チャット、ファイル、エージェントはそのまま残ります。",
          "エージェントが作業中の場合は、再起動で終了する実行の数を表示し、実行前に確認します。",
          "新しいバージョンが起動しなかった場合は、元のバージョンに戻り、データも更新前の状態に戻ります。",
          "「設定 → 概要」でバージョンを確認でき、「更新を確認」と、自動ダウンロードのオン・オフを利用できます。",
        ],
      },
      "zh-CN": {
        title: "一键更新 Mac 应用",
        changes: [
          "Mac 应用会自动检查新版本，只下载有变化的部分，并在你工作时准备好。准备好后，左侧栏底部会出现一个按钮，点击“重新启动并更新”即可安装。你的聊天、文件和智能体都会保留。",
          "如果智能体正在工作，按钮会显示重新启动将结束多少个运行，并在继续之前先询问。",
          "如果新版本未能启动，Mac 会恢复到原来的版本，数据也恢复到更新前的状态。",
          "在“设置 → 概览”中可以查看版本、检查更新，以及关闭自动下载。",
        ],
      },
    },
  },
  {
    id: "2026-11-27-project-widget-appearance",
    kind: "app",
    date: "2026-11-27",
    copy: {
      en: {
        title: "Choose light or dark for Project widgets",
        changes: ["Switch an individual widget between light and dark from its card menu or toolbar. Its preview follows your choice, and your browser remembers it the next time you open the widget."],
      },
      ja: {
        title: "プロジェクトのウィジェットをライト・ダーク表示に切り替え",
        changes: ["カードのメニューまたはツールバーの「ダークモード」で、ウィジェットごとに表示を切り替えられます。プレビューにも反映され、次に開いたときも同じ設定で表示されます。"],
      },
      "zh-CN": {
        title: "为项目小组件选择浅色或深色模式",
        changes: ["在卡片菜单或工具栏中使用「深色模式」可单独切换小组件的外观。预览也会随之更新，浏览器会记住选择，下次打开时仍然生效。"],
      },
    },
  },
  {
    id: "2026-11-27-project-html-downloads",
    kind: "app",
    date: "2026-11-27",
    copy: {
      en: {
        title: "Download Project widgets and Pages as HTML",
        changes: ["Choose Download HTML from the widget card menu or its toolbar. Downloaded Pages include interactive widgets with saved data, so you can use their filters and project pickers offline. Links to Project Tables open their current data in Agent OS."],
      },
      ja: {
        title: "プロジェクトのウィジェットとページを HTML でダウンロード",
        changes: ["ウィジェットのカードメニューまたはツールバーで「HTML をダウンロード」を選べます。ダウンロードしたページには、データを保存したウィジェットが埋め込まれ、オフラインでも絞り込みや案件の切り替えができます。プロジェクト内のテーブルはリンクから最新の内容を開けます。"],
      },
      "zh-CN": {
        title: "将项目小组件和页面下载为 HTML",
        changes: ["在小组件卡片菜单或工具栏中选择「下载 HTML」。下载的页面内嵌可交互的小组件和数据快照，离线也能筛选数据或切换项目。点击项目表格链接可在 Agent OS 中查看最新数据。"],
      },
    },
  },
  {
    id: "2026-11-27-widget-toolbar",
    kind: "app",
    date: "2026-11-27",
    copy: {
      en: {
        title: "Widget controls stay in view",
        changes: ["When you open a Project widget, its name, Reload and discussion controls sit in a separate row above it. You can see and use filters at the top of the widget."],
      },
      ja: {
        title: "ウィジェット上部のフィルターを操作しやすく",
        changes: ["プロジェクトのウィジェットを開くと、名前、再読み込み、ディスカッションのボタンが本文の上に並びます。ウィジェットの先頭にあるフィルターも見えて、そのまま操作できます。"],
      },
      "zh-CN": {
        title: "小组件顶部的筛选器更容易操作",
        changes: ["打开项目小组件时，名称、重新加载和讨论按钮会单独显示在内容上方。你可以直接看到并使用小组件顶部的筛选器。"],
      },
    },
  },
  {
    id: "2026-11-27-mac-slack-socket",
    kind: "app",
    date: "2026-11-27",
    copy: {
      en: {
        title: "Connect a Slack bot from the Mac app",
        changes: ["On the agent’s Channels tab or its setup card in chat, create its Slack app and enter the two tokens. This requires agent computer 0.329.0."],
      },
      ja: {
        title: "Mac アプリから Slack ボットを接続",
        changes: ["エージェントの「チャンネル」タブまたはチャットの設定カードから Slack アプリを作成し、2 つのトークンを入力できます。エージェントコンピューター 0.329.0 が必要です。"],
      },
      "zh-CN": {
        title: "在 Mac 应用中连接 Slack 机器人",
        changes: ["在智能体的「频道」标签页或聊天中的设置卡片创建 Slack 应用，然后输入两个令牌。需要智能体电脑 0.329.0。"],
      },
    },
  },
  {
    id: "2026-11-27-public-channel-warning",
    kind: "app",
    date: "2026-11-27",
    copy: {
      en: {
        title: "A warning before you open an agent to the public",
        changes: [
          "When you let anyone write to an agent (a LINE or iMessage line set to Anyone, LINE groups, or an email address), the setting now names what a stranger could reach on that agent: its connected accounts such as Google Workspace or Facebook, its MCP tools and its browser. Anyone who writes can ask the agent to read from them and act with them, so use an agent made for the public, or remove these from it first.",
        ],
      },
      ja: {
        title: "エージェントを公開する前に警告を表示",
        changes: [
          "エージェントに誰でも書き込めるようにするとき（LINE や iMessage を「誰でも」にする、LINE グループ、メールアドレス）、そのエージェントで外部の人に使われてしまうものを設定画面に表示するようになりました。Google Workspace や Facebook などの接続済みアカウント、MCPツール、ブラウザーです。書き込む人は誰でも、それらを読ませたり操作させたりできます。公開用に作ったエージェントを使うか、先にこれらを外してください。",
        ],
      },
      "zh-CN": {
        title: "向公众开放智能体之前会先提醒",
        changes: [
          "当你允许任何人向智能体发消息时（把 LINE 或 iMessage 设为“任何人”、LINE 群组，或邮箱地址），设置页面现在会列出陌生人在这个智能体上能用到的东西：已连接的账号（如 Google Workspace 或 Facebook）、MCP 工具和浏览器。任何发消息的人都可以让智能体读取并操作它们，所以请使用专为公开使用而建的智能体，或先把这些移除。",
        ],
      },
    },
  },
  {
    id: "2026-11-27-business-profile-more",
    kind: "app",
    date: "2026-11-27",
    copy: {
      en: {
        title: "Google Business Profile Ray runs more of your profile",
        changes: [
          "Besides reviews, Ray now reads how people find your business (views on Google Search and Maps, calls, website clicks, direction requests and search terms), publishes posts with a photo and a button, adds and removes photos, and edits your description, phone number, website, opening hours and holiday hours.",
          "Before anything goes public, Ray shows you the post, the photo or the edit (the details as before and after) and acts only when you agree, unless you told him exactly what to publish. Update Ray to 1.9.0 (it needs agent computer 0.327.0).",
        ],
      },
      ja: {
        title: "Google ビジネスプロフィール Ray がプロフィールをもっと運用",
        changes: [
          "クチコミに加えて、Ray は事業がどう見つけられているか（Google 検索とマップでの表示、電話、ウェブサイトのクリック、ルート検索、検索語句）を読み、写真とボタン付きの投稿を公開し、写真を追加・削除し、説明・電話番号・ウェブサイト・営業時間・祝日の営業時間を編集できるようになりました。",
          "何かを公開する前に、Ray は投稿、写真、変更内容（店舗情報は変更前と変更後）を見せ、あなたが同意したときだけ実行します。公開する内容を正確に指示した場合は除きます。Ray を 1.9.0 に更新してください（エージェントコンピューター 0.327.0 が必要です）。",
        ],
      },
      "zh-CN": {
        title: "Google 商家资料 Ray 能为你运营更多资料内容",
        changes: [
          "除了评价，Ray 现在还能查看人们如何找到你的商家（在 Google 搜索和地图中的浏览、电话、网站点击、路线请求和搜索词），发布带照片和按钮的帖子，添加和删除照片，并编辑简介、电话号码、网站、营业时间和节假日营业时间。",
          "任何内容公开之前，Ray 都会先给你看帖子、照片或修改内容（商家信息显示修改前和修改后），只有在你同意后才执行，除非你已明确告诉他要发布什么。请把 Ray 更新到 1.9.0（需要智能体电脑 0.327.0）。",
        ],
      },
    },
  },
  {
    id: "2026-11-26-business-profile-connect-card",
    kind: "app",
    date: "2026-11-26",
    copy: {
      en: {
        title: "Google Business Profile Ray connects on a card in chat",
        changes: [
          "When you ask Ray to connect Google, the Google Business Profile card now appears right in the chat, the same way Google Workspace Sam connects. There is no QR code to scan and no Done button to press: the card tells Ray when you are connected. Update Ray to 1.8.0.",
          "This also works when Ray runs on a ChatGPT plan. The card first asks you to confirm that model training is off for that ChatGPT account. Before, Ray could only tell you to connect from his Connections tab.",
          "Signing in no longer fails with a Google error about scopes that cannot be requested together when the same Google account has also connected Google Calendar & Docs Gina or YouTube Yara. Ray now asks Google for Business Profile access only.",
        ],
      },
      ja: {
        title: "Google ビジネスプロフィール Ray はチャット内のカードで接続",
        changes: [
          "Ray に Google への接続を頼むと、Google ビジネスプロフィールのカードがチャット内に表示されるようになりました。Google Workspace Sam と同じ接続方法です。QR コードのスキャンや「完了」ボタンは不要で、接続が終わるとカードが Ray に知らせます。Ray を 1.8.0 に更新してください。",
          "Ray が ChatGPT プランで動いている場合も使えます。カードはまず、その ChatGPT アカウントのモデル学習がオフであることの確認を求めます。これまでは、Ray の「接続」タブから接続するよう案内するしかありませんでした。",
          "同じ Google アカウントで Google Calendar & Docs Gina や YouTube Yara も接続している場合に、一緒にリクエストできないスコープがあるという Google のエラーでサインインが失敗することがなくなりました。Ray は Google にビジネスプロフィールへのアクセスだけを求めます。",
        ],
      },
      "zh-CN": {
        title: "Google 商家资料 Ray 在聊天中的卡片上连接",
        changes: [
          "请 Ray 连接 Google 时，Google 商家资料卡片现在会直接出现在聊天中，和 Google Workspace Sam 的连接方式一样。无需扫描二维码，也无需点“完成”按钮：连接完成后，卡片会通知 Ray。请把 Ray 更新到 1.8.0。",
          "Ray 运行在 ChatGPT 套餐上时也可以这样连接。卡片会先请你确认该 ChatGPT 账户已关闭模型训练。此前，Ray 只能让你去他的「连接」标签页连接。",
          "当同一个 Google 账户也连接了 Google Calendar & Docs Gina 或 YouTube Yara 时，登录不会再因 Google 提示某些权限范围不能一起请求而失败。Ray 现在只向 Google 请求商家资料的访问权限。",
        ],
      },
    },
  },
  {
    id: "2026-11-26-google-ads-guided-setup",
    kind: "app",
    date: "2026-11-26",
    copy: {
      en: {
        title: "Google Ads Max walks you through setting up Google Ads",
        changes: [
          "When your agent computer has no Google app yet, Max now guides you in chat, one step per message: a Google Cloud project, the Google Ads API, the sign-in screen and the client, then signing in and asking Google for Explorer access. If your screen looks different, send a screenshot and Max tells you where to press. Update Max to 1.2.0 (it needs agent computer 0.326.0).",
          "The Google Ads card is where the Client ID and Client secret go, never a chat message. In a chat it shows just the client step, with the full list folded under Setup steps. On Max's page, Set it up in chat starts the walkthrough, and in a chat, when the card refuses the keys, one press hands its error to Max.",
          "The card's link for Explorer access now opens the Google Ads API Overview page, where Google takes the application.",
        ],
      },
      ja: {
        title: "Google 広告 Max が Google 広告の設定を案内",
        changes: [
          "エージェントコンピューターにまだ Google アプリがない場合、Max がチャットで 1 メッセージ 1 ステップずつ案内します。Google Cloud プロジェクト、Google Ads API、サインイン画面、クライアントを作り、サインインして、Google に Explorer アクセスを申請するまで進めます。画面が違って見えるときはスクリーンショットを送ると、どこを押せばよいかを Max が教えます。Max を 1.2.0 に更新してください（エージェントコンピューター 0.326.0 が必要です）。",
          "クライアント ID とクライアントシークレットは Google 広告カードに入力し、チャットのメッセージには書きません。チャットでは、カードはクライアントの手順だけを表示し、全体の手順は「設定の手順」に折りたたまれます。Max のページの「チャットで設定する」から案内を始められます。チャットでは、カードがキーを受け付けなかったとき、ワンタップでそのエラーを Max に伝えられます。",
          "カードの Explorer アクセスのリンクは、Google が申請を受け付ける Google Ads API の概要ページを開くようになりました。",
        ],
      },
      "zh-CN": {
        title: "Google Ads Max 一步步带你设置 Google Ads",
        changes: [
          "当智能体电脑还没有 Google 应用时，Max 现在会在聊天中引导你，每条消息一个步骤：创建 Google Cloud 项目、启用 Google Ads API、设置登录界面和客户端，然后登录并向 Google 申请 Explorer 访问权限。屏幕看起来不一样时，发一张截图，Max 会告诉你该点哪里。请把 Max 更新到 1.2.0（需要智能体电脑 0.326.0）。",
          "客户端 ID 和客户端密钥填写在 Google Ads 卡片里，绝不写进聊天消息。在聊天中，卡片只显示创建客户端这一步，完整步骤折叠在「设置步骤」里。在 Max 的页面上点「在聊天中设置」即可开始引导；在聊天中，如果卡片不接受这些密钥，点一下就能把错误交给 Max。",
          "卡片上申请 Explorer 访问权限的链接，现在会打开 Google 受理申请的 Google Ads API 概览页面。",
        ],
      },
    },
  },
  {
    id: "2026-11-26-facebook-reconnect",
    kind: "app",
    date: "2026-11-26",
    copy: {
      en: {
        title: "Facebook Fiona reconnects with just a fresh token",
        changes: [
          "When a Facebook connection that worked stops working, such as after a password change, Fiona now asks only for a fresh token, pasted with the same App ID and App Secret. Before, Fiona walked you through making a Meta app again. Update Fiona to 1.2.0 (it needs agent computer 0.326.0).",
          "The Facebook card now appears while you generate the token, so the token goes straight from Meta's page into the card and never sits on your screen while you report back.",
          "Fiona asks less before starting: what Fiona does on your Page is chosen at the permissions step.",
        ],
      },
      ja: {
        title: "Facebook Fiona は新しいトークンだけで再接続",
        changes: [
          "動いていた Facebook の接続が切れたとき（パスワードの変更後など）、Fiona は新しいトークンだけを求めます。同じ App ID と App Secret と一緒にカードへ貼り付けてください。これまでは Meta アプリの作り直しから案内していました。Fiona を 1.2.0 に更新してください（エージェントコンピューター 0.326.0 が必要です）。",
          "Facebook カードは、トークンを生成するときにすでに表示されています。トークンは Meta のページからそのままカードに入り、報告のあいだ画面に出たままになりません。",
          "始める前の質問が減りました。Fiona がページで何をするかは、権限を追加するステップで選びます。",
        ],
      },
      "zh-CN": {
        title: "Facebook Fiona 只需新的令牌即可重新连接",
        changes: [
          "原本正常的 Facebook 连接失效时（例如修改密码之后），Fiona 现在只需要一个新的令牌，和原来的 App ID、App Secret 一起粘贴进卡片。此前 Fiona 会带你重新创建 Meta 应用。请把 Fiona 更新到 1.2.0（需要智能体电脑 0.326.0）。",
          "Facebook 卡片现在在你生成令牌时就已显示，令牌从 Meta 的页面直接进入卡片，不会在你回复时一直留在屏幕上。",
          "开始前要回答的问题更少：Fiona 在主页上做什么，在添加权限的那一步选择。",
        ],
      },
    },
  },
  {
    id: "2026-11-26-slack-channel-messages-switch",
    kind: "app",
    date: "2026-11-26",
    copy: {
      en: {
        title: "Slack: choose whether an agent reads recent channel messages",
        changes: [
          "The Slack card on an agent's Channels tab now has a switch, Read recent channel messages, and says what the agent reads: a channel's last 30 messages when someone mentions it there, and older ones when asked. The switch appears once the agent computer is on version 0.325.0 or later.",
          "Off, the agent sees only messages that mention it and the threads it is in. The choice is kept when the bot is disconnected and connected again.",
        ],
      },
      ja: {
        title: "Slack：エージェントがチャンネルの最近のメッセージを読むかどうかを選べるように",
        changes: [
          "エージェントの「チャネル」タブの Slack カードに、「チャンネルの最近のメッセージを読む」スイッチと、エージェントが読む範囲の説明を追加しました。チャンネルでメンションされたときはそのチャンネルの直近 30 件を、頼まれたときはさらに前のメッセージを読みます。スイッチは、エージェントコンピューターがバージョン 0.325.0 以降になると表示されます。",
          "オフのときは、メンションされたメッセージと参加しているスレッドだけを見ます。ボットを切断して接続し直しても、この選択は保たれます。",
        ],
      },
      "zh-CN": {
        title: "Slack：可以选择智能体是否读取频道的近期消息",
        changes: [
          "智能体“渠道”标签页的 Slack 卡片新增了“读取频道的近期消息”开关，并说明智能体读取的范围：有人在频道中提及它时读取该频道最近 30 条消息，需要时再往前读取。智能体电脑升级到 0.325.0 或更高版本后才会显示这个开关。",
          "关闭后，智能体只能看到提及它的消息和它所在的消息串。断开机器人再重新连接，这个选择也会保留。",
        ],
      },
    },
  },
  {
    id: "2026-11-26-group-reply-hand-off",
    kind: "app",
    date: "2026-11-26",
    copy: {
      en: {
        title: "In a group, an agent can bring in another agent",
        changes: [
          "When an agent answers you in a group, it can now mention another agent of that group in its reply, and that agent answers there too, after reading the reply and any file attached to it. Before, a mention in an agent's group reply woke nobody and nothing said so, although the same mention in a post the agent made from a chat did.",
          "One hand-off per request: the agent that was brought in cannot bring in a third. Only agents that are in the group and that you may chat with are woken. An agent that cannot bring anyone in is told so, and can say which agent to ask.",
        ],
      },
      ja: {
        title: "グループで、エージェントがほかのエージェントを呼び込めるように",
        changes: [
          "グループでエージェントがあなたに返信するとき、その返信の中で同じグループのほかのエージェントをメンションできるようになりました。メンションされたエージェントは、その返信と添付ファイルを読んで、同じグループで返信します。これまでは、グループでの返信に書かれたメンションでは誰も起動せず、その説明もありませんでした。チャットから頼んだ投稿のメンションでは起動していました。",
          "引き継ぎは 1 回の依頼につき 1 回です。呼び込まれたエージェントが、さらに別のエージェントを呼び込むことはできません。起動するのは、グループにいて、あなたがチャットできるエージェントだけです。誰も呼び込めないエージェントにはそのことが伝えられ、どのエージェントに頼めばよいかを答えられます。",
        ],
      },
      "zh-CN": {
        title: "在群组中，智能体可以请来另一个智能体",
        changes: [
          "智能体在群组中回复你时，现在可以在回复里提及同一群组中的其他智能体，被提及的智能体会读这条回复和其中的附件，然后也在群组里回答。以前，智能体在群组回复里写的提及不会唤醒任何智能体，也没有任何说明；而你在聊天里让它发的帖子中的提及却可以。",
          "每次请求只能转交一次：被请来的智能体不能再请第三个。只有在群组里、并且你可以与之聊天的智能体才会被唤醒。无法请来其他智能体的智能体会被告知这一点，并能说出该找哪个智能体。",
        ],
      },
    },
  },
  {
    id: "2026-11-26-facebook-guided-setup",
    kind: "app",
    date: "2026-11-26",
    copy: {
      en: {
        title: "Facebook Fiona walks you through connecting your Page",
        changes: [
          "Instead of a card full of steps, Fiona now guides you in chat, one step per message: making your Meta app, adding the permissions, publishing it and generating the token. If your screen looks different, send a screenshot and Fiona tells you where to press. Update Fiona to 1.1.0 (it needs agent computer 0.316.0).",
          "The Facebook card is the last step, for the App ID, App Secret and token, which never go into a chat message. Its own setup steps are folded away, and on Fiona's page Set it up in chat starts the walkthrough. In a chat, if Facebook refuses the keys, one press hands the card's error to Fiona.",
        ],
      },
      ja: {
        title: "Facebook Fiona がページの接続を案内",
        changes: [
          "手順が並んだカードの代わりに、Fiona がチャットで 1 メッセージ 1 ステップずつ案内します。Meta アプリの作成、権限の追加、公開、トークンの生成まで進めます。画面が違って見えるときはスクリーンショットを送ると、どこを押せばよいかを Fiona が教えます。Fiona を 1.1.0 に更新してください（エージェントコンピューター 0.316.0 が必要です）。",
          "Facebook カードは最後のステップで、App ID・App Secret・トークンを入力します。これらをチャットのメッセージに書くことはありません。カードの手順は折りたたまれ、Fiona のページの「チャットで設定する」から案内を始められます。チャットでは、Facebook がキーを受け付けなかったとき、ワンタップでカードのエラーを Fiona に伝えられます。",
        ],
      },
      "zh-CN": {
        title: "Facebook Fiona 一步步带你连接主页",
        changes: [
          "不再是写满步骤的卡片：Fiona 现在在聊天中引导你，每条消息一个步骤——创建 Meta 应用、添加权限、发布应用、生成令牌。屏幕看起来不一样时，发一张截图，Fiona 会告诉你该点哪里。请把 Fiona 更新到 1.1.0（需要智能体电脑 0.316.0）。",
          "Facebook 卡片是最后一步，用来填写 App ID、App Secret 和令牌，这些都不会出现在聊天消息里。卡片自带的步骤已折叠；在 Fiona 的页面上点「在聊天中设置」即可开始引导。在聊天中，如果 Facebook 不接受这些密钥，点一下就能把卡片上的错误交给 Fiona。",
        ],
      },
    },
  },
  {
    id: "2026-11-26-chat-list-recents",
    kind: "app",
    date: "2026-11-26",
    copy: {
      en: {
        title: "Find a chat by title or date",
        changes: [
          "Each chat title has the full width of the list. Chats are grouped under Today, Yesterday, and the month of their last activity. The time or date stays visible when you open the chat or its menu.",
          "The pencil beside Search starts a new thread. Unread replies have a dot beside their title, and a blue line marks the chat you have open.",
        ],
      },
      ja: {
        title: "タイトルや日付で会話を探しやすく",
        changes: [
          "会話一覧の幅いっぱいにタイトルを表示します。最後にやり取りした日が「今日」「昨日」の会話が先に並び、それ以前の会話は月ごとにまとまります。会話やメニューを開いても、タイトルの下に時刻や日付が残ります。",
          "検索の横にある鉛筆ボタンで新しい会話を始められます。未読の返信にはタイトルの横に点が付き、開いている会話には左端に青い線が付きます。",
        ],
      },
      "zh-CN": {
        title: "按标题或日期查找会话更方便",
        changes: [
          "会话标题可以占满列表的整行。列表按最近活动时间分组，先显示「今天」和「昨天」的会话，更早的会话按月排列。打开会话或菜单时，标题下方的时间或日期仍然可见。",
          "点击搜索旁的铅笔按钮即可开始新会话。有未读回复的标题旁会显示圆点，当前打开的会话左侧会显示蓝线。",
        ],
      },
    },
  },
  {
    id: "2026-11-25-hq-tidy-mac-one-person",
    kind: "app",
    date: "2026-11-25",
    copy: {
      en: {
        title: "A tidier Agent Headquarters, and Mac app wording for one person",
        changes: [
          "Everywhere, the button that opens the organization chart now sits at the end of the search box above the agent list.",
          "The organization chart in the Mac app no longer has a My files button. Drive in the left bar already opens the same files, with each agent's folder, a preview, search and download.",
          "In the Mac app, the Skills page calls the skills written on your Mac Your skills instead of Team-created, and its empty page no longer speaks of a team.",
        ],
      },
      ja: {
        title: "エージェント本部を整理し、Mac アプリの表示をひとり用に",
        changes: [
          "すべての版で、組織図を開くボタンをエージェント一覧の上にある検索欄の右端に移しました。",
          "Mac アプリの組織図から「自分のファイル」ボタンをなくしました。左のバーの「ドライブ」で同じファイルを開けます。エージェントごとのフォルダー、プレビュー、検索、ダウンロードもそのまま使えます。",
          "Mac アプリのスキルページで、この Mac で作られたスキルを「チーム作成」ではなく「自分のスキル」と表示し、スキルがないときの案内からもチームという表現をなくしました。",
        ],
      },
      "zh-CN": {
        title: "智能体总部更整洁，Mac 应用的文字改为面向个人",
        changes: [
          "在所有版本中，打开组织图的按钮移到了智能体列表上方搜索框的右侧。",
          "Mac 应用的组织图不再显示“我的文件”按钮。左侧栏的“云盘”打开的就是同一批文件，同样可以按智能体查看文件夹、预览、搜索和下载。",
          "在 Mac 应用的技能页面中，这台 Mac 上编写的技能现在显示为“我的技能”而不是“团队创建”，没有技能时的说明也不再提到团队。",
        ],
      },
    },
  },
  {
    id: "2026-11-25-chat-list-older-threads",
    kind: "app",
    date: "2026-11-25",
    copy: {
      en: {
        title: "Show older threads appears only when there are older threads",
        changes: [
          "In an agent's chat list, Show older threads now appears only when that agent has older chats that aren't shown yet, and each press loads that agent's older chats. Before, it appeared whenever you had many chats with any agent, even under a single chat.",
          "The chat list has a white background.",
        ],
      },
      ja: {
        title: "「以前の会話を表示」は以前の会話があるときだけ表示",
        changes: [
          "エージェントの会話一覧の「以前の会話を表示」は、そのエージェントにまだ表示していない以前の会話があるときだけ出るようになりました。押すとそのエージェントの以前の会話を読み込みます。これまでは、どのエージェントとでも会話が多いと、会話が 1 件しかなくても表示されていました。",
          "会話一覧の背景を白にしました。",
        ],
      },
      "zh-CN": {
        title: "「显示更早的会话」只在确有更早的会话时出现",
        changes: [
          "在智能体的会话列表中，「显示更早的会话」现在只在该智能体还有未显示的更早会话时出现，每次点击加载该智能体的更早会话。以前只要你和任何智能体的会话很多，即使只有一个会话，下面也会出现这个按钮。",
          "会话列表的背景改为白色。",
        ],
      },
    },
  },
  {
    id: "2026-11-25-google-ads-own-app",
    kind: "app",
    date: "2026-11-25",
    copy: {
      en: {
        title: "Google Ads signs in through your own Google app, in the Mac app too",
        changes: [
          "Google Ads Max now signs in through the agent computer's own Google app, the same one in Settings → Keychain that Google Workspace agents can use. Google gives each app's project its own Google Ads access and daily limit. When there is no app yet, the Google Ads card shows an owner or admin a guide to make one in Google Cloud: turn on the Google Ads API, set up the sign-in screen, create the client, and ask Google for Explorer access so the agent reaches your real ad accounts, not only test accounts.",
          "After the sign-in, the card says if the project still has the Google Ads API turned off, with a link that turns it on.",
          "Agents already connected to Google Ads keep working. Replacing or removing the Google app in Settings → Keychain asks the agents connected through it, Google Ads ones included, to reconnect.",
          "Google Ads Max is now offered in the Mac app too.",
        ],
      },
      ja: {
        title: "Google 広告は自分の Google アプリでサインイン（Mac アプリでも）",
        changes: [
          "Google 広告 Max は、エージェントコンピューター自身の Google アプリでサインインするようになりました。Google Workspace のエージェントも使える、「設定 → キーチェーン」にあるものと同じアプリです。Google は、アプリのプロジェクトごとに Google 広告へのアクセスと 1 日の上限を割り当てます。アプリがまだない場合、Google 広告のカードに、オーナーまたは管理者向けの Google Cloud での作成手順が表示されます。Google Ads API を有効にし、サインイン画面を設定し、クライアントを作成し、テストアカウントだけでなく実際の広告アカウントに届くよう Google に Explorer アクセスを申請します。",
          "サインインの後、プロジェクトで Google Ads API がまだ無効な場合は、カードがその旨と有効にするリンクを表示します。",
          "Google 広告に接続済みのエージェントはそのまま動きます。「設定 → キーチェーン」で Google アプリを置き換えたり削除したりすると、Google 広告のエージェントも含め、そのアプリで接続したエージェントに再接続を求めます。",
          "Google 広告 Max は Mac アプリでも使えるようになりました。",
        ],
      },
      "zh-CN": {
        title: "Google Ads 通过你自己的 Google 应用登录（Mac 应用中也可以）",
        changes: [
          "Google Ads Max 现在通过智能体电脑自己的 Google 应用登录，也就是“设置 → 钥匙串”中、Google Workspace 智能体也可以使用的同一个应用。Google 为每个应用所在的项目单独分配 Google Ads 访问权限和每日上限。还没有应用时，Google Ads 卡片会向所有者或管理员显示在 Google Cloud 中创建应用的指引：启用 Google Ads API、设置登录界面、创建客户端，并向 Google 申请 Explorer 访问权限，让智能体能访问你真实的广告账号，而不只是测试账号。",
          "登录之后，如果项目仍未启用 Google Ads API，卡片会说明这一点，并提供启用链接。",
          "已连接 Google Ads 的智能体会继续正常工作。在“设置 → 钥匙串”中更换或移除 Google 应用时，通过它连接的智能体（包括 Google Ads 智能体）都需要重新连接。",
          "Mac 应用现在也提供 Google Ads Max。",
        ],
      },
    },
  },
  {
    id: "2026-11-25-facebook-specialist",
    kind: "app",
    date: "2026-11-25",
    copy: {
      en: {
        title: "Facebook Fiona, a specialist that runs your Facebook Page",
        changes: [
          "Facebook Fiona drafts posts with photos, a video or a link, publishes them on your Facebook Page when you say so, answers comments on the Page's posts, keeps the Page's description, contact details, opening hours, cover and profile picture up to date, and reports how posts do. Add Fiona from Talent; it needs agent computer 0.314.0. It works in the cloud and in the Mac app.",
          "Connect Fiona with the Facebook card on its page, through a Meta app you make yourself: paste its App ID and App Secret and a token from Meta's Graph API Explorer, and pick the Page. Agent OS checks them with Facebook and keeps a Page token that doesn't expire. Each agent connects its own Page.",
          "Fiona posts as the Page, never as a person: Facebook gives apps no way to post to a personal profile or a group.",
        ],
      },
      ja: {
        title: "Facebook ページを運用するスペシャリスト Facebook Fiona",
        changes: [
          "Facebook Fiona は、写真・動画・リンク付きの投稿を下書きし、あなたの指示で Facebook ページに公開し、ページの投稿へのコメントに返信し、ページの説明・連絡先・営業時間・カバー写真・プロフィール写真を最新に保ち、投稿の反応をレポートします。タレントから追加できます（エージェントコンピューター 0.314.0 が必要です）。クラウドでも Mac アプリでも使えます。",
          "Fiona のページにある Facebook カードから、ご自身で作る Meta アプリを通して接続します。App ID と App Secret、Meta の Graph API エクスプローラーのトークンを貼り付けて、ページを選びます。Agent OS が Facebook で確認し、期限切れにならないページトークンを保存します。エージェントはそれぞれ自分のページを接続します。",
          "Fiona が投稿するのはページとしてで、個人としてではありません。Facebook はアプリから個人のプロフィールやグループに投稿する方法を用意していません。",
        ],
      },
      "zh-CN": {
        title: "Facebook Fiona：运营你的 Facebook 主页的专家",
        changes: [
          "Facebook Fiona 起草带照片、视频或链接的帖子，按你的指示发布到你的 Facebook 主页，回复主页帖子下的评论，保持主页的简介、联系方式、营业时间、封面和头像为最新，并汇报帖子的表现。可在人才中添加（需要智能体电脑 0.314.0）。云端和 Mac 应用都能使用。",
          "通过 Fiona 页面上的 Facebook 卡片，借助你自己创建的 Meta 应用来连接：粘贴它的 App ID、App Secret 和 Meta Graph API 浏览器中的令牌，然后选择主页。Agent OS 会向 Facebook 核验，并保存一个不会过期的主页令牌。每个智能体连接自己的主页。",
          "Fiona 以主页身份发帖，绝不以个人身份：Facebook 不提供让应用发布到个人主页或小组的方式。",
        ],
      },
    },
  },
  {
    id: "2026-11-25-connections-always-open",
    kind: "app",
    date: "2026-11-25",
    copy: {
      en: {
        title: "Connections on an agent are always shown in full",
        changes: [
          "On an agent's Connections tab, the connection card no longer closes. Each connection shows its account, what it signs in through, and its Reconnect and Disconnect buttons without a click. Before, a fully connected agent showed one summary line, and each connection had to be opened.",
        ],
      },
      ja: {
        title: "エージェントの接続が常にすべて表示されるように",
        changes: [
          "エージェントの「接続」タブで、接続カードが閉じなくなりました。各接続のアカウント、サインインに使うアプリ、「再接続」と「切断」のボタンが、クリックなしで表示されます。これまでは、すべて接続済みのエージェントでは 1 行の要約だけが表示され、接続ごとに開く必要がありました。",
        ],
      },
      "zh-CN": {
        title: "智能体的连接现在始终完整显示",
        changes: [
          "在智能体的“连接”标签页中，连接卡片不再收起。每个连接的账号、登录所用的应用，以及“重新连接”和“断开连接”按钮，无需点击即可看到。此前，全部连接完成的智能体只显示一行摘要，每个连接都需要点开查看。",
        ],
      },
    },
  },
  {
    id: "2026-11-25-cloud-own-google-app",
    kind: "app",
    date: "2026-11-25",
    copy: {
      en: {
        title: "An agent computer can sign in to Google through its own Google app",
        changes: [
          "An agent computer owner or admin can now give the agent computer its own Google app: open any agent's Google card, choose Use this agent computer's own Google app instead, and follow the guide to make one in Google Cloud. Every new Google sign-in on the agent computer then goes through it, and Google counts its agents' use against your own project's limits instead of a pool shared with other agent computers.",
          "Agents already connected keep working and move over the next time they reconnect. Each agent's Google card says which Google app it signs in through.",
          "The saved app is in Settings → Keychain as Google app, in the Mac app too: it shows the Client ID, who saved it and how many agents are connected through it. An owner or admin replaces it there, and in the cloud removes it to go back to Agent OS's Google app; agents connected through it then need to reconnect. The Mac app's Google card now links there instead of replacing the app in place.",
          "The guide now explains the Audience choice in step 3: Internal lets only your own organization's accounts sign in, and External lets any Google account sign in, such as a personal Gmail or another organization's. To connect accounts from more than one place, choose External and give each account its own agent.",
        ],
      },
      ja: {
        title: "エージェントコンピューター自身の Google アプリで Google にサインインできるように",
        changes: [
          "エージェントコンピューターのオーナーまたは管理者は、エージェントコンピューター自身の Google アプリを設定できるようになりました。いずれかのエージェントの Google カードで「代わりにこのエージェントコンピューター自身の Google アプリを使う」を選び、案内に沿って Google Cloud でアプリを作成します。以後、このエージェントコンピューターでの新しい Google サインインはすべてそのアプリを通り、Google はエージェントの利用量を、ほかのエージェントコンピューターと共有の枠ではなく、あなた自身のプロジェクトの上限で数えます。",
          "接続済みのエージェントはそのまま動き、次に再接続したときに切り替わります。各エージェントの Google カードに、どの Google アプリでサインインするかが表示されます。",
          "保存したアプリは、Mac アプリでも「設定 → キーチェーン」に「Google アプリ」として表示されます。Client ID、保存した人、このアプリで接続しているエージェントの数を確認できます。オーナーまたは管理者はそこでアプリを置き換えられ、クラウドでは削除して Agent OS の Google アプリに戻せます。その場合、このアプリで接続したエージェントは再接続が必要です。Mac アプリの Google カードは、その場でアプリを置き換える代わりに、キーチェーンへのリンクを表示します。",
          "案内の手順 3 で、「対象」の選び方を説明するようにしました。「内部」は自分の組織のアカウントだけがサインインでき、「外部」は個人の Gmail やほかの組織のアカウントなど、どの Google アカウントでもサインインできます。複数の組織や個人のアカウントを接続するには、「外部」を選び、アカウントごとにエージェントを用意します。",
        ],
      },
      "zh-CN": {
        title: "智能体电脑可以通过自己的 Google 应用登录 Google",
        changes: [
          "智能体电脑的所有者或管理员现在可以为智能体电脑设置自己的 Google 应用：打开任意智能体的 Google 卡片，选择“改用这台智能体电脑自己的 Google 应用”，按照指引在 Google Cloud 中创建一个应用。之后，这台智能体电脑上所有新的 Google 登录都会通过它进行，Google 会按你自己项目的限额计算智能体的用量，而不是与其他智能体电脑共享的额度。",
          "已连接的智能体会继续正常工作，并在下次重新连接时切换过去。每个智能体的 Google 卡片会显示它通过哪个 Google 应用登录。",
          "保存的应用会显示在“设置 → 钥匙串”中的“Google 应用”一项，Mac 应用中也一样：可以看到 Client ID、保存者，以及有多少智能体通过它连接。所有者或管理员可以在那里更换应用，在云端还可以将其移除，改回 Agent OS 的 Google 应用；之后通过它连接的智能体需要重新连接。Mac 应用的 Google 卡片现在会链接到钥匙串，而不是在卡片上直接更换应用。",
          "指引的第 3 步现在会说明“目标对象”(Audience) 的选择：“内部”只允许你自己组织的账号登录，“外部”允许任何 Google 账号登录，例如个人 Gmail 或其他组织的账号。要连接来自多个组织或个人的账号，请选择“外部”，并为每个账号准备一个智能体。",
        ],
      },
    },
  },
  {
    id: "2026-11-25-mac-google-guide-client-type",
    kind: "app",
    date: "2026-11-25",
    copy: {
      en: {
        title: "The Google guide in the Mac app names the client to create",
        changes: [
          "Step 4 of the Google guide in the Mac app now names the button Google shows once step 3 is done, Create OAuth client, and puts the type to choose, Desktop app, on a line of its own.",
          "The same step now says to copy the Client ID and Client secret before you close the dialog Google shows: Google shows a new secret only once.",
        ],
      },
      ja: {
        title: "Mac アプリの Google の案内に、作成するクライアントの種類を明記",
        changes: [
          "Mac アプリの Google の案内の手順 4 に、手順 3 が終わると Google が表示する「OAuth クライアントを作成」ボタンを明記し、選ぶ種類「デスクトップ アプリ」を独立した行で表示するようにしました。",
          "同じ手順で、Google が表示するダイアログを閉じる前に Client ID と Client secret をコピーするよう案内します。新しい Client secret は一度しか表示されません。",
        ],
      },
      "zh-CN": {
        title: "Mac 应用的 Google 指引写明要创建的客户端类型",
        changes: [
          "Mac 应用中 Google 指引的第 4 步，现在会写明完成第 3 步后 Google 显示的“创建 OAuth 客户端”(Create OAuth client) 按钮，并把要选择的类型“桌面应用”(Desktop app) 单独显示为一行。",
          "同一步骤现在会提醒你在关闭 Google 的对话框之前复制 Client ID 和 Client secret：新的 Client secret 只显示一次。",
        ],
      },
    },
  },
  {
    id: "2026-11-24-recents-unread-cards",
    kind: "app",
    date: "2026-11-24",
    copy: {
      en: {
        title: "Unread chats stand out in Recents",
        changes: [
          "In the Recents list beside a chat, a chat with an unread reply is a white card with a bold title, like an unread notification, with the orange dot beside its time. The list now has the same light grey background as Notifications, so the card stands out. The open chat keeps its teal-to-blue tint.",
        ],
      },
      ja: {
        title: "「最近」で未読の会話が目立つように",
        changes: [
          "チャットの横にある「最近」の一覧で、未読の返信がある会話は、未読の通知と同じように白いカードと太字のタイトルで表示され、時刻の横にオレンジの点が付きます。一覧の背景は通知と同じ薄いグレーになり、カードが目立ちます。開いている会話は、これまでどおり青緑から青へのグラデーションで表示されます。",
        ],
      },
      "zh-CN": {
        title: "“最近”列表中的未读对话更醒目",
        changes: [
          "在聊天旁的“最近”列表中，有未读回复的对话会像未读通知一样显示为白色卡片，标题加粗，时间旁有橙色圆点。列表背景现在与通知一样是浅灰色，让卡片更醒目。当前打开的对话仍保留青蓝渐变。",
        ],
      },
    },
  },
  {
    id: "2026-11-24-mac-welcome-agents",
    kind: "app",
    date: "2026-11-24",
    copy: {
      en: {
        title: "The Mac app welcome introduces your agents",
        changes: [
          "The welcome in the Mac app has a third screen. It introduces the agents that are already on your Mac: the Agent Manager, the Project Manager and Browser Ben, plus Codex Ada when Codex on your Mac is signed in to a ChatGPT plan and Claude Code Cody when your Mac has Claude Code. An HQ-style chart shows you and your agents. Select an agent to read about its role. Specialists you add below appear in the chart. Choose a specialist to see what it can do and add it directly from the welcome screen.",
          "The model screen is now two cards, side by side, so both fit the window without scrolling: OpenAI, with your ChatGPT plan through Codex or an API key, and Anthropic, with an API key. The key boxes are always open and say whether a key is saved. If you save only an Anthropic key, your agents are moved onto Claude models when you continue. Claude Code is no longer listed there, because agents do not run on its sign-in. It is still in Settings → Providers.",
          "On all three Mac welcome screens, the navigation buttons stay at the bottom of the window as you scroll. Set up later is offered only while no model is connected. On the last screen the chart of you and your agents is more compact, so the specialists you can add are in view without scrolling.",
          "A Mac that has Claude Code now starts with Claude Code Cody, and a Mac whose Codex is signed in to a ChatGPT plan starts with Codex Ada, whichever model you choose for your agents. Connect your Claude account on Cody's chat page before its first job. Ada has nothing to connect. Before, adding any specialist that installs a tool was refused in the Mac app.",
          "Talent, the welcome and your Agent Manager now show the specialists you can use on Mac. The specialists take turns jumping while the picker is open.",
          "Google Workspace Sam now works in the Mac app, through a Google app of your own. The Google card walks you through making one in the Google Cloud console, about ten minutes, once for your Mac: you paste its Client ID and secret on the card, and Google's sign-in opens in your browser. The sign-in stays between your Mac and Google.",
          "After you sign in on a Mac, the Google card names any Google API your project still has turned off, with a link that turns it on.",
          "Step 3 of that guide now says to press Get started on the Google page it opens. A new Google Cloud project shows only that button there.",
          "In the Mac app, Reconnect on a connection card and the Money Forward クラウド経費 sign-in now open in your browser. Before, they left the app's window blank and asked you to allow pop-ups.",
          "In the Mac app, the sign-in for Zapier, Sentry and Money Forward クラウド会計 now starts with the app's own address to return to. Zapier refused to start before.",
          "In the Mac app, Codex Ada now works when your agents run on an API key. Ada codes on the ChatGPT plan that Codex is signed in to on your Mac, with “Run agents on this plan” on or off, and Settings → Providers says so. This needs agent computer 0.313.0.",
        ],
      },
      ja: {
        title: "Mac アプリの「ようこそ」でエージェントを紹介",
        changes: [
          "Mac アプリの「ようこそ」に 3 つ目の画面を追加しました。この Mac にすでにいるエージェント（エージェントマネージャー、プロジェクトマネージャー、Browser Ben。Mac の Codex が ChatGPT プランにサインインしている場合は Codex Ada、Mac に Claude Code がある場合は Claude Code Cody も）を紹介し、本部と同じ形式の組織図にあなたとエージェントを表示します。エージェントを選ぶと担当の仕事がわかり、下の一覧から追加したスペシャリストも図に表示されます。選ぶと、できることを確認して、その場で追加できます。",
          "モデルを選ぶ画面は、横に並んだ 2 枚のカードになり、スクロールしなくても両方が表示されます。OpenAI（Codex を通じた ChatGPT プラン、または API キー）と Anthropic（API キー）です。API キーの入力欄は常に表示され、キーが保存済みかどうかがわかります。Anthropic の API キーだけを保存した場合は、続けるときにエージェントが Claude のモデルに切り替わります。Claude Code は、エージェントがそのサインインでは動かないため、この画面には表示されなくなりました。「設定 → プロバイダー」には引き続き表示されます。",
          "Mac の初期設定では、3 つの画面すべてで、スクロールしても操作ボタンが画面下部に表示されます。「あとで設定」は、モデルを接続していない間だけ表示されます。最後の画面では、あなたとエージェントの組織図がコンパクトになり、追加できるスペシャリストがスクロールせずに見えます。",
          "Mac に Claude Code がある場合は、最初から Claude Code Cody が追加されるようになりました。Mac の Codex が ChatGPT プランにサインインしている場合は、エージェントにどのモデルを選んでも、最初から Codex Ada が追加されます。Cody を最初に使う前に、Cody のチャット画面で Claude のアカウントを接続してください。Ada は接続不要です。これまで Mac アプリでは、ツールをインストールするスペシャリストの追加が拒否されていました。",
          "「人材」・「ようこそ」・エージェントマネージャーは、Mac で使えるスペシャリストを案内します。選択画面では、エージェントが順番にジャンプします。",
          "Google Workspace Sam が、あなた自身の Google アプリを通して Mac アプリで使えるようになりました。Google のカードが、Google Cloud コンソールでの作成手順を案内します。所要時間は約 10 分で、Mac ごとに一度だけです。Client ID と Client secret をカードに貼り付けると、ブラウザで Google のサインイン画面が開きます。サインインは、あなたの Mac と Google の間だけで行われます。",
          "Mac でサインインしたあと、あなたのプロジェクトでまだ無効になっている Google API があれば、Google のカードがその名前と、有効にするためのリンクを表示します。",
          "この案内の手順 3 に、開いた Google のページで「開始」を押すことを追記しました。新しい Google Cloud プロジェクトでは、そのページにこのボタンだけが表示されます。",
          "Mac アプリで、接続カードの再接続と Money Forward クラウド経費のサインインがブラウザで開くようになりました。これまではアプリの画面が真っ白になり、ポップアップを許可するよう表示されていました。",
          "Mac アプリで、Zapier・Sentry・Money Forward クラウド会計のサインインが、アプリ自身のアドレスを戻り先として始まるようになりました。これまで Zapier ではサインインを始められませんでした。",
          "Mac アプリで、エージェントを API キーで動かしていても Codex Ada を使えるようになりました。Ada は、「このプランでエージェントを実行」がオンでもオフでも、Mac の Codex がサインインしている ChatGPT プランでコーディングします。「設定 → プロバイダー」にもそう表示されます。エージェントコンピューター 0.313.0 が必要です。",
        ],
      },
      "zh-CN": {
        title: "Mac 应用的欢迎流程会介绍你的智能体",
        changes: [
          "Mac 应用的欢迎流程新增了第三个画面：介绍这台 Mac 上已有的智能体（智能体经理、项目经理和 Browser Ben；Mac 上的 Codex 已登录 ChatGPT 套餐时还有 Codex Ada，Mac 上装有 Claude Code 时还有 Claude Code Cody），并用与智能体总部相同的组织图显示你和你的智能体。点选智能体可以查看其职责，从下方列表添加的专家也会出现在图中。选择一个专家，即可查看它能做什么，也可以直接将它添加到这台 Mac。",
          "选择模型的画面现在是并排的两张卡片，无需滚动即可同时看到：OpenAI（通过 Codex 使用 ChatGPT 套餐，或使用 API 密钥）和 Anthropic（使用 API 密钥）。API 密钥的输入框始终显示，并会标明是否已保存密钥。如果只保存了 Anthropic 的 API 密钥，继续时智能体会切换到 Claude 模型。由于智能体不使用 Claude Code 的登录来运行，这个画面不再列出 Claude Code；它仍显示在「设置 → 提供商」中。",
          "Mac 初始设置的三个页面中，导航按钮都会在滚动时保持在窗口底部。只有在尚未连接模型时才会显示「稍后设置」。在最后一个页面中，你和智能体的组织图更紧凑，无需滚动即可看到可以添加的专家。",
          "Mac 上装有 Claude Code 时，现在一开始就会添加 Claude Code Cody；Mac 上的 Codex 已登录 ChatGPT 套餐时，无论为智能体选择哪种模型，一开始都会添加 Codex Ada。第一次使用 Cody 前，请在 Cody 的聊天页面连接你的 Claude 账户。Ada 无需连接。此前在 Mac 应用中，添加需要安装工具的专家会被拒绝。",
          "「人才」、欢迎流程和智能体经理现在会列出可在 Mac 上使用的专家。在选择界面中，专家们会轮流跳跃。",
          "Google Workspace Sam 现在可以通过你自己的 Google 应用在 Mac 应用中使用。Google 卡片会引导你在 Google Cloud 控制台中创建一个应用，大约需要 10 分钟，每台 Mac 只需一次：把它的 Client ID 和 Client secret 粘贴到卡片上，浏览器中就会打开 Google 登录页面。登录只在你的 Mac 和 Google 之间进行。",
          "在 Mac 上登录后，如果你的项目中还有尚未启用的 Google API，Google 卡片会列出它们，并附上启用的链接。",
          "该指引的第 3 步现在会说明：在打开的 Google 页面点击“开始”(Get started)。新建的 Google Cloud 项目在该页面只显示这个按钮。",
          "在 Mac 应用中，连接卡片上的重新连接和 Money Forward クラウド経費 的登录现在会在浏览器中打开。此前，应用窗口会变成空白，并提示你允许弹出窗口。",
          "在 Mac 应用中，Zapier、Sentry 和 Money Forward クラウド会計 的登录现在会以应用自己的地址作为返回地址开始。此前 Zapier 无法开始登录。",
          "在 Mac 应用中，即使智能体用 API 密钥运行，现在也能使用 Codex Ada：无论「用此套餐运行智能体」是否开启，Ada 都使用 Mac 上的 Codex 已登录的 ChatGPT 套餐来写代码，「设置 → 提供商」中也会说明。需要智能体电脑 0.313.0。",
        ],
      },
    },
  },
  {
    id: "2026-11-24-teammate-progress-on-reply",
    kind: "app",
    date: "2026-11-24",
    copy: {
      en: {
        title: "A reply waiting on another agent shows how far it has got",
        changes: [
          "In a Project discussion or a group, an agent reply that has handed work to another agent now says on its working line what that agent is doing and how many steps have been taken so far, for example “Working with a table · 412 steps”. Opening the steps shows the same line beside the hand-off. This needs agent computer 0.311.0.",
        ],
      },
      ja: {
        title: "別のエージェントに依頼中の返信に、進み具合が表示されます",
        changes: [
          "プロジェクトのディスカッションやグループで、別のエージェントに作業を依頼している返信の作業中の行に、依頼先がいま何をしているかと、これまでのステップ数が表示されるようになりました（例：「テーブルを操作 · 412 ステップ」）。ステップを開くと、依頼の横にも同じ内容が表示されます。エージェントコンピューター 0.311.0 が必要です。",
        ],
      },
      "zh-CN": {
        title: "等待其他智能体的回复会显示进度",
        changes: [
          "在项目讨论或群组中，把工作交给另一个智能体的回复，现在会在工作中的那一行显示对方正在做什么，以及到目前为止完成了多少个步骤，例如“处理表格 · 412 个步骤”。展开步骤后，委托旁边也会显示同样的内容。需要智能体电脑 0.311.0。",
        ],
      },
    },
  },
  {
    id: "2026-11-24-wider-discussion-panel",
    kind: "app",
    date: "2026-11-24",
    copy: {
      en: {
        title: "Drag a Project’s discussion panel wider",
        changes: [
          "The discussion panel at the side of a Project used to stop at a fixed width. Drag its left edge and it now keeps growing until the page beside it is at its narrowest, so a wide screen can give most of its width to the discussion.",
          "The width you choose is remembered, as before.",
        ],
      },
      ja: {
        title: "プロジェクトのディスカッションパネルを、もっと広くできます",
        changes: [
          "プロジェクトの横に表示されるディスカッションパネルは、これまで一定の幅までしか広がりませんでした。左端をドラッグすると、隣のページが最小の幅になるところまで広げられるようになり、大きな画面では幅の大半をディスカッションに使えます。",
          "選んだ幅は、これまでどおり記憶されます。",
        ],
      },
      "zh-CN": {
        title: "项目的讨论面板可以拖得更宽",
        changes: [
          "项目旁边的讨论面板以前只能拉到固定的宽度。现在拖动它的左边缘，可以一直拉宽，直到旁边的页面缩到最窄，宽屏上可以把大部分宽度留给讨论。",
          "和以前一样，你选择的宽度会被记住。",
        ],
      },
    },
  },
  {
    id: "2026-11-24-mac-app-for-one-person",
    kind: "app",
    date: "2026-11-24",
    copy: {
      en: {
        title: "A tidier Mac app for one person, and small fixes everywhere",
        changes: [
          "In the Mac app, screens no longer talk about members, owners or sharing. A Project's settings list its agents, Keychain's two groups are named for what they hold, and Audit shows agents only.",
          "In the Mac app, agent handles are shorter (@agent-manager), the team administrator agent is no longer listed, and a new install starts with no #public group: you create groups with the agents you pick. A new install's Agent Manager no longer carries tools for listing members or sharing agents.",
          "In the Mac app, an agent's Channels page lists Lark, WeChat and Discord first. Slack, LINE, Teams, iMessage, email and phone need Agent OS Cloud, and their cards now say so.",
          "In the Mac app, groups no longer show a Reconnecting notice that never went away.",
          "In the Mac app, sending a first message before a model is connected opens the model step and keeps what you typed. Where a reply still fails for that reason, in the cloud too, the message says the agent has no model yet instead of naming an internal setting.",
          "Everywhere, a long agent name on the organization chart takes two lines instead of being cut off, and the bar at the top of a page stays on one line in a narrow window.",
          "Everywhere, Drive shows times such as 5m ago in your language, the descriptions of Lark, Google Workspace and Codex in Settings → CLI appear in Japanese and Chinese, and the running agents button says what it lists when nothing is running.",
        ],
      },
      ja: {
        title: "1 人で使う Mac アプリを整理し、全体の細かな点も修正",
        changes: [
          "Mac アプリでは、メンバー・オーナー・共有についての表示をなくしました。プロジェクト設定にはエージェントが並び、キーチェーンの 2 つのグループは中身を表す名前になり、監査にはエージェントだけが表示されます。",
          "Mac アプリでは、エージェントのハンドルが短くなり（@agent-manager）、チーム用の管理者エージェントは一覧に表示されなくなりました。新しくインストールした場合は #public グループが作られず、選んだエージェントとのグループを自分で作成します。また、新しくインストールした場合のエージェントマネージャーには、メンバー一覧やエージェント共有のツールが付きません。",
          "Mac アプリでは、エージェントの「チャネル」に Lark・WeChat・Discord が先頭に表示されます。Slack・LINE・Teams・iMessage・メール・電話は Agent OS Cloud が必要で、カードにその旨を表示します。",
          "Mac アプリで、グループに「再接続中」の表示が出たままになる問題を修正しました。",
          "Mac アプリでは、モデルを接続する前に最初のメッセージを送ると、モデルを選ぶ画面が開き、入力した内容はそのまま残ります。同じ理由で返信に失敗した場合は、クラウドでも、内部の設定名ではなく「まだモデルがありません」と表示します。",
          "全体で、組織図の長いエージェント名が途中で切れず 2 行で表示されるようになり、ウィンドウが狭いときもページ上部のバーが 1 行に収まるようになりました。",
          "全体で、ドライブの「5分前」などの時刻が表示言語に合わせて表示され、設定 → CLI の Lark・Google Workspace・Codex の説明が日本語・中国語で表示されるようになりました。実行中のエージェントのボタンは、何も実行されていないときに一覧の内容を説明します。",
        ],
      },
      "zh-CN": {
        title: "为单人使用整理了 Mac 应用，并修复了各处的小问题",
        changes: [
          "在 Mac 应用中，界面不再出现成员、所有者或共享相关的内容。项目设置中列出的是智能体，钥匙串的两个分组按其内容命名，审计中只显示智能体。",
          "在 Mac 应用中，智能体的标识更短（@agent-manager），团队用的管理员智能体不再出现在列表中。全新安装时不会创建 #public 群组：由你与自己选择的智能体创建群组。全新安装的智能体经理也不再带有查看成员列表或共享智能体的工具。",
          "在 Mac 应用中，智能体的“渠道”页面会把 Lark、WeChat 和 Discord 排在最前面。Slack、LINE、Teams、iMessage、邮件和电话需要 Agent OS Cloud，卡片上会注明这一点。",
          "在 Mac 应用中，群组不再一直显示“正在重新连接”的提示。",
          "在 Mac 应用中，在连接模型之前发送第一条消息时，会打开选择模型的步骤，并保留你输入的内容。因同样原因导致回复失败时（云端也一样），提示会说明智能体还没有模型，而不再显示内部设置的名称。",
          "在所有版本中，组织图上较长的智能体名称会显示为两行而不是被截断，窗口较窄时页面顶部的栏也保持在一行内。",
          "在所有版本中，云盘里“5分钟前”这类时间会按你的语言显示，设置 → CLI 中 Lark、Google Workspace 和 Codex 的说明会以日文和中文显示，“运行中的智能体”按钮在没有智能体运行时会说明它列出的内容。",
        ],
      },
    },
  },
  {
    id: "2026-11-20-profile-card-connect",
    kind: "app",
    date: "2026-11-20",
    copy: {
      en: {
        title: "Connect an agent’s account from its profile card in a group",
        changes: [
          "In a group, an agent’s profile card now has a Connect button beside each account that is not connected. Pressing it posts a message in the group that asks the agent to connect that account, and the agent answers with its connect card.",
          "The button appears for people who can manage that agent’s connections, and only for accounts the agent connects with a card. Its tool servers are still connected on the agent’s Connections tab.",
          "An agent’s picture also no longer disappears from its group messages while the Groups list is open.",
        ],
      },
      ja: {
        title: "グループで、エージェントのプロフィールカードからアカウントを接続できます",
        changes: [
          "グループでエージェントのプロフィールカードを開くと、未接続のアカウントの横に「接続」ボタンが表示されます。押すと、そのアカウントの接続をエージェントに頼むメッセージがグループに投稿され、エージェントが接続カードを付けて返信します。",
          "ボタンが表示されるのは、そのエージェントの接続を管理できる人だけで、エージェントがカードで接続するアカウントに限られます。ツールサーバーは、これまでどおりエージェントの「接続」タブで接続します。",
          "あわせて、グループの一覧を開いているときに、グループのメッセージからエージェントのアイコンが消える問題を直しました。",
        ],
      },
      "zh-CN": {
        title: "在群组里，可以从智能体的资料卡片连接它的账户",
        changes: [
          "在群组里打开智能体的资料卡片，尚未连接的账户旁边现在有一个“连接”按钮。点击后，会在群组里发出一条消息，请智能体连接这个账户，智能体会带着连接卡片回复。",
          "只有能管理该智能体连接的人才会看到这个按钮，而且只针对智能体用卡片连接的账户。它的工具服务器仍然在智能体的“连接”标签页里连接。",
          "另外修复了一个问题：打开群组列表时，智能体的头像会从它在群组里的消息上消失。",
        ],
      },
    },
  },
  {
    id: "2026-11-20-group-recipient-picker",
    kind: "app",
    date: "2026-11-20",
    copy: {
      en: {
        title: "Choose who a group message is for, several agents or people at once",
        changes: [
          "Above the message box in a group, the group’s agents now appear as buttons: press one or several to address your next message to them. The arrow beside them opens the full list of the group’s agents and members, with search.",
          "This replaces the single “mention” button in the message box’s toolbar and works the same way as in a Project’s chat. Typing @ still works, and whoever you mention is selected there too. With nobody selected, the message is posted to the group without asking anyone.",
        ],
      },
      ja: {
        title: "グループのメッセージの宛先を、複数のエージェントやメンバーから選べます",
        changes: [
          "グループのメッセージ入力欄の上に、そのグループのエージェントがボタンで並びます。1つでも複数でも押すと、次のメッセージの宛先になります。横の矢印を押すと、グループのエージェントとメンバーの一覧が開き、検索もできます。",
          "入力欄のツールバーにあった「メンション」ボタンに代わるもので、プロジェクトのチャットと同じ操作です。@ の入力もこれまでどおり使え、メンションした相手はここでも選択されます。誰も選ばなければ、誰にも依頼せずにグループへ投稿されます。",
        ],
      },
      "zh-CN": {
        title: "群组消息可以一次选择多个智能体或成员作为接收者",
        changes: [
          "在群组的消息输入框上方，会以按钮的形式列出这个群组的智能体。点一个或多个，下一条消息就会发给它们。旁边的箭头可以打开群组内全部智能体和成员的列表，并支持搜索。",
          "它取代了输入框工具栏里原来的“提及”按钮，用法和项目聊天相同。输入 @ 仍然可用，被提及的对象也会在这里显示为已选。不选任何人时，消息只发布到群组，不会请任何人处理。",
        ],
      },
    },
  },
  {
    id: "2026-11-20-agent-profile-card",
    kind: "app",
    date: "2026-11-20",
    copy: {
      en: {
        title: "See who an agent is, and which accounts it is connected to, from a conversation",
        changes: [
          "In a group, a project discussion or a ticket, point at an agent’s picture (or tap it on a phone) to open its profile card: its name, its description, and each account it works with.",
          "Each account shows whether it is connected and as whom, such as the Google account’s email. An account that is not connected, or needs attention, is marked in orange. You see the same accounts the agent’s chat page shows you. To connect one, ask the agent in the conversation and use the card it replies with.",
          "The agent’s picture also carries the logo of the account it works with, such as Google. An orange dot on the logo means that account is not connected yet, so you can tell without asking the agent.",
        ],
      },
      ja: {
        title: "会話の中で、エージェントの紹介と接続中のアカウントを確認できます",
        changes: [
          "グループ、プロジェクトのディスカッション、チケットで、エージェントのアイコンにカーソルを合わせる（スマートフォンではタップする）と、プロフィールカードが開きます。名前、説明、そのエージェントが使う各アカウントが表示されます。",
          "各アカウントには、接続済みかどうかと、接続中のアカウント（Google アカウントのメールアドレスなど）が表示されます。未接続のもの、確認が必要なものはオレンジで示されます。表示されるのは、そのエージェントのチャット画面で見えるアカウントと同じです。接続するには、会話の中でエージェントに頼み、返信に付くカードを使ってください。",
          "エージェントのアイコンには、使うアカウントのロゴ（Google など）も表示されます。ロゴにオレンジの点があるときは、そのアカウントがまだ接続されていません。エージェントに聞かなくても分かります。",
        ],
      },
      "zh-CN": {
        title: "在会话里查看智能体的介绍和已连接的账号",
        changes: [
          "在群组、项目讨论或工单里，把鼠标移到智能体的头像上（手机上点一下），会打开它的资料卡：名字、介绍，以及它会用到的每个账号。",
          "每个账号会显示是否已连接，以及连接的是哪个账号，例如 Google 账号的邮箱。未连接或需要处理的账号用橙色标出。你看到的账号和这个智能体的聊天页面上显示的相同。要连接账号，请在会话里向智能体提出，并使用它回复里的卡片。",
          "智能体的头像上还会显示它所用账号的标志，例如 Google。标志上有橙色圆点，表示这个账号还没有连接，不用问智能体就能看出来。",
        ],
      },
    },
  },
  {
    id: "2026-11-20-recents-lighter-selection",
    kind: "app",
    date: "2026-11-20",
    copy: {
      en: {
        title: "Lighter selection in Recents",
        changes: ["In light mode, the open chat now has a softer teal-to-blue background."],
      },
      ja: {
        title: "「最近」の選択色を淡くしました",
        changes: ["ライトモードでは、開いている会話の背景が、より淡い青緑から青へのグラデーションになりました。"],
      },
      "zh-CN": {
        title: "“最近”列表的选中色更浅",
        changes: ["在浅色模式下，当前聊天的青蓝渐变背景更淡了。"],
      },
    },
  },
  {
    id: "2026-11-20-chat-recents-cards",
    kind: "app",
    date: "2026-11-20",
    copy: {
      en: {
        title: "Recent chats are easier to scan",
        changes: [
          "In a chat, the Recents list beside the conversation now uses cards like Notifications. Each chat shows its title first, with up to two lines, and a small line under it with the time and only what helps you pick: pinned, the app it happens on (such as Lark), and Replying while the agent answers.",
          "The open chat picks up the send button’s teal-to-blue tint. An orange dot marks an unread reply. A slim scrollbar sits close to the cards. You can copy a thread ID from the chat menu or use it to find a chat in search.",
          "The chat menu (pin, rename, share, delete) sits at the end of that small line. It shows when you point at a chat, when you reach it with the Tab key, and always on touch screens.",
        ],
      },
      ja: {
        title: "最近の会話が見つけやすく",
        changes: [
          "チャットの横にある「最近」の一覧が、通知と同じようなカードで表示されるようになりました。各会話はタイトル（最大 2 行）を先頭に表示し、その下の小さな行に時刻と、会話を選ぶのに役立つ情報だけを表示します（ピン留め、Lark など会話が行われているアプリ、エージェントの回答中は「返信中」）。",
          "開いている会話の背景には、送信ボタンと同じ青緑から青への淡いグラデーションが付きます。未読の返信にはオレンジの点が付きます。細いスクロールバーがカードのすぐ横に表示されます。会話 ID はメニューからコピーでき、検索にも使えます。",
          "会話のメニュー（ピン留め、名前の変更、共有、削除）は小さな行の右端にあります。カーソルを合わせたとき、Tab キーで移動したとき、タッチ画面では常に表示されます。",
        ],
      },
      "zh-CN": {
        title: "最近的对话更容易浏览",
        changes: [
          "聊天旁的“最近”列表现在使用与通知类似的卡片。每个对话先显示标题（最多两行），下方的小行显示时间，以及有助于选择对话的信息：置顶、对话所在的应用（例如 Lark），以及智能体回答时的“回复中”。",
          "当前打开的对话采用发送按钮的青蓝渐变，色调更淡。未读回复用橙色圆点标记。卡片旁的滚动条更细，占用的空间更小。你可以从对话菜单复制会话 ID，也可以用 ID 搜索对话。",
          "对话菜单（置顶、重命名、共享、删除）位于小行的末尾。鼠标悬停、用 Tab 键移到该对话时都会显示，在触摸屏上始终显示。",
        ],
      },
    },
  },
  {
    id: "2026-11-19-fork-a-chat-from-a-reply",
    kind: "app",
    date: "2026-11-19",
    copy: {
      en: {
        title: "Fork a chat from any reply",
        changes: [
          "Under each of an agent's replies in a chat, next to the copy buttons, Fork from this reply starts a new chat with the same agent. The new chat holds the conversation up to that reply, so you can take it in another direction while the original stays as it was.",
          "The new chat opens right away, at the top of your chats, titled \"Fork:\" and the original title. Messages after the reply you forked from are left out.",
          "You can fork the chats you started. Forking needs agent computer version 0.306.0 or later; on an earlier version the button says so.",
        ],
      },
      ja: {
        title: "どの返信からでもチャットを分岐できます",
        changes: [
          "チャットでエージェントの各返信の下、コピーボタンの隣にある「この返信から新しいチャットに分岐」で、同じエージェントとの新しいチャットを始められます。新しいチャットにはその返信までの会話が入っているので、元のチャットはそのままに、別の方向へ話を進められます。",
          "新しいチャットはすぐに開き、「分岐:」と元のタイトルが付いてチャット一覧の一番上に表示されます。分岐元の返信より後のメッセージは入りません。",
          "分岐できるのは自分が始めたチャットです。分岐には、エージェントコンピューターのバージョン 0.306.0 以降が必要です。それより前のバージョンでは、ボタンを押すとその旨が表示されます。",
        ],
      },
      "zh-CN": {
        title: "可以从任意一条回复分出新聊天",
        changes: [
          "在聊天里，智能体每条回复下方、复制按钮旁边的「从这条回复分出新聊天」，会开始一个与同一智能体的新聊天。新聊天包含到这条回复为止的对话，原来的聊天保持不变，你可以换个方向继续。",
          "新聊天会立即打开，标题为「分支：」加原标题，显示在聊天列表最上方。这条回复之后的消息不会带过去。",
          "只能分出自己发起的聊天。此功能需要智能体电脑版本 0.306.0 或更高；在更早的版本上，点击按钮时会有提示。",
        ],
      },
    },
  },
  {
    id: "2026-11-19-agents-use-only-their-own-accounts",
    kind: "app",
    date: "2026-11-19",
    copy: {
      en: {
        title: "Security fix: an agent acts only with accounts connected to it",
        changes: [
          "Fixed a security problem: when a message came from a chat app such as Lark, Slack or LINE, or from someone not signed in to Agent OS, an agent with no account of its own could use the account that the owner of the agent computer had connected for themselves, before connections belonged to agents. This applied to Google Workspace, Google Business Profile, Google Ads, freee and GitHub.",
          "Fixed: an MCP connection made before connections belonged to agents could also be used by other people's agents. Now an agent uses only the accounts connected to it, and your own older connections when you are the one asking.",
          "If an agent can no longer reach one of these accounts from a chat app, connect the account on that agent's Connections tab.",
        ],
      },
      ja: {
        title: "セキュリティ修正：エージェントは自分に接続されたアカウントだけを使います",
        changes: [
          "セキュリティ上の問題を修正しました。Lark、Slack、LINE などのチャットアプリや、Agent OS にサインインしていない人からのメッセージで、自分のアカウントが接続されていないエージェントが、エージェントコンピューターのオーナーが自分用に接続していたアカウント（接続がエージェントごとになる前のもの）を使えることがありました。対象は Google Workspace、Google ビジネスプロフィール、Google 広告、freee、GitHub です。",
          "修正：接続がエージェントごとになる前に作られた MCP の接続も、他の人のエージェントから使えることがありました。今後、エージェントが使うのは自分に接続されたアカウントと、あなたが依頼したときのあなた自身の以前の接続だけです。",
          "チャットアプリからこれらのアカウントに届かなくなったエージェントは、そのエージェントの「接続」タブでアカウントを接続してください。",
        ],
      },
      "zh-CN": {
        title: "安全修复：智能体只使用连接到它自己的账号",
        changes: [
          "修复了一个安全问题：消息来自 Lark、Slack、LINE 等聊天应用，或来自没有登录 Agent OS 的人时，没有连接自己账号的智能体，可能会使用智能体电脑所有者为自己连接的账号（在连接改为按智能体保存之前连接的）。涉及 Google Workspace、Google 商家资料、Google Ads、freee 和 GitHub。",
          "修复：在连接改为按智能体保存之前创建的 MCP 连接，也可能被其他人的智能体使用。现在智能体只使用连接到它自己的账号，以及由你发起请求时你自己以前的连接。",
          "如果某个智能体从聊天应用里无法再使用这些账号，请在该智能体的「连接」标签页里连接账号。",
        ],
      },
    },
  },
  {
    id: "2026-11-19-tiktok-posting-form-layout",
    kind: "app",
    date: "2026-11-19",
    copy: {
      en: {
        title: "A roomier caption box on the TikTok posting form",
        changes: [
          "The caption editor sits beside the video preview with a live character count. On a phone it opens below the video with six lines to write in.",
          "Comments, Duet and Stitch each have a row. On wide screens they sit under the video, with audience and commercial disclosure on the right.",
          "\"Who can see this post\" opens the same menu as the rest of the app. When a choice isn't allowed, the menu says why under it.",
        ],
      },
      ja: {
        title: "TikTok の投稿フォームでキャプション欄が広くなりました",
        changes: [
          "動画の横にキャプション欄が並び、入力すると欄の右下に文字数が表示されます。スマートフォンでは動画の下に 6 行の入力欄が開きます。",
          "コメント、デュエット、Stitch を 1 行ずつ選べます。広い画面ではこの設定が動画の下に並び、右側で公開範囲と商業コンテンツの開示を設定できます。",
          "「この投稿を見られる人」は、アプリのほかの場所と同じメニューで開きます。選べない項目には、その理由がすぐ下に表示されます。",
        ],
      },
      "zh-CN": {
        title: "TikTok 发布表单的文案框更大了",
        changes: [
          "文案框位于视频预览旁，右下角实时显示字数。在手机上，文案框位于视频下方，初始高度为六行。",
          "评论、合拍和 Stitch 各占一行。宽屏上，这些选项位于视频下方，右侧可以选择可见范围并设置商业内容披露。",
          "「谁可以观看这条内容」现在打开的是和应用其他地方一样的菜单。不能选的选项下方会写明原因。",
        ],
      },
    },
  },
  {
    id: "2026-11-19-tiktok-tia-own-brand-videos",
    kind: "app",
    date: "2026-11-19",
    copy: {
      en: {
        title: "TikTok Tia posts your own videos, whatever brand they show",
        changes: [
          "Fixed: TikTok Tia asked whether your video shows or promotes Agent OS, and said TikTok's rules prohibit that. The rule only stops her from adding Agent OS branding herself. Your own video and caption may show or mention any brand, Agent OS included.",
          "When your video promotes a product or a business, she now reminds you to turn on the commercial content disclosure on the posting form.",
          "To get this, open Talent and press Update on TikTok Tia.",
        ],
      },
      ja: {
        title: "TikTok Tia が、どのブランドが映っていてもあなたの動画を投稿します",
        changes: [
          "修正：TikTok Tia が、動画に Agent OS が映っているか、宣伝しているかを尋ね、TikTok の規則で禁止されていると伝えていました。この規則が禁じているのは、Tia 自身が Agent OS のブランド表示を加えることだけです。あなた自身の動画とキャプションは、Agent OS を含め、どのブランドを映しても触れても構いません。",
          "動画が商品や事業を宣伝するものなら、投稿フォームで商用コンテンツの開示をオンにするよう、Tia が伝えるようになりました。",
          "反映するには、「人材」を開いて TikTok Tia の「更新」を押してください。",
        ],
      },
      "zh-CN": {
        title: "无论视频里出现什么品牌，TikTok Tia 都会发布你自己的视频",
        changes: [
          "修复：TikTok Tia 会询问你的视频是否展示或推广 Agent OS，并说 TikTok 的规则禁止这样做。这条规则只是不允许 Tia 自己加入 Agent OS 的品牌标识。你自己的视频和文案可以展示或提到任何品牌，包括 Agent OS。",
          "如果你的视频在推广产品或业务，她现在会提醒你在发布表单里打开商业内容披露。",
          "要获得这项更新，请打开「人才」，在 TikTok Tia 上点击「更新」。",
        ],
      },
    },
  },
  {
    id: "2026-11-19-connection-status-after-sign-in",
    kind: "app",
    date: "2026-11-19",
    copy: {
      en: {
        title: "Connections show as connected right after sign-in, in every browser",
        changes: [
          "After you connect an account such as TikTok or Google, the agent's connection chip and card now change to connected right away, even in a browser that opens the sign-in as a separate tab, such as an app's built-in browser. Before, they kept saying \"Connect\" until you reloaded the page, although the account was connected.",
        ],
      },
      ja: {
        title: "サインイン後、どのブラウザでも接続状態がすぐに反映されます",
        changes: [
          "TikTok や Google などのアカウントを接続すると、サインイン画面を別のタブで開くブラウザ（アプリ内蔵のブラウザなど）でも、エージェントの接続チップとカードがすぐに「接続済み」に変わります。これまでは、接続できていても、ページを再読み込みするまで「接続」のままでした。",
        ],
      },
      "zh-CN": {
        title: "登录后，连接状态在所有浏览器中立即更新",
        changes: [
          "连接 TikTok、Google 等账号后，即使浏览器把登录页面作为单独的标签页打开（例如应用内置的浏览器），智能体的连接标签和卡片也会立即变为已连接。此前即使已经连接成功，也要重新加载页面才会更新。",
        ],
      },
    },
  },
  {
    id: "2026-11-19-tiktok-post-width",
    kind: "app",
    date: "2026-11-19",
    copy: {
      en: {
        title: "Review and post to TikTok in chat",
        changes: ["Watch your video, edit the caption, choose an audience, and post directly from Tia’s chat. The same form also opens from its link."],
      },
      ja: {
        title: "チャットから TikTok に投稿",
        changes: ["Tia とのチャットで動画を確認し、キャプションを編集して公開範囲を選び、そのまま投稿できます。同じフォームをリンクから開くこともできます。"],
      },
      "zh-CN": {
        title: "在聊天中预览并发布 TikTok 视频",
        changes: ["在与 Tia 的对话中即可预览视频、编辑文案、选择可见范围并发布。也可以通过链接打开同一份表单。"],
      },
    },
  },
  {
    id: "2026-11-19-agreement-continue",
    kind: "app",
    date: "2026-11-19",
    copy: {
      en: {
        title: "Agreeing to the updated terms always continues",
        changes: [
          "When the Terms of Service and Privacy Policy screen opened from a page you already had open, Agree and continue could show an error instead of taking you on. It now always continues to the page you were going to, and Sign out always signs you out.",
        ],
      },
      ja: {
        title: "改定された規約への同意後、確実に続きへ進めるように",
        changes: [
          "すでに開いていたページから利用規約とプライバシーポリシーの画面が表示された場合、「同意して続ける」を押すと先へ進まずにエラーが表示されることがありました。今後は必ず移動先のページへ進み、「サインアウト」も確実にサインアウトします。",
        ],
      },
      "zh-CN": {
        title: "同意更新后的条款后可正常继续",
        changes: [
          "当服务条款和隐私政策页面是从已打开的页面中弹出时，点击「同意并继续」有时会显示错误而无法继续。现在会始终进入你原本要前往的页面，「退出登录」也会正常退出。",
        ],
      },
    },
  },
  {
    id: "2026-11-18-project-directory",
    kind: "app",
    date: "2026-11-18",
    copy: {
      en: {
        title: "See who’s on each project",
        changes: [
          "Each card on All projects shows the project’s agents and counts its people and agents separately. Project tasks are counted when there are any, and your role is shown on a project you don’t own.",
          "Point at the agents on a card to see each one’s name.",
          "On a project you own, the card has an Add members button: pick people and agents without opening the project. Admins of the agent computer also get a link there to invite someone new by email.",
        ],
      },
      ja: {
        title: "プロジェクト一覧でチーム構成を確認",
        changes: [
          "「すべてのプロジェクト」の各カードに、プロジェクトのエージェントのアイコンと、ユーザー数・エージェント数が別々に表示されます。プロジェクトタスクがあるときはその数も、自分がオーナーではないプロジェクトでは自分の役割も表示されます。",
          "カードのエージェントのアイコンにカーソルを合わせると、それぞれの名前を確認できます。",
          "自分がオーナーのプロジェクトでは、カードに「メンバーを追加」ボタンが表示され、プロジェクトを開かずにユーザーやエージェントを追加できます。エージェントコンピューターの管理者には、新しいメンバーをメールで招待するためのリンクも表示されます。",
        ],
      },
      "zh-CN": {
        title: "在项目列表中查看团队构成",
        changes: [
          "「所有项目」中的每张卡片会显示项目里的智能体头像，并分别显示人员数和智能体数。有项目任务时会显示任务数；在你不是所有者的项目上，还会显示你的角色。",
          "将鼠标悬停在卡片上的智能体头像上，可以查看每个智能体的名称。",
          "在你是所有者的项目上，卡片会显示「添加成员」按钮，无需打开项目即可添加人员和智能体。智能体电脑的管理员还会看到一个通过邮箱邀请新成员的入口。",
        ],
      },
    },
  },
  {
    id: "2026-11-18-disconnect-from-chat",
    kind: "app",
    date: "2026-11-18",
    copy: {
      en: {
        title: "Disconnect an account from the chat",
        changes: [
          "The connected accounts list above the message box now has a Disconnect button for each account you manage. You confirm first, and the dialog names the account, says when everyone who uses a shared agent loses the connection, and, for TikTok and YouTube, that what the agent got from the account is deleted from its chats.",
          "A LINE Official Account and a Lark app are still disconnected from their card on the agent's Connections tab, because disconnecting LINE also takes the agent off its LINE channel.",
        ],
      },
      ja: {
        title: "チャットからアカウントの接続を切断",
        changes: [
          "メッセージ欄の上にある接続済みのアカウント一覧で、管理しているアカウントごとに「切断」ボタンが使えるようになりました。切断の前に確認があり、対象のアカウント、共有エージェントの場合は使うすべての人が接続を使えなくなること、TikTok と YouTube の場合はエージェントがそのアカウントから取得した内容もチャットから削除されることが表示されます。",
          "LINE 公式アカウントと Lark アプリの切断は、これまでどおりエージェントの「接続」タブのカードから行います。LINE を切断するとエージェントの LINE チャネルも外れるためです。",
        ],
      },
      "zh-CN": {
        title: "在聊天中断开账号连接",
        changes: [
          "消息框上方的已连接账号列表中，你管理的每个账号现在都有「断开连接」按钮。断开前会先确认，对话框会写明是哪个账号；共享智能体会说明所有使用它的人都将失去此连接；TikTok 和 YouTube 会说明智能体从该账号获取的内容也会从聊天中删除。",
          "LINE 官方账号和 Lark 应用仍在智能体「连接」标签页的卡片上断开，因为断开 LINE 也会让智能体离开它的 LINE 渠道。",
        ],
      },
    },
  },
  {
    id: "2026-11-18-privacy-tiktok",
    kind: "app",
    date: "2026-11-18",
    copy: {
      en: {
        title: "Privacy Policy: a TikTok section",
        changes: [
          "The Privacy Policy has a new TikTok section. It explains what an agent connected to your TikTok account can read and post, the posting screen where you confirm every post, how long that screen is kept, and how to disconnect and have the data deleted.",
          "Before you continue in the web app, you are asked once to review and agree to the updated policy.",
        ],
      },
      ja: {
        title: "プライバシーポリシーにTikTokの項目を追加",
        changes: [
          "プライバシーポリシーにTikTokの項目を追加しました。TikTokアカウントに接続したエージェントが読み取れるものと投稿できるもの、毎回の投稿をあなたが確認する投稿画面とその保存期間、接続を解除してデータを削除してもらう方法を説明しています。",
          "Webアプリで続ける前に、改定したポリシーを確認して同意するよう一度だけ求められます。",
        ],
      },
      "zh-CN": {
        title: "隐私政策新增 TikTok 部分",
        changes: [
          "隐私政策新增了 TikTok 部分，说明连接到你 TikTok 账号的智能体能读取和发布什么、每次发布前由你确认的发布页面及其保存时间，以及如何断开连接并删除数据。",
          "在网页应用中继续之前，系统会请你阅读并同意更新后的政策，只需一次。",
        ],
      },
    },
  },
  {
    id: "2026-11-18-line-connect-card",
    kind: "app",
    date: "2026-11-18",
    copy: {
      en: {
        title: "Connect LINE with a card, like Google",
        changes: [
          "An agent that runs a LINE Official Account, like LINE りん, now lists LINE among its connections: a chip above the message box and a row on its Connections tab. Paste the Channel secret and a Channel access token there and choose who can chat. That also connects the agent's LINE channel and sets its webhook, so there is no separate step on the Channels tab, which keeps the settings you change later.",
          "The card in chat needs agent computer 0.301.0. From then on, the agent shows the LINE card itself when LINE isn't connected yet or you ask it to connect.",
        ],
      },
      ja: {
        title: "Google と同じく、LINE もカードで接続",
        changes: [
          "LINE りん のように LINE 公式アカウントを運用するエージェントの接続に、LINE が表示されるようになりました。メッセージ欄の上のチップと「接続」タブの行です。そこでチャネルシークレットとチャネルアクセストークンを貼り付けて誰が話せるかを選ぶと、エージェントの LINE チャネルもつながり、Webhook も設定されます。「チャネル」タブでの別の手順は不要で、後から変える設定は「チャネル」タブに残ります。",
          "チャット内のカードにはエージェントコンピューター 0.301.0 が必要です。以降は、LINE が未接続のときや接続を頼んだときに、エージェント自身が LINE のカードを表示します。",
        ],
      },
      "zh-CN": {
        title: "像 Google 一样用卡片连接 LINE",
        changes: [
          "像 LINE りん 这样运营 LINE 官方账号的智能体，现在会在连接中显示 LINE：消息框上方的标签，以及「连接」标签页中的一行。在那里粘贴 Channel secret 和 Channel access token 并选择谁可以对话，智能体的 LINE 渠道也会随之接通并设置好 Webhook。不需要再到「渠道」标签页另做一步，之后会改的设置仍在「渠道」标签页。",
          "聊天中的卡片需要智能体电脑 0.301.0。此后，当 LINE 尚未连接或你请它连接时，智能体会自己显示 LINE 卡片。",
        ],
      },
    },
  },
  {
    id: "2026-11-18-legal-mac-app-and-cloud",
    kind: "app",
    date: "2026-11-18",
    copy: {
      en: {
        title: "Updated Privacy Policy and Terms for the Mac app and Agent OS Cloud",
        changes: [
          "The Privacy Policy and Terms of Service now describe the two forms of Agent OS: the free Mac app, where everything stays on your Mac and we receive none of it, and the paid Agent OS Cloud, with an agent computer that stays on and agents you can share with other people.",
          "They explain your own AI accounts and keys, shared agents and how their use counts toward the usage of the agent owner, and what each Google connection can read or change, including where its sign-in is kept.",
          "Before you continue in the web app, you are asked once to review and agree to the new versions. The version, language and time of your agreement are saved to your account.",
        ],
      },
      ja: {
        title: "MacアプリとAgent OS Cloudに合わせてプライバシーポリシーと利用規約を改定",
        changes: [
          "プライバシーポリシーと利用規約で、Agent OSの2つの形を説明するようになりました。すべてがあなたのMacにとどまり当社が何も受け取らない無料のMacアプリと、動き続けるエージェントコンピューターと他の人と共有できるエージェントを備えた有料のAgent OS Cloudです。",
          "ご自身のAIアカウントとキー、共有エージェントとその利用がオーナーの利用量に含まれること、各Google接続が読み取り・変更できるものとサインイン情報の保存場所を説明しています。",
          "Webアプリで続ける前に、新しい版を確認して同意するよう一度だけ求められます。同意した版・言語・日時はアカウントに保存されます。",
        ],
      },
      "zh-CN": {
        title: "隐私政策和服务条款更新：Mac 应用与 Agent OS Cloud",
        changes: [
          "隐私政策和服务条款现在说明 Agent OS 的两种形式：免费的 Mac 应用，一切都留在你的 Mac 上，我们不会收到任何内容；以及付费的 Agent OS Cloud，提供持续在线的智能体电脑和可与他人共享的智能体。",
          "其中说明了你自己的 AI 账号和密钥、共享的智能体及其使用如何计入所有者的用量，以及每个 Google 连接能读取或更改什么、登录信息保存在哪里。",
          "在网页应用中继续之前，系统会请你阅读并同意新版本，只需一次。同意的版本、语言和时间会保存在你的账号中。",
        ],
      },
    },
  },
  {
    id: "2026-11-18-line-setup-steps",
    kind: "app",
    date: "2026-11-18",
    copy: {
      en: {
        title: "LINE setup steps start from the Official Account Manager",
        changes: [
          "Connecting LINE to an agent now starts the way LINE works today: create the LINE Official Account in the LINE Official Account Manager and turn on its Messaging API there, then copy the Channel secret and a Channel access token from the LINE Developers Console. The form links to both. Since September 2024, the Developers Console can no longer create Messaging API channels itself.",
        ],
      },
      ja: {
        title: "LINE の接続手順を LINE公式アカウントマネージャーから始める形に",
        changes: [
          "エージェントへの LINE 接続の手順を、現在の LINE の仕組みに合わせました。LINE公式アカウントマネージャーで LINE 公式アカウントを作成して Messaging API を有効にし、LINE Developers コンソールからチャネルシークレットとチャネルアクセストークンをコピーします。フォームから両方を開けます。2024 年 9 月以降、LINE Developers コンソールでは Messaging API チャネルを直接作成できません。",
        ],
      },
      "zh-CN": {
        title: "LINE 连接步骤改为从官方账号管理后台开始",
        changes: [
          "为智能体连接 LINE 的步骤已按 LINE 目前的流程更新：在 LINE 官方账号管理后台创建 LINE 官方账号并启用 Messaging API，然后从 LINE Developers 控制台复制 Channel secret 和 Channel access token。表单中附有这两个后台的链接。自 2024 年 9 月起，LINE Developers 控制台已不能直接创建 Messaging API Channel。",
        ],
      },
    },
  },
  {
    id: "2026-11-18-google-calendar-docs-specialist",
    kind: "app",
    date: "2026-11-18",
    copy: {
      en: {
        title: "A new specialist for Google Calendar, Docs, Sheets and more",
        changes: [
          "Google Calendar & Docs Gina, new in the Talent pool, works with your Google Calendar, Tasks, Docs, Sheets, Slides, Forms and Contacts: checking and booking meetings, keeping task lists, drafting Docs, filling in Sheets, building Slides, and setting up Forms and reading their answers.",
          "Her Google sign-in asks for less than Google Workspace Sam: no Gmail, and in Drive only the files she creates or you open with her. For a file you already have, send her its link. For email or your whole Drive, add Sam.",
          "When an agent runs on a personal ChatGPT plan, connecting a Google account to it (Calendar & Docs, YouTube, Business Profile or Google Ads) now first asks you to confirm that model training is off for that ChatGPT account. Google doesn’t allow its data to be used to train AI models.",
        ],
      },
      ja: {
        title: "Google カレンダー・ドキュメントなどを扱う新しいスペシャリスト",
        changes: [
          "タレントプールに加わった Google カレンダー & ドキュメント Gina が、Google カレンダー・ToDo リスト・ドキュメント・スプレッドシート・スライド・フォーム・連絡先を扱います。会議の確認と予約、ToDo リストの管理、ドキュメントの下書き、スプレッドシートへの入力、スライドの作成、フォームの作成と回答の確認ができます。",
          "Google 接続で求める権限は Google Workspace Sam より少なく、Gmail は含まれず、ドライブは Gina が作成したファイルと、あなたが Gina と一緒に開いたファイルだけです。お持ちのファイルは、リンクを送ってください。メールやドライブ全体が必要な場合は Sam を追加してください。",
          "個人の ChatGPT プランで動くエージェントに Google アカウント（カレンダー & ドキュメント、YouTube、ビジネス プロフィール、Google 広告）を接続するときは、先にその ChatGPT アカウントでモデルの学習がオフになっていることの確認を求めるようになりました。Google は、そのデータを AI モデルの学習に使うことを認めていません。",
        ],
      },
      "zh-CN": {
        title: "处理 Google 日历、文档等应用的新专家",
        changes: [
          "人才库新加入的 Google 日历和文档 Gina 可以处理你的 Google 日历、Tasks、文档、表格、幻灯片、表单和通讯录：查看和预订会议、维护任务清单、起草文档、填写表格、制作幻灯片，以及创建表单并查看回复。",
          "她的 Google 连接要求的权限比 Google Workspace Sam 少：不包括 Gmail，云端硬盘中也只包括她创建的文件，以及你和她一起打开的文件。已有的文件，请把链接发给她。需要邮件或整个云端硬盘时，请添加 Sam。",
          "当智能体使用个人 ChatGPT 套餐运行时，为它连接 Google 账号（日历和文档、YouTube、商家资料或 Google Ads）前，现在会先请你确认该 ChatGPT 账号已关闭模型训练。Google 不允许将其数据用于训练 AI 模型。",
        ],
      },
    },
  },
  {
    id: "2026-11-18-auto-update-slow-start",
    kind: "app",
    date: "2026-11-18",
    copy: {
      en: {
        title: "Automatic updates wait out a slow start",
        changes: [
          "When an agent computer takes unusually long to start during an automatic update, the update now waits for it. Before, it undid the update, turned automatic updates off for that computer, and held the update back from everyone else. An update that really fails is still undone as before.",
        ],
      },
      ja: {
        title: "自動更新が、遅い起動を待つように",
        changes: [
          "自動更新中にエージェントコンピューターの起動がいつもより遅いとき、更新はその起動を待つようになりました。これまでは更新を取り消し、そのコンピューターの自動更新をオフにして、ほかのコンピューターへの更新も止めていました。本当に失敗した更新は、これまでどおり取り消されます。",
        ],
      },
      "zh-CN": {
        title: "自动更新会等待较慢的启动",
        changes: [
          "自动更新期间，如果智能体电脑启动得比平时慢，更新现在会等待它启动。以前会撤销更新、关闭这台电脑的自动更新，并暂停向其他电脑推送这次更新。真正失败的更新仍会像以前一样被撤销。",
        ],
      },
    },
  },
  {
    id: "2026-11-18-gpt-6-2-models",
    kind: "app",
    date: "2026-11-18",
    copy: {
      en: {
        title: "GPT-6.2 in the model picker, and new managers start on GPT-6.2 Sol",
        changes: [
          "You can now pick GPT-6.2 Astra or GPT-6.2 Sol for an agent, on your OpenAI API key or your connected ChatGPT subscription. They work on every agent computer. Codex Ada's model menu lists them too.",
          "On a new agent computer, the 管理者, Agent Manager and Project Manager now start on GPT-6.2 Sol. The same goes for a new member's managers on an existing agent computer. Specialists and the agents you create still start on GPT-6.1 Terra, and the agents you already have keep their model.",
        ],
      },
      ja: {
        title: "モデルの選択肢に GPT-6.2 を追加、新しいマネージャーは GPT-6.2 Sol で開始",
        changes: [
          "エージェントのモデルとして GPT-6.2 Astra または GPT-6.2 Sol を選べるようになりました。OpenAI の API キーでも、接続済みの ChatGPT サブスクリプションでも使え、すべてのエージェントコンピューターで動作します。Codex Ada のモデルメニューにも追加しました。",
          "新しいエージェントコンピューターの管理者、エージェントマネージャー、プロジェクトマネージャーは GPT-6.2 Sol で始まるようになりました。既存のエージェントコンピューターでも、新しいメンバーのマネージャーは同様です。スペシャリストと、作成するエージェントはこれまでどおり GPT-6.1 Terra で始まり、既存のエージェントのモデルは変わりません。",
        ],
      },
      "zh-CN": {
        title: "模型选择中新增 GPT-6.2，新的经理从 GPT-6.2 Sol 开始",
        changes: [
          "现在可以为智能体选择 GPT-6.2 Astra 或 GPT-6.2 Sol，使用你的 OpenAI API 密钥或已连接的 ChatGPT 订阅均可，所有智能体电脑都能使用。Codex Ada 的模型菜单中也已加入。",
          "新智能体电脑上的管理者、智能体经理和项目经理现在使用 GPT-6.2 Sol。现有智能体电脑上新成员的经理也是如此。专员和你创建的智能体仍从 GPT-6.1 Terra 开始，现有智能体的模型保持不变。",
        ],
      },
    },
  },
  {
    id: "2026-11-17-agent-send-email-fixed",
    kind: "app",
    date: "2026-11-17",
    copy: {
      en: {
        title: "Email sent by agents now arrives",
        changes: [
          "Email an agent sent with Send email was refused and never delivered, because the sender line was written wrong. It now goes out from Agent OS with the agent's name in front, for example Sana (Agent OS). Nothing to update: it works on every agent computer.",
        ],
      },
      ja: {
        title: "エージェントが送るメールが届くように",
        changes: [
          "「メールを送信」でエージェントが送ったメールは、差出人の書き方に誤りがあったため受け付けられず、届いていませんでした。今後は Agent OS から、エージェント名を添えて（例：Sana (Agent OS)）送信されます。更新は不要で、すべてのエージェントコンピューターで使えます。",
        ],
      },
      "zh-CN": {
        title: "智能体发送的邮件现在可以送达",
        changes: [
          "智能体通过“发送邮件”发出的邮件，因发件人一栏写法有误而被拒收，一直没有送达。现在邮件会从 Agent OS 发出，并在前面带上智能体的名字，例如 Sana (Agent OS)。无需更新，所有智能体电脑都可使用。",
        ],
      },
    },
  },
  {
    id: "2026-11-17-ask-user-free-text",
    kind: "app",
    date: "2026-11-17",
    copy: {
      en: {
        title: "Answer an agent question in your own words",
        changes: [
          "When an agent asks a question with two or more choices, the question card now always has a box to write your own answer. Some agents turned the box off, which left only their choices. Questions that are waiting now get the box too.",
          "A card with a single button, like Done after a sign-in, stays a single click.",
        ],
      },
      ja: {
        title: "エージェントの質問に自分の言葉で答えられるように",
        changes: [
          "エージェントが選択肢 2 つ以上の質問をしたとき、質問カードには必ず自由に答えを書く欄が表示されるようになりました。これまでは一部のエージェントがこの欄をオフにしていて、選択肢からしか選べないことがありました。回答待ちの質問にも欄が表示されます。",
          "サインイン後の「完了」のようにボタンが 1 つだけのカードは、これまでどおりワンクリックです。",
        ],
      },
      "zh-CN": {
        title: "可以用自己的话回答智能体的问题",
        changes: [
          "当智能体提出有两个或更多选项的问题时，问题卡片现在总会提供一个输入框，让你写下自己的回答。此前有些智能体关闭了这个输入框，只能从选项中选择。正在等待回答的问题也会显示输入框。",
          "只有一个按钮的卡片（例如登录后的“完成”）仍然只需点击一次。",
        ],
      },
    },
  },
  {
    id: "2026-11-17-line-group-replies",
    kind: "app",
    date: "2026-11-17",
    copy: {
      en: {
        title: "Let a LINE agent answer in groups",
        changes: [
          "A connected LINE account on an agent's Channels tab has a new switch, Answer in groups. When it is on, anyone in a LINE group the account is in can @-mention the agent and get an answer. It starts off and needs agent computer 0.296.0.",
        ],
      },
      ja: {
        title: "LINE のエージェントがグループで回答できる設定",
        changes: [
          "エージェントの「チャネル」タブで、接続中の LINE アカウントに「グループで回答」のスイッチが加わりました。オンにすると、アカウントが参加している LINE グループの誰でもエージェントを @メンションして回答を受け取れます。最初はオフで、エージェントコンピューター 0.296.0 が必要です。",
        ],
      },
      "zh-CN": {
        title: "让 LINE 智能体在群组中回答",
        changes: [
          "在智能体的“渠道”标签页中，已连接的 LINE 账号新增了“在群组中回答”开关。开启后，账号所在 LINE 群组中的任何人都可以 @提及智能体并得到回答。默认关闭，需要智能体电脑 0.296.0。",
        ],
      },
    },
  },
  {
    id: "2026-11-17-agent-tablet-tabs",
    kind: "app",
    date: "2026-11-17",
    copy: {
      en: {
        title: "Scrollable agent tabs on tablets",
        changes: [
          "Agent pages now show a horizontally scrolling tab row at tablet widths. Phones keep the section picker, and wide panels keep the sidebar. The selected tab stays in view when you change sections or resize the panel.",
        ],
      },
      ja: {
        title: "タブレット幅ではエージェントのタブを横スクロール",
        changes: [
          "エージェント画面がタブレット程度の幅のとき、タブを横スクロールできるようになりました。スマートフォンでは切り替えメニュー、広い画面ではサイドバーを使います。タブを切り替えたり表示領域の幅を変えたりすると、選択中のタブが見える位置までスクロールします。",
        ],
      },
      "zh-CN": {
        title: "平板宽度下可横向滚动智能体标签页",
        changes: [
          "智能体页面在平板宽度下显示可横向滚动的标签栏。手机保留分组选择菜单，宽屏保留侧边栏。切换标签页或调整页面区域宽度时，选中的标签会自动滚动到可见位置。",
        ],
      },
    },
  },
  {
    id: "2026-11-17-claude-reads-chat-files",
    kind: "app",
    date: "2026-11-17",
    copy: {
      en: {
        title: "Agents on a Claude model can read pictures and PDFs",
        changes: [
          "An agent set to a Claude model could not open a picture or PDF in its conversation, and the whole reply failed with \"This URL is disallowed by the website's robots.txt file\". This happened in web chat and in chat apps.",
          "In a chat-app group, files from the last 12 hours are shown to the agent again on every mention, so one picture made later messages without files fail too. Claude can now fetch these files, and those messages are answered.",
          "The file links still open only with their signature, and search engines are told not to index them.",
        ],
      },
      ja: {
        title: "Claude モデルのエージェントが画像と PDF を読めるように",
        changes: [
          "Claude モデルに設定したエージェントは、会話内の画像や PDF を開けず、返信全体が「This URL is disallowed by the website's robots.txt file」というエラーで失敗していました。Web チャットでもチャットアプリでも起きていました。",
          "チャットアプリのグループでは、直近 12 時間のファイルがメンションのたびにエージェントへ再度渡されるため、画像が 1 枚あるだけで、ファイルのない後続のメッセージも失敗していました。Claude がこれらのファイルを取得できるようになり、こうしたメッセージにも返信します。",
          "ファイルのリンクは引き続き署名付きでなければ開けず、検索エンジンにはインデックスしないよう指示しています。",
        ],
      },
      "zh-CN": {
        title: "使用 Claude 模型的智能体可以读取图片和 PDF",
        changes: [
          "设置为 Claude 模型的智能体无法打开对话中的图片或 PDF，整条回复会以“This URL is disallowed by the website's robots.txt file”错误失败。网页聊天和聊天应用中都会出现。",
          "在聊天应用的群组中，最近 12 小时的文件会在每次提及时再次交给智能体，因此只要有一张图片，之后不带文件的消息也会失败。现在 Claude 可以获取这些文件，这些消息也会得到回复。",
          "文件链接仍然必须带签名才能打开，并且会告知搜索引擎不要将其编入索引。",
        ],
      },
    },
  },
  {
    id: "2026-11-17-agent-overview-tab",
    kind: "app",
    date: "2026-11-17",
    copy: {
      en: {
        title: "A clearer Overview tab for each agent",
        changes: [
          "An agent's Overview now shows its instructions with their line breaks, so a list of rules reads as a list. Show more opens the rest in place.",
          "Capabilities lists the agent's tools, skills and MCP clients by name, the same way its chat page does. Click a tool or a skill to read what it does.",
          "On a wide window the Details card (status, model, version) sits beside the profile. The model and the version open their tabs.",
          "Removed two notes that were the same on every agent. One of them said sensitive commands need approval, which agent computers do not ask for.",
          "In the tab list, Versions has its own icon (it shared one with Subagents), and the last group is named Management. The sidebar scrolls to the tab you open.",
          "Related tabs sit together: Tools, Skills and Subagents, followed by Connections and Channels. LLM is now called Model to match the Details card.",
          "The selected tab appears as a raised card with rounded corners and a subtle shadow, matching the main sidebar on desktop and mobile.",
          "All fourteen agent tabs now use matching custom icons. Subagents, tests and versions use the same symbols in their related page content.",
          "Clone sits beside Remix on the agent page. Clone makes a private copy of the saved configuration and opens it directly; Remix helps you customize a new agent with your Agent Manager. Connected accounts and conversation history aren't cloned.",
          "On narrow agent pages, a compact header keeps Chat beside the name and puts Clone and Remix in the action menu. A grouped section picker replaces the sidebar based on the panel width, leaving more room for content.",
        ],
      },
      ja: {
        title: "エージェントの「概要」タブを見やすく",
        changes: [
          "エージェントの「概要」で、指示が改行を保ったまま表示されるようになりました。箇条書きのルールを箇条書きのまま読めます。「もっと表示」で続きをその場で開けます。",
          "「機能」には、ツール・スキル・MCPクライアントがチャット画面と同じ名前で並びます。ツールやスキルをクリックすると、その説明を確認できます。",
          "広い画面では、「詳細」カード（ステータス・モデル・バージョン）がプロフィールの横に表示されます。モデルとバージョンから、それぞれのタブを開けます。",
          "すべてのエージェントで同じ内容だった 2 つの説明を削除しました。そのうち 1 つは「機密性の高いコマンドには承認が必要」という内容でしたが、エージェントコンピューターはこの承認を求めません。",
          "タブ一覧では、「バージョン」に専用のアイコンが付きました（これまで「サブエージェント」と同じでした）。最後のグループ名は「管理」になりました。開いたタブが見える位置までサイドバーがスクロールします。",
          "関連するタブをまとめ、「ツール」「スキル」「サブエージェント」の後に「接続」「チャネル」を並べました。「LLM」は「詳細」カードと同じ「モデル」に名前を変更しました。",
          "選択中のタブを、メインサイドバーと同じ角丸と控えめな影のあるカードで表示します。パソコンでもスマートフォンでも同じスタイルです。",
          "エージェントの全14タブのアイコンを、統一されたカスタムデザインに揃えました。サブエージェント・テスト・バージョンは、関連する画面内でも同じアイコンを使います。",
          "エージェント画面の「リミックス」の隣に「クローン」を追加しました。「クローン」は保存済み設定から自分専用の複製を作成して開きます。「リミックス」はエージェントマネージャーと相談して新しいエージェントをカスタマイズします。接続済みアカウントと会話履歴は複製されません。",
          "幅の狭いエージェント画面では、ヘッダーをコンパクトにし、名前の横にチャット、操作メニューにクローンとリミックスを配置しました。表示領域の幅に応じてサイドバーがグループ別の切り替えメニューになり、内容を広く表示できます。",
        ],
      },
      "zh-CN": {
        title: "智能体的“概览”标签页更易读",
        changes: [
          "智能体的“概览”现在会保留指令中的换行，规则列表按列表显示。点击“展开”即可在原处查看其余内容。",
          "“能力”按名称列出工具、技能和 MCP 客户端，与聊天页面的显示一致。点击工具或技能可查看其说明。",
          "在宽屏上，“详情”卡片（状态、模型、版本）显示在个人资料旁边。点击模型或版本可打开对应的标签页。",
          "删除了两条在所有智能体上内容相同的说明。其中一条写着“敏感命令需要审批”，而智能体电脑并不会要求这项审批。",
          "在标签页列表中，“版本”有了自己的图标（此前与“子智能体”相同），最后一组改名为“管理”。侧边栏会滚动到你打开的标签页。",
          "相关标签页现在相邻排列：“工具”“技能”“子智能体”之后是“连接”和“渠道”。“LLM”改名为“模型”，与“详情”卡片保持一致。",
          "选中的标签页现在显示为带圆角和柔和阴影的卡片，与主侧边栏的样式一致，适用于桌面和手机。",
          "智能体的全部14个标签页现在使用风格统一的定制图标。子智能体、测试和版本在相关页面内容中也使用相同的图标。",
          "智能体页面的“再创作”旁新增了“克隆”。克隆会根据已保存的配置创建私有副本并直接打开；再创作则通过智能体管理器定制新智能体。已连接的账户和对话记录不会被克隆。",
          "智能体页面较窄时，紧凑的页头将聊天按钮放在名称旁，克隆和再创作收进操作菜单。侧边栏根据页面区域的宽度切换为分组选择菜单，为内容留出更多空间。",
        ],
      },
    },
  },
  {
    id: "2026-11-17-channel-card-clearer",
    kind: "app",
    date: "2026-11-17",
    copy: {
      en: {
        title: "A clearer LINE and iMessage card",
        changes: [
          "LINE and iMessage settings now show the connected account in the header and explain who can chat in two short choices. Selected outlines and switches use the same colors as the chat send button. The command switch sits inside \"Anyone\"; its access warning stays visible when on, with technical details available to expand.",
          "Your personal LINE link is labeled \"LINE notifications for you\" and marked optional, with its role in members-only chat explained. Phone linking has its own section. Manual LINE webhook setup and iMessage connection details are collapsed until needed.",
          "These choices save as soon as you pick one, and now say \"Saved\". Before, closing and reopening the card showed the earlier choice until the page was reloaded, so a saved setting looked unsaved.",
        ],
      },
      ja: {
        title: "LINE・iMessage のカードを分かりやすく",
        changes: [
          "LINE・iMessage の設定では、接続中のアカウントをヘッダーに表示し、チャットできる相手を短い説明付きの 2 つの選択肢で選べます。選択中の枠線とスイッチは、チャットの送信ボタンと同じ配色になりました。コマンドのスイッチは「誰でも」の中にあり、オンの間はアクセス範囲の注意を表示します。技術的な詳細は開いて確認できます。",
          "自分の LINE の連携は「あなたへの LINE 通知」として任意の設定であることを示し、メンバー限定のチャットにも必要なことを説明します。電話番号の連携にも専用の欄があります。LINE の Webhook 手動設定と iMessage の接続詳細は、必要なときに開けます。",
          "これらの選択は選んだ時点で保存され、「保存しました」と表示されるようになりました。これまではカードを閉じて開き直すと、ページを再読み込みするまで前の選択が表示され、保存した設定が保存されていないように見えていました。",
        ],
      },
      "zh-CN": {
        title: "更清楚的 LINE 和 iMessage 卡片",
        changes: [
          "LINE 和 iMessage 设置现在在顶部显示已连接的账号，并用两个带简短说明的选项选择谁可以聊天。选中项的边框和开关采用与聊天发送按钮相同的配色。命令开关位于“任何人”选项内，开启时始终显示访问范围提醒，技术细节可展开查看。",
          "个人 LINE 关联现在标为“发给你的 LINE 通知”，注明为可选，并说明它也用于仅限成员的聊天。手机号关联有独立区域。LINE 的 Webhook 手动设置和 iMessage 连接详情默认收起，可按需展开。",
          "这些选项在选择时就会保存，现在会显示“已保存”。此前关闭再打开卡片时，在刷新页面之前显示的仍是之前的选择，已保存的设置看起来像没有保存。",
        ],
      },
    },
  },
  {
    id: "2026-11-17-visitor-commands-setting",
    kind: "app",
    date: "2026-11-17",
    copy: {
      en: {
        title: "Choose whether a public LINE or iMessage agent can run commands",
        changes: [
          "On an agent's Channels tab, a LINE or iMessage account open to anyone now asks one more question: can the agent run commands for people outside the team? It starts at No. Yes needs agent computer 0.295.0, and the release notes for that version say what those commands can reach.",
        ],
      },
      ja: {
        title: "公開の LINE・iMessage エージェントがコマンドを実行できるかを選択",
        changes: [
          "エージェントの「チャネル」タブで、誰でも連絡できる LINE・iMessage のアカウントに質問が一つ増えました。チーム外の人のためにエージェントがコマンドを実行できるかどうかです。最初は「いいえ」です。「はい」にするにはエージェントコンピューター 0.295.0 が必要で、そのコマンドが何に届くかは同バージョンのリリースノートに書いてあります。",
        ],
      },
      "zh-CN": {
        title: "选择公开的 LINE 或 iMessage 智能体能否运行命令",
        changes: [
          "在智能体的“渠道”标签页中，任何人都能联系的 LINE 或 iMessage 账号多了一个问题：智能体可以为团队外的人运行命令吗？默认是“不可以”。选择“可以”需要智能体电脑 0.295.0，这些命令能访问什么，见该版本的发行说明。",
        ],
      },
    },
  },
  {
    id: "2026-11-16-inbox-agent-owner",
    kind: "app",
    date: "2026-11-16",
    copy: {
      en: {
        title: "See who owns the agent in a shared chat",
        changes: [
          "When a chat in your Inbox is with another member's agent, such as a chat a teammate shared with you, the header shows the owner's photo on the agent's icon and the owner's name next to the agent. Two members' agents with the same name are no longer easy to mix up.",
        ],
      },
      ja: {
        title: "共有されたチャットのエージェントの持ち主を表示",
        changes: [
          "受信箱で開いたチャットのエージェントが他のメンバーのものである場合（メンバーから共有されたチャットなど）、ヘッダーのエージェントのアイコンに持ち主の写真を、エージェント名の横に持ち主の名前を表示するようになりました。同じ名前の別のメンバーのエージェントと見分けやすくなります。",
        ],
      },
      "zh-CN": {
        title: "在共享的聊天中显示智能体的所有者",
        changes: [
          "在收件箱中打开的聊天如果是与其他成员的智能体进行的（例如成员共享给你的聊天），标题栏会在智能体图标上显示所有者的头像，并在智能体名称旁显示所有者的名字。同名的不同成员的智能体不再容易混淆。",
        ],
      },
    },
  },
  {
    id: "2026-11-16-project-chat-several-recipients",
    kind: "app",
    date: "2026-11-16",
    copy: {
      en: {
        title: "Ask several agents at once in a Project chat",
        changes: [
          "The agent buttons above a Project's message box now select several agents and members at once. Each one answers the same message.",
          "Typing @ and a name selects that agent's button, and deleting the @ clears it. Clearing a button also removes its @ from your message, so the buttons always show who the message is for.",
        ],
      },
      ja: {
        title: "プロジェクトのチャットで複数のエージェントに同時に依頼",
        changes: [
          "プロジェクトの入力欄の上にあるエージェントのボタンで、複数のエージェントやメンバーを同時に選べるようになりました。選んだ全員が同じメッセージに回答します。",
          "@ と名前を入力するとそのエージェントのボタンが選択され、@ を消すと選択も外れます。ボタンの選択を外すとメッセージ内の @ も消えるため、ボタンには常にメッセージの宛先が表示されます。",
        ],
      },
      "zh-CN": {
        title: "在项目聊天中同时询问多个智能体",
        changes: [
          "项目消息框上方的智能体按钮现在可以同时选择多个智能体和成员，每个被选中的对象都会回复同一条消息。",
          "输入 @ 和名称会选中对应智能体的按钮，删除 @ 则取消选中。取消选中按钮时，消息中的 @ 也会一并删除，因此按钮始终显示这条消息的接收者。",
        ],
      },
    },
  },
  {
    id: "2026-11-16-test-version-updates",
    kind: "app",
    date: "2026-11-16",
    copy: {
      en: {
        title: "Test versions are clearly marked",
        changes: [
          "An agent computer running a version newer than the current release now shows Test version and its installed release notes, instead of offering an older version as an update. Manual and automatic updates also skip older releases.",
        ],
      },
      ja: {
        title: "テスト版をわかりやすく表示",
        changes: [
          "現在のリリース版より新しいバージョンで動作しているエージェントコンピューターには、古いバージョンへの更新案内に代わり「テスト版」とインストール済みバージョンの更新内容を表示します。手動・自動アップデートでも、古いバージョンには戻りません。",
        ],
      },
      "zh-CN": {
        title: "清晰标识测试版",
        changes: [
          "智能体电脑运行的版本高于当前发布版本时，现在会显示“测试版”和已安装版本的更新说明，不再将旧版本提示为可用更新。手动和自动更新也会跳过旧版本。",
        ],
      },
    },
  },
  {
    id: "2026-11-16-manual-update-notice",
    kind: "app",
    date: "2026-11-16",
    copy: {
      en: {
        title: "A clearer notice for manual updates",
        changes: [
          "Turning off automatic updates now shows a compact notice explaining how to get security fixes and improvements manually. The extra reminder about an update finishing appears only while an update is in progress.",
        ],
      },
      ja: {
        title: "手動アップデートの案内をすっきりと",
        changes: [
          "自動アップデートをオフにすると、セキュリティ修正や改善を手動で適用する方法をコンパクトに表示します。進行中のアップデートに関する補足は、実際に更新中のときだけ表示します。",
        ],
      },
      "zh-CN": {
        title: "更简洁的手动更新提示",
        changes: [
          "关闭自动更新后，会以简洁的提示说明如何手动获取安全修复和改进。只有更新正在进行时，才会显示更新将继续完成的补充说明。",
        ],
      },
    },
  },
  {
    id: "2026-11-16-talent-pool-update-list",
    kind: "app",
    date: "2026-11-16",
    copy: {
      en: {
        title: "Specialist updates are listed at the top of the Talent pool",
        changes: [
          "When specialists you added have a newer version, the Talent pool now lists them at the top under Updates. Each row shows the version it moves to and what the update brings, with an Update button of its own. Update all installs them one after another.",
          "If a specialist is more than one version behind, Show more lists every version it skipped. For each specialist's latest version, what the update brings is now written in Japanese and Chinese too.",
          "A row tells you when you edited that specialist's name, description, instructions or model, because updating replaces them with the new version.",
          "Cards in the Talent pool now use one button shape for Hire, Chat and Update. A specialist with an update keeps its Chat button and gains Update next to it.",
          "The Talent pool has clearer section headings and more readable release notes. Update and Update all use the same teal-to-blue gradient as Chat. On narrow screens, notes use the full row width. Updates show whether they are queued or running, and a search with no matches now explains how to try again.",
          "Opening a specialist now shows its profile card, with capabilities and example requests, instead of a system-prompt excerpt and lists of tool IDs. The wider dialog has a compact text header and keeps Hire and Chat within reach, with setup requirements and update notes still available.",
          "A specialist's details used to suggest asking your admin agent to apply only part of an update. That way no longer exists, so the details now say what an update replaces.",
        ],
      },
      ja: {
        title: "スペシャリストの更新をタレントプールの先頭に一覧表示",
        changes: [
          "追加したスペシャリストに新しいバージョンがあると、タレントプールの先頭の「アップデート」に一覧表示されます。各行に更新後のバージョンと更新内容が表示され、行ごとの「更新」ボタンで個別に更新できます。「すべて更新」は順番にまとめて更新します。",
          "複数バージョン分の更新がたまっている場合は、「もっと表示」でその間のすべてのバージョンの内容を確認できます。各スペシャリストの最新バージョンの更新内容は、日本語と中国語でも表示されるようになりました。",
          "スペシャリストの名前・説明・指示・モデルを自分で編集している場合は、その行に表示されます。更新すると新しいバージョンの内容に置き換わるためです。",
          "タレントプールのカードの「採用」「チャット」「更新」が同じ形のボタンになりました。更新のあるスペシャリストには、「チャット」の隣に「更新」が表示されます。",
          "タレントプールの見出しと更新内容を読みやすくしました。「更新」「すべて更新」ボタンは、「チャット」と同じ青緑から青へのグラデーションです。狭い画面では更新内容を行の幅いっぱいに表示します。更新の待機中・実行中も文字で表示され、検索結果がない場合には検索し直すための案内が出ます。",
          "スペシャリストを開くと、システムプロンプトの抜粋やツール ID の一覧に代わり、できることや依頼例を紹介するプロフィールカードが表示されます。ダイアログを広くし、ヘッダーは文字だけのコンパクトな表示にしました。「採用」「チャット」ボタンは常に操作できる位置にあり、セットアップに必要なものや更新内容も確認できます。",
          "スペシャリストの詳細には、管理エージェントに更新の一部だけを適用するよう依頼する案内がありました。この方法はすでに使えないため、更新で置き換わる内容の説明に変更しました。",
        ],
      },
      "zh-CN": {
        title: "专家的更新现在列在人才库顶部",
        changes: [
          "你添加的专家有新版本时，人才库顶部的“更新”会把它们列出来。每一行显示将更新到的版本和更新内容，并有各自的“更新”按钮。“全部更新”会依次安装全部更新。",
          "如果落后了不止一个版本，点击“展开”可查看中间每个版本的内容。每位专家最新版本的更新内容现在也有日语和中文。",
          "如果你修改过某位专家的名称、描述、指令或模型，该行会提示你，因为更新会把它们替换为新版本的内容。",
          "人才库卡片上的“聘用”“聊天”“更新”现在是同一种按钮样式。有更新的专家保留“聊天”，旁边多出“更新”。",
          "人才库的分区标题更清晰，更新说明更易读。“更新”和“全部更新”按钮采用与“聊天”相同的青绿到蓝色渐变。在窄屏上，更新说明占满整行宽度。更新会显示排队中或更新中，搜索无结果时也会提示如何重新查找。",
          "打开专家时，现在会显示介绍能力和示例请求的简介卡片，取代系统提示词摘录和工具 ID 列表。对话框更宽，顶部采用简洁的文字标题，“聘用”和“聊天”按钮始终易于操作，仍可查看配置要求和更新说明。",
          "专家详情中原先建议让管理智能体只应用更新的一部分。这个方式已不可用，现改为说明更新会替换哪些内容。",
        ],
      },
    },
  },
  {
    id: "2026-11-16-inbox-unread-card",
    kind: "app",
    date: "2026-11-16",
    copy: {
      en: {
        title: "Unread notifications stand out as white cards",
        changes: [
          "In Notifications, each unread notification now sits on a white card, so what you have not read yet stands out from the rest of the list. Read notifications stay flat as before.",
        ],
      },
      ja: {
        title: "未読の通知が白いカードで目立つように",
        changes: [
          "通知の一覧で、未読の通知が白いカードで表示されるようになり、まだ読んでいない通知がひと目で分かります。既読の通知はこれまで通りの表示です。",
        ],
      },
      "zh-CN": {
        title: "未读通知以白色卡片突出显示",
        changes: [
          "在通知列表中，未读通知现在显示为白色卡片，还没读的通知一眼就能看出来。已读通知的显示与以前相同。",
        ],
      },
    },
  },
  {
    id: "2026-11-16-personal-agent-computer-sign-ins",
    kind: "app",
    date: "2026-11-16",
    copy: {
      en: {
        title: "Mac app: sign in to Claude Code and GitHub on the agent computer, and a notice when a long run finishes",
        changes: [
          "Claude Code Cody in the Mac app: the Claude Code card now runs Claude Code's own sign-in. Open the link, approve on Anthropic's page, and paste the code once. You no longer paste a token, and Agent OS stores nothing for it.",
          "GitHub in the Mac app: the GitHub card signs in with the one-time code GitHub shows, so agents on your Mac can clone, push and open pull requests.",
          "Claude Code Cody and Codex Ada no longer check on a long run every 30 seconds. They tell you the run has started and end their turn; when it finishes, they come back in the same chat and report. The turn that brings them back shows as a Run finished chip.",
          "An agent computer is no longer created as a team's or as one person's: the Who is it for? choice that appeared on 2026-11-16 was removed the same day. Agent computers in the cloud keep the connections they have, the token on Cody's Claude Code card, and ChatGPT and GitHub as before.",
          "The finished-run notice needs agent computer version 0.289.0.",
        ],
      },
      ja: {
        title: "Mac アプリ：Claude Code と GitHub にエージェントコンピューター上でサインイン、長い実行の完了を通知",
        changes: [
          "Mac アプリの Claude Code Cody：Claude Code カードが Claude Code 自身のサインインを実行するようになりました。リンクを開き、Anthropic のページで承認して、コードを一度貼り付けます。トークンを貼り付ける必要はなくなり、Agent OS は何も保存しません。",
          "Mac アプリの GitHub：GitHub カードは、GitHub が表示するワンタイムコードでサインインします。Mac 上のエージェントがクローン、プッシュ、プルリクエストの作成を行えるようになります。",
          "Claude Code Cody と Codex Ada は、長い実行を 30 秒ごとに確認しなくなりました。実行を開始したことを伝えてターンを終え、実行が終わると同じチャットに戻って報告します。戻ってきたターンは「実行が完了」チップとして表示されます。",
          "エージェントコンピューターを「チーム」用と「自分だけ」用に分けて作成することはなくなりました。2026-11-16 に表示されていた「誰が使いますか？」の選択肢は、同じ日に削除しました。クラウドのエージェントコンピューターは、これまでどおりの接続（Cody の Claude Code カードのトークン、ChatGPT、GitHub）で動きます。",
          "実行完了の通知には、エージェントコンピューターのバージョン 0.289.0 が必要です。",
        ],
      },
      "zh-CN": {
        title: "Mac 应用：在智能体电脑上登录 Claude Code 和 GitHub，长时间运行结束时会通知你",
        changes: [
          "Mac 应用中的 Claude Code Cody：Claude Code 卡片现在运行 Claude Code 自己的登录。打开链接，在 Anthropic 的页面上授权，然后粘贴一次代码。你不再需要粘贴令牌，Agent OS 也不为此存储任何内容。",
          "Mac 应用中的 GitHub：GitHub 卡片使用 GitHub 显示的一次性代码登录，这样你 Mac 上的智能体就能克隆、推送并创建 Pull Request。",
          "Claude Code Cody 和 Codex Ada 不再每 30 秒查看一次长时间运行。它们会告诉你运行已经开始并结束本轮；运行结束后，它们会回到同一个聊天中汇报。把它们带回来的那一轮显示为「运行已结束」标签。",
          "创建智能体电脑时不再区分「团队」和「只有我」：2026-11-16 出现的「给谁用？」选项已在当天移除。云端的智能体电脑照旧使用原有的连接（Cody 的 Claude Code 卡片上的令牌，以及 ChatGPT 和 GitHub）。",
          "运行结束通知需要智能体电脑版本 0.289.0。",
        ],
      },
    },
  },
  {
    id: "2026-11-16-coding-agents-outside-code",
    kind: "app",
    date: "2026-11-16",
    copy: {
      en: {
        title: "Claude Code Cody and Codex Ada read outside code without running it",
        changes: [
          "Security: Claude Code Cody and Codex Ada no longer run in full auto on code from outside your team. A pull request from a fork, or a repository the connected GitHub account cannot push to, now gets a read-only run: the agent reads the code and reports on it, and nothing in it is built, installed, run or pushed. Text planted in someone else's code can no longer use a full-auto run to reach the agent's sign-ins. Work in your own repositories runs as before.",
          "If you picked someone else's project yourself and want it built or changed, the agent explains the risk and asks for your yes first. A pull request from a fork stays read-only until your team merges it.",
          "Both agents now prepare and check their working copy of a repository before a run and before a push. When a run fails, they run it again or ask you, and no longer quietly write the code by hand.",
          "Claude Code Cody 1.7.0 and Codex Ada 1.2.0 carry this. An agent whose instructions you have not edited updates by itself; an edited one is offered the update in Talent. Cody's read-only run needs a current Claude Code, so update it in Settings → CLI if Cody asks.",
        ],
      },
      ja: {
        title: "Claude Code Cody と Codex Ada は、チーム外のコードを実行せずに読みます",
        changes: [
          "セキュリティ：Claude Code Cody と Codex Ada は、チーム外のコードをフルオートで実行しなくなりました。フォークからのプルリクエストや、接続中の GitHub アカウントがプッシュできないリポジトリは、読み取り専用の実行になります。エージェントはコードを読んで報告するだけで、ビルド、インストール、実行、プッシュは一切行いません。他人のコードに仕込まれた文章が、フルオートの実行を通じてエージェントのサインイン情報に届くことはなくなりました。自分たちのリポジトリでの作業はこれまでどおりです。",
          "他人のプロジェクトをご自身で選び、ビルドや変更をしたい場合は、エージェントがリスクを説明し、先に「はい」の返事を求めます。フォークからのプルリクエストは、チームがマージするまで読み取り専用のままです。",
          "どちらのエージェントも、実行の前とプッシュの前に、リポジトリの作業コピーを自分で用意して確認するようになりました。実行が失敗したときは、もう一度実行するかユーザーに尋ね、黙って自分の手でコードを書くことはなくなりました。",
          "Claude Code Cody 1.7.0 と Codex Ada 1.2.0 がこの変更を含みます。指示を編集していないエージェントは自動で更新され、編集済みのエージェントには Talent に更新が表示されます。Cody の読み取り専用の実行には新しい Claude Code が必要です。Cody に頼まれたら、設定 → CLI で更新してください。",
        ],
      },
      "zh-CN": {
        title: "Claude Code Cody 和 Codex Ada 只读取团队之外的代码，不运行它",
        changes: [
          "安全：Claude Code Cody 和 Codex Ada 不再对团队之外的代码进行全自动运行。来自 fork 的 Pull Request，或已连接的 GitHub 账号无法推送的仓库，现在只进行只读运行：智能体读取代码并汇报，其中的任何内容都不会被构建、安装、运行或推送。别人代码里被埋下的文字，再也无法借全自动运行接触到智能体的登录凭证。在你们自己的仓库中工作与以前一样。",
          "如果是你自己选定了别人的项目，并希望构建或修改它，智能体会先说明风险，并等你明确同意。来自 fork 的 Pull Request 在团队合并之前始终只读。",
          "两个智能体现在都会在运行之前和推送之前，自己准备并检查仓库的工作副本。运行失败时，它们会重新运行或询问你，不再悄悄自己动手写代码。",
          "Claude Code Cody 1.7.0 和 Codex Ada 1.2.0 包含这些变更。未编辑过指令的智能体会自动更新；编辑过的会在 Talent 中显示可用更新。Cody 的只读运行需要较新的 Claude Code，如果 Cody 提出要求，请在设置 → CLI 中更新。",
        ],
      },
    },
  },
  {
    id: "2026-11-16-project-chat-label",
    kind: "app",
    date: "2026-11-16",
    copy: {
      en: {
        title: "Inside a Project, Project chats is now Chat",
        changes: [
          "In a Project's menu, the chats row is now called Chat and shows the agent icon. The page heading and the path at the top say Chat too. Outside a Project, the list of chats from all your Projects is still called Project chats.",
        ],
      },
      ja: {
        title: "プロジェクト内の「プロジェクトチャット」が「チャット」に",
        changes: [
          "プロジェクトのメニューで、チャットの項目名が「チャット」になり、エージェントのアイコンが付きました。ページの見出しと上部のパス表示も「チャット」です。プロジェクトの外で、すべてのプロジェクトのチャットをまとめた一覧は、これまで通り「プロジェクトチャット」です。",
        ],
      },
      "zh-CN": {
        title: "项目内的「项目聊天」改为「聊天」",
        changes: [
          "在项目菜单中，聊天这一项现在叫「聊天」，并显示智能体图标。页面标题和顶部路径也显示「聊天」。在项目之外，汇总所有项目聊天的列表仍叫「项目聊天」。",
        ],
      },
    },
  },
  {
    id: "2026-11-16-markdown-table-style",
    kind: "app",
    date: "2026-11-16",
    copy: {
      en: {
        title: "The new table style works with ordinary Markdown",
        changes: [
          "Tables in agent chat and Markdown previews now use the figure-style frame, typography and row and column dividers automatically. Ask for a table normally; no special component name is needed.",
          "Existing tables get the same styling. Chat tables keep their copy and download controls, links and formatting, and wide tables scroll within the message.",
        ],
      },
      ja: {
        title: "通常の Markdown の表にも新しいデザインを",
        changes: [
          "エージェントのチャットと Markdown プレビューの表に、図表と同じ枠線、書体、行と列の区切りを自動で適用します。特別なコンポーネント名を指定せず、いつも通り表を頼めます。",
          "過去の表にも同じデザインが適用されます。チャットの表のコピー、ダウンロード、リンク、文字の書式はそのまま使えます。幅の広い表はメッセージ内で横にスクロールできます。",
        ],
      },
      "zh-CN": {
        title: "普通 Markdown 表格也能使用新样式",
        changes: [
          "智能体聊天和 Markdown 预览中的表格会自动使用图表风格的边框、字体和行列分隔线。直接要求创建表格即可，无需指定组件名称。",
          "已有表格也会应用新样式。聊天表格保留复制、下载、链接和文字格式，较宽的表格可在消息内横向滚动。",
        ],
      },
    },
  },
  {
    id: "2026-11-16-recording-kept-until-uploaded",
    kind: "app",
    date: "2026-11-16",
    copy: {
      en: {
        title: "A meeting recording is kept until its upload finishes",
        changes: [
          "After you stop a meeting recording, this browser now keeps its copy until the recording has finished uploading. If the page closes or reloads before then, the chat offers the recording again (Attach it / Discard) instead of losing it.",
          "If a file attached to your message can no longer be opened when you send it (it was deleted, moved to the trash, or is no longer shared with you), the agent is told and asks you to attach it again, instead of answering as if it had the file.",
        ],
      },
      ja: {
        title: "会議の録音はアップロードが終わるまで保持されるように",
        changes: [
          "会議の録音を停止したあと、アップロードが完了するまでこのブラウザーに録音のコピーが残るようになりました。その前にページを閉じたり再読み込みしたりしても、録音は失われず、チャットにもう一度表示されます（「添付する」/「破棄」）。",
          "送信時に、メッセージに添付したファイルを開けなくなっていた場合（削除された、ゴミ箱に移された、共有が解除された）、エージェントにそのことが伝わり、ファイルがあるかのように答えるのではなく、もう一度添付するよう求めます。",
        ],
      },
      "zh-CN": {
        title: "会议录音会保留到上传完成",
        changes: [
          "停止会议录音后，这个浏览器现在会保留录音副本，直到录音上传完成。如果在此之前页面关闭或刷新，录音不会丢失，聊天中会再次提供它（「附加」/「放弃」）。",
          "如果发送时消息中附加的文件已无法打开（已被删除、移入回收站或不再与你共享），智能体会得知此情况，并请你重新添加，而不是当作已收到文件来回答。",
        ],
      },
    },
  },
  {
    id: "2026-11-16-draft-keeps-files",
    kind: "app",
    date: "2026-11-16",
    copy: {
      en: {
        title: "Files stay in a message you have not sent yet",
        changes: [
          "A message you were writing in chat now keeps its attached files when you leave the page or reload it. When you come back they are attachments again, ready to send. Before, only their names came back as text, and sending that sent no files, so the agent could not read them.",
          "A file that was still uploading when you left can't be kept. Its name is no longer left in the message: the message box says which file to attach again.",
        ],
      },
      ja: {
        title: "送信前のメッセージに添付ファイルが残るように",
        changes: [
          "チャットで書きかけのメッセージは、ページを離れたり再読み込みしたりしても、添付したファイルがそのまま残るようになりました。戻ると添付ファイルとして表示され、そのまま送信できます。これまではファイル名だけが文字として残り、送信してもファイルは届かず、エージェントが読めませんでした。",
          "ページを離れた時点でアップロード中だったファイルは残せません。そのファイル名がメッセージに残ることはなくなり、もう一度添付するファイルが入力欄に表示されます。",
        ],
      },
      "zh-CN": {
        title: "未发送的消息会保留附件",
        changes: [
          "在聊天中写了一半的消息，离开页面或刷新后，附加的文件现在会保留下来。回来时它们仍是附件，可以直接发送。以前只会以文字形式留下文件名，发送后并没有附带文件，智能体也就读不到。",
          "离开页面时仍在上传的文件无法保留。消息中不会再留下它的文件名，输入框会提示需要重新添加哪个文件。",
        ],
      },
    },
  },
  {
    id: "2026-11-16-page-markdown-figures",
    kind: "app",
    date: "2026-11-16",
    copy: {
      en: {
        title: "47 figure types in Pages and agent chat",
        changes: [
          "Project Pages and agent chat support 47 figure types from Markdown: callouts, decisions, checklists, tables, comparisons, scores, diagrams, charts, boards, calendars, and clocks. Timers and countdowns update while you view them; figures do not run actions or change tasks.",
          "Edit a figure's Markdown from the Page editor. The same figures appear in shared Pages and paper layouts, and their text stays in the Page when you save.",
          "In chat, a figure appears when its block finishes arriving. Copy as plain text keeps checkmarks and numeric scores. Agents learn to use these figures after the agent computer updates to version 0.288.0.",
        ],
      },
      ja: {
        title: "ページとエージェントのチャットで47種類の図表を",
        changes: [
          "プロジェクトのページとエージェントのチャットで、注記、判断の選択肢、チェックリスト、表、比較表、評価、図、グラフ、ボード、カレンダー、時計など47種類の図表を Markdown から表示できます。タイマーとカウントダウンは閲覧中に更新されます。図表が操作を実行したりタスクを変更したりすることはありません。",
          "ページエディターで図表の Markdown を編集できます。共有ページや用紙レイアウトにも同じ図表が表示され、保存後も内容はページのテキストとして残ります。",
          "チャットの図表は、ブロックの受信が完了すると表示されます。プレーンテキストでコピーしてもチェックの状態と評価の数値は残ります。エージェントが図表の使い方を学ぶには、エージェントコンピューターをバージョン 0.288.0 に更新してください。",
        ],
      },
      "zh-CN": {
        title: "项目页面和智能体聊天支持47种图表",
        changes: [
          "项目页面和智能体聊天可将 Markdown 显示为47种图表，包括提示、决策、清单、表格、对比、评分、流程图、图形、看板、日历和时钟。计时器和倒计时会在查看时更新；图表不会执行操作或修改任务。",
          "可在页面编辑器中修改图表的 Markdown。共享页面和纸张布局也会显示相同图表，保存后内容仍保留在页面文本中。",
          "聊天中的图表会在对应代码块接收完成后显示。复制为纯文本时，勾选状态和评分数值会保留。将智能体电脑更新至 0.288.0 后，智能体即可获得使用这些图表的指引。",
        ],
      },
    },
  },
  {
    id: "2026-11-16-inbox-two-panes",
    kind: "app",
    date: "2026-11-16",
    copy: {
      en: {
        title: "The Inbox opens notifications in place",
        changes: [
          "Inbox → Notifications now has two panes. The list of notifications sits in the left column, and the wide area opens what the selected one is about: the chat thread for an agent’s question, the project discussion or the group for a reply, the task for a task update. You can answer there and move to the next one without leaving the Inbox.",
          "Selecting a notification marks it read. On a wide screen the Inbox restores your last selection in this tab, or previews the newest unread one. Arriving or reloading leaves unread notifications unread. Notifications with nothing to reply to, such as a specialist update or an invitation, open as a card with their own actions.",
          "Conversation rows separate the event, conversation name, sender and message preview so long names do not hide the subject. The filter by kind and Unread only are above the list. On a phone the list fills the screen and a notification opens over it.",
          "The Inbox no longer has a Shared with you page or a Shared items list. Things people share with you still arrive as notifications, and shared threads and agents are in Agent HQ.",
        ],
      },
      ja: {
        title: "受信箱で通知をその場で開けるように",
        changes: [
          "受信箱 → 通知が 2 ペインになりました。左の列に通知の一覧が並び、広い領域には選んだ通知の内容がそのまま開きます。エージェントからの質問ならチャットのスレッド、返信ならプロジェクトの議論やグループ、タスクの更新ならそのタスクです。受信箱を離れずにその場で返信し、次の通知に進めます。",
          "通知を選ぶと既読になります。広い画面では、このタブで最後に選んだ通知を再表示し、選択履歴がなければ最新の未読通知をプレビューします。受信箱を開いたり再読み込みしたりするだけでは既読になりません。スペシャリストの更新や招待など、返信するものがない通知は、操作ボタン付きのカードとして開きます。",
          "会話の通知は、出来事・会話名・送信者・メッセージのプレビューを分けて表示するので、名前が長くても何についての通知かがわかります。種類での絞り込みと「未読のみ」は一覧の上にあります。スマートフォンでは一覧が画面全体に表示され、通知はその上に開きます。",
          "受信箱の「あなたと共有中」ページと共有アイテムの一覧がなくなりました。共有されたものはこれまでどおり通知で届き、共有されたスレッドとエージェントはエージェント本部にあります。",
        ],
      },
      "zh-CN": {
        title: "在收件箱中直接打开通知",
        changes: [
          "收件箱 → 通知现在分为两栏。左侧一栏是通知列表，右侧的宽区域会直接打开所选通知对应的内容：智能体的提问会打开聊天会话，回复会打开项目讨论或群组，任务更新会打开该任务。你可以在这里直接回复，然后处理下一条，无需离开收件箱。",
          "选择通知时才会标记为已读。在宽屏上，收件箱会恢复此标签页中上次选择的通知；若没有选择记录，则预览最新的未读通知。进入或刷新收件箱不会将通知标记为已读。没有可回复内容的通知（例如专家更新或邀请）会以卡片形式打开，并带有各自的操作。",
          "会话通知将事件、会话名称、发送者和消息预览分别显示，避免较长的名称遮住主题。按类型筛选和「仅未读」位于列表上方。在手机上，列表占满屏幕，通知会在其上打开。",
          "收件箱不再有「已与您共享」页面和共享项目列表。别人与你共享的内容仍会以通知形式送达，共享的会话和智能体位于智能体总部。",
        ],
      },
    },
  },
  {
    id: "2026-11-15-account-menu-trimmed",
    kind: "app",
    date: "2026-11-15",
    copy: {
      en: {
        title: "A shorter account menu",
        changes: [
          "The account menu no longer has Set up my agents. To get agents set up around your work, ask your Agent Manager in chat, for example “Help me set up Agent OS for my work.” The owner of a new agent computer still gets that chat when the setup steps finish with a model connected.",
          "The account menu no longer has Notifications, which did nothing when clicked. Your notifications are in Inbox → Notifications, as before.",
        ],
      },
      ja: {
        title: "アカウントメニューを整理",
        changes: [
          "アカウントメニューの「エージェントをセットアップ」がなくなりました。仕事に合わせてエージェントを用意したいときは、エージェントマネージャーにチャットで頼んでください（例：「私の仕事に合わせて Agent OS をセットアップして」）。新しいエージェントコンピューターのオーナーには、モデルを接続してセットアップを終えると、これまでどおりそのチャットが開きます。",
          "アカウントメニューの「通知」がなくなりました。クリックしても何も起きない項目でした。通知はこれまでどおり、受信箱 → 通知にあります。",
        ],
      },
      "zh-CN": {
        title: "精简账户菜单",
        changes: [
          "账户菜单中的「设置我的智能体」已移除。想让智能体围绕你的工作来配置时，请在聊天中直接告诉你的智能体经理，例如「帮我根据我的工作设置 Agent OS」。新智能体电脑的所有者在连接模型并完成设置步骤后，仍会像以前一样打开这段聊天。",
          "账户菜单中的「通知」已移除，这个项目点击后没有任何反应。通知仍在收件箱 → 通知中。",
        ],
      },
    },
  },
  {
    id: "2026-11-15-run-logs-five-days",
    kind: "app",
    date: "2026-11-15",
    copy: {
      en: {
        title: "Run logs are no longer backed up",
        changes: [
          "Settings → Data retention no longer has a choice for run logs or a list of run-log backups. Each agent computer keeps a run log for 5 days after the run and then deletes it, from agent computer 0.287.0. The existing backups on cloud storage are being removed, which frees cloud storage.",
        ],
      },
      ja: {
        title: "実行ログのバックアップを終了",
        changes: [
          "設定 → データ保持から、実行ログの保持期間の選択と実行ログのバックアップ一覧がなくなりました。エージェントコンピューター 0.287.0 から、各エージェントコンピューターは実行ログを実行後 5 日間保持し、その後削除します。クラウドストレージ上の既存のバックアップは削除され、その分のクラウドストレージが空きます。",
        ],
      },
      "zh-CN": {
        title: "不再备份运行日志",
        changes: [
          "设置 → 数据保留中不再有运行日志的保留时长选项和运行日志备份列表。从智能体电脑 0.287.0 起，每台智能体电脑会在运行后将运行日志保留 5 天，然后删除。云存储中现有的备份将被删除，从而释放云存储空间。",
        ],
      },
    },
  },
  {
    id: "2026-11-14-memory-step-label",
    kind: "app",
    date: "2026-11-14",
    copy: {
      en: {
        title: "Memory updates have a readable name in chat",
        changes: [
          "In a chat with an agent, the step where the agent writes to its memory now reads “Update memory” instead of an internal tool name. Groups, Project discussions and Lark chats show the same step from agent computer 0.285.0.",
        ],
      },
      ja: {
        title: "チャットでのメモリ更新がわかりやすい名前に",
        changes: [
          "エージェントとのチャットで、エージェントがメモリに書き込むステップが、内部のツール名ではなく「メモリを更新」と表示されるようになりました。グループ、プロジェクトのディスカッション、Lark のチャットでは、エージェントコンピューター 0.285.0 から同じステップが表示されます。",
        ],
      },
      "zh-CN": {
        title: "聊天中的记忆更新显示为易懂的名称",
        changes: [
          "在与智能体的聊天中，智能体写入记忆的步骤现在显示为“更新记忆”，而不是内部工具名称。群组、项目讨论和 Lark 聊天从智能体电脑 0.285.0 起显示同样的步骤。",
        ],
      },
    },
  },
  {
    id: "2026-11-14-connect-confirmation",
    kind: "app",
    date: "2026-11-14",
    copy: {
      en: {
        title: "Security: connecting an account says what it connects to",
        changes: [
          "A sign-in link for connecting an account (Google, GitHub, freee, LinkedIn, YouTube, TikTok, Money Forward, MCP servers) now works for 15 minutes. After that, start the connection again.",
          "If the link is opened in a browser that is not signed in to Agent OS, for example from a chat on your phone, a page first shows which agent the account will be connected to and who started it, and asks you to confirm.",
          "If the link is opened by someone signed in as a different person from the one who started it, the connection is refused.",
        ],
      },
      ja: {
        title: "セキュリティ: アカウント接続時に、接続先を確認できるように",
        changes: [
          "アカウント接続用のサインインリンク（Google、GitHub、freee、LinkedIn、YouTube、TikTok、マネーフォワード、MCP サーバー）の有効期間が 15 分になりました。期限が切れた場合は、接続をやり直してください。",
          "Agent OS にサインインしていないブラウザーでリンクを開いた場合（スマートフォンのチャットから開いたときなど）、どのエージェントに接続されるのか、誰が開始したのかを表示し、確認を求めるページが先に表示されます。",
          "接続を開始した人とは別のアカウントでサインインしている人がリンクを開いた場合、接続は拒否されます。",
        ],
      },
      "zh-CN": {
        title: "安全：连接账号时会说明连接到哪里",
        changes: [
          "用于连接账号（Google、GitHub、freee、LinkedIn、YouTube、TikTok、Money Forward、MCP 服务器）的登录链接现在有效期为 15 分钟。过期后请重新开始连接。",
          "如果在未登录 Agent OS 的浏览器中打开链接（例如从手机上的聊天中打开），会先显示一个页面，说明账号将连接到哪个智能体、由谁发起，并请你确认。",
          "如果打开链接的人登录的账号与发起连接的人不同，连接会被拒绝。",
        ],
      },
    },
  },
  {
    id: "2026-11-14-security-access",
    kind: "app",
    date: "2026-11-14",
    copy: {
      en: {
        title: "Security: tighter access to conversations, keys and downloads",
        changes: [
          "Only the owner of an agent computer can download archived trace files and run-log backups in Settings → Data retention. These files hold whole conversations. Admins still see the list and set how long they are kept.",
          "A key that belongs to one agent can only be changed by that agent's owner, from the agent's page. Admins can no longer replace it from the shared Keychain.",
          "Only owners and admins can change an existing MCP connection. Members can still sign in to it with their own account, and no longer see the values of headers saved on it.",
          "Changing the text or schedule of a task assigned to an agent needs access to run that agent, unless you created the task.",
          "An invitation is refused when its address is so close to a member's that the two would share one personal folder (for example `a+b@…` and `a_b@…`).",
        ],
      },
      ja: {
        title: "セキュリティ: 会話・キー・ダウンロードへのアクセスを厳格化",
        changes: [
          "「設定 → データの保持期間」でアーカイブ済みのトレースファイルと実行ログのバックアップをダウンロードできるのは、エージェントコンピューターのオーナーだけになりました。これらのファイルには会話の全文が含まれます。管理者は引き続き一覧の確認と保持期間の設定ができます。",
          "特定のエージェント専用のキーは、そのエージェントのオーナーだけが、エージェントのページから変更できます。管理者が共有のキーチェーンから置き換えることはできなくなりました。",
          "既存の MCP 接続を変更できるのはオーナーと管理者だけになりました。メンバーは引き続き自分のアカウントでサインインできますが、接続に保存されたヘッダーの値は表示されなくなりました。",
          "エージェントに割り当てられたタスクの本文やスケジュールを変更するには、そのエージェントを実行できる権限が必要です（自分が作成したタスクを除く）。",
          "メンバーのアドレスと紛らわしく、個人フォルダーが同じになってしまうアドレス（例: `a+b@…` と `a_b@…`）は招待できなくなりました。",
        ],
      },
      "zh-CN": {
        title: "安全：收紧对对话、密钥和下载的访问",
        changes: [
          "在「设置 → 数据保留」中，只有智能体电脑的所有者可以下载已归档的追踪文件和运行日志备份。这些文件包含完整的对话内容。管理员仍可查看列表并设置保留时长。",
          "属于某个智能体的密钥，只能由该智能体的所有者在智能体页面中修改。管理员不能再从共享钥匙串中替换它。",
          "只有所有者和管理员可以修改已有的 MCP 连接。成员仍可用自己的账号登录该连接，但不再能看到连接中保存的请求头的值。",
          "修改分配给智能体的任务的内容或日程，需要拥有运行该智能体的权限（自己创建的任务除外）。",
          "如果邀请的地址与某位成员的地址过于相近，以致两人会共用同一个个人文件夹（例如 `a+b@…` 和 `a_b@…`），该邀请会被拒绝。",
        ],
      },
    },
  },
  {
    id: "2026-11-14-organization-tabs",
    kind: "app",
    date: "2026-11-14",
    copy: {
      en: {
        title: "Members and Skills switch without a reload",
        changes: [
          "On the Organization page, moving between Members and Skills no longer loads the whole page again. The title, tabs, search box and buttons stay where they are, and each tab keeps its search, filter and scroll position while you look at the other.",
          "Skill categories use the same filter chips as the agent list, and the skill cards fill a wide screen with as many columns as fit.",
          "Skills refresh automatically when you return to the tab or app and after an upload. The header no longer needs a refresh button; Retry remains available if loading fails.",
          "The Agents sidebar uses the same compact filter dropdown as chats and tasks, with the selected filter and count together in one button.",
          "The Organization page opens faster on agent computers with many agents.",
          "In the main navigation, Talent now sits under Projects.",
          "The Organization list now shows live status and the last recorded chat or run activity instead of tool counts and version dates. Agent descriptions explain each role at a glance.",
          "The Organization header gives the title its own row, with tabs, search and actions below. Create a skill with your own Agent Manager, or upload Markdown, .zip and .skill packages to the shared library (owners and admins). The upload dialog has consistent spacing and keeps its buttons accessible on smaller screens.",
        ],
      },
      ja: {
        title: "メンバーとスキルを再読み込みなしで切り替え",
        changes: [
          "組織ページでメンバーとスキルを切り替えても、ページ全体を読み込み直さなくなりました。タイトル・タブ・検索ボックス・ボタンは同じ位置のままで、別のタブを見ている間も、各タブの検索・絞り込み・スクロール位置が保たれます。",
          "スキルの種類は、エージェント一覧と同じチップで絞り込めます。スキルのカードは、広い画面では収まる列数で幅いっぱいに並びます。",
          "スキルのタブやアプリに戻ったとき、またアップロード後に、一覧が自動で更新されます。ヘッダーの更新ボタンをなくし、読み込みに失敗した場合は再試行できます。",
          "エージェントのサイドバーも、チャットやタスクと同じコンパクトな絞り込みメニューになりました。選択中の条件と件数を1つのボタンにまとめています。",
          "エージェントの多いエージェントコンピューターで、組織ページが速く開くようになりました。",
          "メインナビゲーションで、人材がプロジェクトの下に移動しました。",
          "組織の一覧に、ツール数とバージョン作成日の代わりに、現在の状態と最後に記録されたチャット・実行の日時を表示します。名前の下には役割の説明を表示します。",
          "組織のタイトルと説明を独立した行にまとめ、その下にタブ・検索・操作を配置しました。自分のエージェントマネージャーとスキルを作成したり、Markdown・.zip・.skill ファイルを共有ライブラリにアップロードしたりできます（アップロードはオーナー・管理者のみ）。アップロード画面の余白を揃え、小さな画面でも操作ボタンを使えるようにしました。",
        ],
      },
      "zh-CN": {
        title: "成员与技能切换不再重新加载",
        changes: [
          "在组织页面切换“成员”和“技能”时，不再重新加载整个页面。标题、标签、搜索框和按钮保持在原位；查看另一个标签时，每个标签的搜索、筛选和滚动位置都会保留。",
          "技能分类改用与智能体列表相同的筛选标签，技能卡片在宽屏上按可容纳的列数铺满整个宽度。",
          "返回技能标签或应用以及上传完成后，技能列表会自动刷新。顶部不再显示刷新按钮；加载失败时仍可重试。",
          "智能体侧栏改用与聊天和任务相同的紧凑筛选菜单，将当前筛选条件和数量合并在一个按钮中。",
          "在智能体较多的智能体电脑上，组织页面打开得更快。",
          "在主导航中，“人才”现在位于“项目”下方。",
          "组织列表现在显示实时状态及最近记录的聊天或运行时间，取代工具数量和版本日期。智能体名称下方显示角色说明。",
          "组织页面的标题和说明独占一行，标签、搜索和操作位于下方。可以与自己的智能体经理创建技能，也可以将 Markdown、.zip 和 .skill 文件上传到共享技能库（上传仅限所有者和管理员）。上传对话框采用统一间距，小屏幕上也能方便地使用操作按钮。",
        ],
      },
    },
  },
  {
    id: "2026-11-14-chat-follow-up-steer",
    kind: "app",
    date: "2026-11-14",
    copy: {
      en: {
        title: "Steer a queued message into the reply in progress",
        changes: [
          "In a chat with an agent, a message you send while the agent is still replying is queued above the message box, as before. The button on a queued message is now Steer instead of Send now: press it and the message goes into the reply in progress. The agent reads it at its next step and carries on with it. The message shows as Steering until the agent has read it, then appears in the conversation where it was read.",
          "Joining a reply needs agent computer version 0.284.0 or later. On an earlier version, and for a queued message with files, Steer does what Send now did: it stops the reply and sends the message right away.",
          "To steer without queuing first, press the send shortcut with one more key (⌘ Enter if Enter sends, ⌘ Shift Enter if ⌘ Enter sends), or hold ⌘ (Ctrl on Windows) while you click Send next.",
          "You can steer only a reply you started. A message waiting behind someone else's reply in a shared chat is sent as its own message when that reply ends.",
          "While the agent replies, Stop is now an outlined button with a red square, so it no longer looks like the Send next button beside it.",
          "Fixed: when you open a chat-app conversation (Lark, Slack, LINE and others) in the web app, the person's messages show again. Since October only the agent's replies were shown.",
        ],
      },
      ja: {
        title: "送信待ちのメッセージを、返答中のエージェントに「すぐ伝える」",
        changes: [
          "エージェントとのチャットで、返答中に送ったメッセージは、これまでどおりメッセージ欄の上で送信待ちになります。送信待ちのメッセージのボタンが「今すぐ送信」から「すぐ伝える」に変わりました。押すと、メッセージが進行中の返答に伝わります。エージェントは次のステップでメッセージを読み、それを踏まえて続けます。エージェントが読むまでは「伝達中」と表示され、読まれると会話のその位置に表示されます。",
          "返答に伝えるには、エージェントコンピューターのバージョン 0.284.0 以降が必要です。それより前のバージョンの場合と、ファイル付きの送信待ちメッセージの場合、「すぐ伝える」はこれまでの「今すぐ送信」と同じ動作になります。返答を停止して、メッセージをすぐに送信します。",
          "送信待ちにせずに直接伝えるには、送信ショートカットにキーを 1 つ加える（Enter で送信の場合は ⌘ Enter、⌘ Enter で送信の場合は ⌘ Shift Enter）か、⌘（Windows では Ctrl）を押しながら「次に送信」をクリックします。",
          "伝えられるのは自分が始めた返答だけです。共有チャットでほかの人の返答を待っているメッセージは、その返答が終わると独立したメッセージとして送信されます。",
          "エージェントの返答中、停止ボタンが赤い四角の入った枠線のボタンになり、隣の「次に送信」ボタンと見分けやすくなりました。",
          "修正: チャットアプリ（Lark、Slack、LINE など）の会話を Web アプリで開いたとき、相手のメッセージが再び表示されます。10 月以降、エージェントの返答だけが表示されていました。",
        ],
      },
      "zh-CN": {
        title: "把排队的消息引导进智能体正在进行的回复",
        changes: [
          "在与智能体的聊天中，智能体仍在回复时发送的消息，和以前一样在输入框上方排队。排队消息上的按钮从「立即发送」改为「引导」：点击后，消息会送入正在进行的回复。智能体在下一步读取它，并据此继续。在智能体读取之前，消息显示为「引导中」，读取后出现在对话中被读取的位置。",
          "把消息送入回复需要智能体电脑版本 0.284.0 或更高。在更早的版本上，以及对带文件的排队消息，「引导」的行为与原来的「立即发送」相同：停止回复并立即发送这条消息。",
          "想不排队直接引导，可以在发送快捷键上多按一个键（Enter 发送时用 ⌘ Enter，⌘ Enter 发送时用 ⌘ Shift Enter），或按住 ⌘（Windows 上为 Ctrl）点击「接着发送」。",
          "只能引导你自己发起的回复。在共享聊天中等待别人回复结束的消息，会在那次回复结束后作为独立消息发送。",
          "智能体回复期间，停止按钮改为带红色方块的描边样式，不再与旁边的「接着发送」按钮看起来一样。",
          "修复：在 Web 应用中打开聊天应用（Lark、Slack、LINE 等）的对话时，对方的消息重新显示。自 10 月起只显示了智能体的回复。",
        ],
      },
    },
  },
  {
    id: "2026-11-14-access-checks",
    kind: "app",
    date: "2026-11-14",
    copy: {
      en: {
        title: "Security: tighter access checks",
        changes: [
          "Security fix: an agent's run history is shown only to people who may run that agent. Before, any member could list a private agent's runs.",
          "Security fix: the approval history lists only approvals from your own conversations.",
          "Security fix: a conversation can be continued only by someone who may post in it, whichever way the message is sent.",
          "Security fix: the storage breakdown in Settings is for admins only, like the cleanup it feeds.",
        ],
      },
      ja: {
        title: "セキュリティ: アクセス確認の強化",
        changes: [
          "セキュリティ修正: エージェントの実行履歴は、そのエージェントを実行できる人だけに表示されます。これまでは、非公開エージェントの実行一覧をどのメンバーでも取得できました。",
          "セキュリティ修正: 承認履歴には、自分の会話での承認だけが表示されます。",
          "セキュリティ修正: 会話を続けられるのは、メッセージの送信方法にかかわらず、その会話に投稿できる人だけです。",
          "セキュリティ修正: 設定のストレージ内訳は、その先のクリーンアップと同じく管理者専用になりました。",
        ],
      },
      "zh-CN": {
        title: "安全：更严格的访问检查",
        changes: [
          "安全修复：智能体的运行记录只显示给可以运行该智能体的人。此前，任何成员都能列出私有智能体的运行记录。",
          "安全修复：审批记录只列出你自己会话中的审批。",
          "安全修复：无论通过哪种方式发送消息，只有可以在该会话中发言的人才能继续这个会话。",
          "安全修复：设置中的存储明细与它对应的清理功能一样，仅限管理员使用。",
        ],
      },
    },
  },
  {
    id: "2026-11-14-data-api-read-only",
    kind: "app",
    date: "2026-11-14",
    copy: {
      en: {
        title: "Security: the data API is read-only for members",
        changes: [
          "Security fix: a member's account can no longer write anything through the data API directly. Posting in groups, creating and editing tasks, commenting and inviting all go through the app, where the usual checks apply. Nothing changes in how you use Agent OS.",
          "Security fix: a member's account can no longer read some agent-computer-wide records through the data API, such as the followers of a connected LINE account, the log of emails agents sent, and who has access to which agent. This matters most for visitors of an embedded agent, who hold a member account.",
        ],
      },
      ja: {
        title: "セキュリティ: データ API はメンバーに対して読み取り専用に",
        changes: [
          "セキュリティ修正: メンバーのアカウントは、データ API を直接使って書き込むことができなくなりました。グループへの投稿、タスクの作成と編集、コメント、招待はすべてアプリを経由し、通常の確認が適用されます。Agent OS の使い方は変わりません。",
          "セキュリティ修正: メンバーのアカウントは、接続した LINE アカウントのフォロワー、エージェントが送信したメールの記録、どのエージェントに誰がアクセスできるかといった、エージェントコンピューター全体の記録の一部をデータ API から読めなくなりました。メンバーアカウントを持つ埋め込みエージェントの訪問者に対して特に重要な修正です。",
        ],
      },
      "zh-CN": {
        title: "安全：数据 API 对成员改为只读",
        changes: [
          "安全修复：成员账号不能再通过数据 API 直接写入任何内容。在群组中发帖、创建和编辑任务、评论以及邀请都必须经过应用，并接受常规检查。Agent OS 的使用方式不变。",
          "安全修复：成员账号不能再通过数据 API 读取部分智能体电脑范围的记录，例如已连接 LINE 账号的关注者、智能体发送邮件的记录，以及谁可以访问哪个智能体。这对持有成员账号的嵌入智能体访客尤为重要。",
        ],
      },
    },
  },
  {
    id: "2026-11-14-membership-security",
    kind: "app",
    date: "2026-11-14",
    copy: {
      en: {
        title: "Security fixes for membership, Projects and embed visitors",
        changes: [
          "Security fix: a person joins an agent computer only through an invitation or the embed. A flaw let a signed-in account add itself to an agent computer it was never invited to, with any role. We checked every agent computer and found no membership that was added this way.",
          "Security fix: a Project and its member list can be read only by the Project's members, and changed only in the app. Before, any member of the agent computer could read and change them through the data API.",
          "Security fix: a visitor of an embedded agent stays a visitor. They can no longer clear their own visitor mark to reach the member list or the Keychain, and only real visitors can add an embedded agent.",
          "Security fix: an agent computer's internal access key can no longer be replaced by an admin, and each agent computer's settings can only ever address its own machine.",
        ],
      },
      ja: {
        title: "メンバーシップ・プロジェクト・埋め込み訪問者のセキュリティ修正",
        changes: [
          "セキュリティ修正: エージェントコンピューターに参加できるのは、招待または埋め込み経由のみです。サインイン済みのアカウントが、招待されていないエージェントコンピューターに任意の役割で自分を追加できる不具合がありました。すべてのエージェントコンピューターを確認し、この方法で追加されたメンバーは見つかりませんでした。",
          "セキュリティ修正: プロジェクトとそのメンバー一覧を読めるのはプロジェクトのメンバーだけで、変更はアプリからのみ行えます。これまでは、エージェントコンピューターのメンバーなら誰でもデータ API 経由で読み書きできました。",
          "セキュリティ修正: 埋め込みエージェントの訪問者は訪問者のままです。自分の訪問者マークを消してメンバー一覧やキーチェーンに到達することはできなくなり、埋め込みエージェントを追加できるのも本来の訪問者だけです。",
          "セキュリティ修正: エージェントコンピューターの内部アクセスキーを管理者が差し替えることはできなくなり、各エージェントコンピューターの設定は自分のマシンだけを対象にします。",
        ],
      },
      "zh-CN": {
        title: "成员关系、项目和嵌入访客的安全修复",
        changes: [
          "安全修复：只有通过邀请或嵌入入口才能加入智能体电脑。此前存在一个缺陷，已登录的账号可以把自己以任意角色加入未受邀的智能体电脑。我们检查了所有智能体电脑，没有发现以这种方式加入的成员。",
          "安全修复：只有项目成员可以读取项目及其成员列表，且只能在应用内修改。此前，智能体电脑的任何成员都可以通过数据 API 读取和修改。",
          "安全修复：嵌入智能体的访客始终是访客。他们不能再清除自己的访客标记来访问成员列表或钥匙串，也只有真正的访客才能添加嵌入的智能体。",
          "安全修复：管理员不能再替换智能体电脑的内部访问密钥，每台智能体电脑的设置只能指向它自己的机器。",
        ],
      },
    },
  },
  {
    id: "2026-11-14-project-chat-layout",
    kind: "app",
    date: "2026-11-14",
    copy: {
      en: {
        title: "A clearer Project chat layout",
        changes: ["Project chats now appear directly in the HQ sidebar and its search, removing the extra navigation column. Messages, reply threads and the composer use a comfortable reading width, with a full-page chat list on phones.", "Chat rows show their project's icon and name, with skeleton placeholders while the list and conversation load.", "The chat header shows the project's icon, a linked project name and a compact sharing indicator. The source link names its destination: page, table, widget or project."],
      },
      ja: {
        title: "プロジェクトチャットが見やすくなりました",
        changes: ["プロジェクトチャットが HQ のサイドバーと検索結果に直接表示され、余分なナビゲーション列がなくなりました。メッセージ・スレッド・入力欄は読みやすい幅に揃い、スマートフォンではチャット一覧が画面全体に表示されます。", "各チャットにプロジェクトのアイコンと名前が表示され、一覧や会話の読み込み中はスケルトン表示になります。", "チャットのヘッダーにプロジェクトのアイコン、概要へのリンク付きの名前、小さな共有アイコンを表示します。元の場所へのリンクは、ページ・テーブル・ウィジェット・プロジェクトのどれを開くかが分かる名前になりました。"],
      },
      "zh-CN": {
        title: "更清晰的项目聊天布局",
        changes: ["项目聊天直接显示在 HQ 侧栏及其搜索结果中，移除了多余的导航栏。消息、回复串和输入框采用更舒适的阅读宽度；手机上以全屏列表选择聊天。", "每条聊天显示所属项目的图标和名称，列表与会话加载时显示骨架占位。", "聊天顶部显示项目图标、可打开项目概览的项目名称和简洁的共享提示。来源链接会明确标注打开页面、数据表、小组件还是项目。"],
      },
    },
  },
  {
    id: "2026-11-14-reply-activity-card",
    kind: "app",
    date: "2026-11-14",
    copy: {
      en: {
        title: "A quieter line for what an agent did",
        changes: [
          "What an agent did for a reply in a group, a Project or a hand-off to a teammate is now one quiet line under the reply, such as \"3 steps · 14s\", in place of a box and a second line below it. A reply with one step names the step. While the agent works, the line shows the step it is on.",
          "Open the line to see the steps. A step opens only when it has an input or a result to show, and steps no longer show a technical tool name.",
        ],
      },
      ja: {
        title: "エージェントの作業内容を、控えめな1行で表示",
        changes: [
          "グループやプロジェクトでの返信、ほかのエージェントへの依頼でエージェントが行った作業は、枠とその下の行の代わりに、返信の下の控えめな1行（例：「3 ステップ · 14秒」）で表示されます。ステップが1つだけの返信では、そのステップの名前を表示します。作業中は、いま行っているステップを表示します。",
          "行を開くとステップを確認できます。ステップは、入力か結果があるときだけ開けます。技術的なツール名は表示されなくなりました。",
        ],
      },
      "zh-CN": {
        title: "智能体做了什么，现在只占一行",
        changes: [
          "在群组、项目的回复以及请其他智能体协助时，智能体做了什么，现在显示为回复下方不起眼的一行（例如“3 个步骤 · 14秒”），不再是一个方框加下面的一行。只有一个步骤的回复会直接显示该步骤的名称。智能体工作时，这一行显示它正在进行的步骤。",
          "点开这一行即可查看各个步骤。只有带输入或结果的步骤才能展开，步骤中也不再显示技术性的工具名称。",
        ],
      },
    },
  },
  {
    id: "2026-11-14-hq-icon-tabs",
    kind: "app",
    date: "2026-11-14",
    copy: {
      en: {
        title: "Compact HQ tabs",
        changes: ["Agents, Groups and Project chats now use icon tabs that all fit in the sidebar. Full labels appear on hover or keyboard focus, with accessible names and unread indicators preserved."],
      },
      ja: {
        title: "HQ のタブがコンパクトになりました",
        changes: ["エージェント、グループ、プロジェクトチャットのタブがアイコン表示になり、すべてサイドバー内に収まります。マウスを重ねるかキーボードでフォーカスすると名前が表示され、読み上げ用の名前と未読表示も維持されます。"],
      },
      "zh-CN": {
        title: "更紧凑的 HQ 标签",
        changes: ["智能体、群组和项目聊天改用图标标签，全部可在侧栏中显示。悬停或通过键盘聚焦时会显示完整名称，同时保留无障碍名称和未读提示。"],
      },
    },
  },
  {
    "id": "2026-11-13-project-chats",
    "kind": "app",
    "date": "2026-11-13",
    "copy": {
      "en": {
        "title": "Project chats and confirmation in conversation",
        "changes": [
          "Open shared Project discussions as full chats from HQ or a Project, with replies synced to their original Page, Table or Widget. Only Project members can open them.",
          "Confirmation happens in the conversation. Old approval cards and the waiting queue no longer resume tools. Update the agent computer to 0.276.0 for the new execution behavior.",
          "TikTok publishing uses a separate posting form; the agent finishes after sharing its link."
        ]
      },
      "ja": {
        "title": "プロジェクトチャットと会話での確認",
        "changes": [
          "HQ やプロジェクトから共有の会話をチャットとして開けます。返信は元のページ・テーブル・ウィジェットと同期され、プロジェクトメンバーだけが閲覧できます。",
          "確認は会話の中で行います。以前の承認カードや待ち行列からツールを再開する仕組みは廃止されました。新しい動作にはエージェントコンピューター 0.276.0 が必要です。",
          "TikTok の投稿は独立した投稿フォームで行います。エージェントはリンクを共有したら実行を終了します。"
        ]
      },
      "zh-CN": {
        "title": "项目聊天与会话中的确认",
        "changes": [
          "可以从 HQ 或项目中打开共享讨论，像聊天一样查看和回复。回复与原页面、数据表或小组件同步，只有项目成员可访问。",
          "确认直接在会话中进行。旧的批准卡片和等待队列不再恢复工具执行。请将智能体电脑更新至 0.276.0 以使用新的执行方式。",
          "TikTok 发布使用独立表单；智能体分享链接后即结束运行。"
        ]
      }
    }
  },
  {
    id: "2026-11-13-recording-upload-send",
    date: "2026-11-13",
    kind: "app",
    copy: {
      en: {
        title: "Messages wait for attachment uploads",
        changes: ["Fixed a case where the minutes request could be sent without its recording. Agent chats, groups, and Project discussions now check that every attachment has finished uploading before sending, including Send next in agent chats. This applies to all file types; a failed upload must be retried or removed."],
      },
      ja: {
        title: "添付ファイルのアップロード完了後に送信されます",
        changes: ["録音が添付されず、議事録の依頼文だけが送信されることがある問題を修正しました。エージェントとのチャット、グループ、プロジェクトのディスカッションでは、送信前にすべての添付ファイルのアップロード完了を確認します。エージェントとのチャットの「次に送信」も対象です。すべてのファイル形式に適用され、失敗した場合は再試行するか添付を削除する必要があります。"],
      },
      "zh-CN": {
        title: "附件上传完成后才能发送消息",
        changes: ["修复了会议纪要请求可能在未附带录音的情况下发送的问题。智能体聊天、群组和项目讨论现在都会在发送前确认所有附件已上传完成，智能体聊天的「接着发送」也适用。此检查覆盖所有文件类型；上传失败时，需要重试或移除该附件。"],
      },
    },
  },
  {
    id: "2026-11-13-video-byteplus-key",
    date: "2026-11-13",
    kind: "app",
    copy: {
      en: {
        title: "Keychain has a BytePlus key for video",
        changes: [
          "Settings → Keychain now lists BytePlus. From agent computer 0.275.0, video generation runs on BytePlus instead of OpenRouter and uses this key. The entry explains how to create the key and activate Seedance 2.5.",
          "If you have agents that make video, Keychain shows BytePlus as needed right away, so the key can be added before the update. Until the agent computer updates, video keeps running on the OpenRouter key.",
          "Video Vera 1.1.0 goes with it. Talent offers it as an update once the agent computer is on 0.275.0.",
        ],
      },
      ja: {
        title: "キーチェーンに動画用の BytePlus キーが加わりました",
        changes: [
          "設定 → キーチェーンに BytePlus が加わりました。エージェントコンピューター 0.275.0 から、動画生成は OpenRouter ではなく BytePlus で動き、このキーを使います。キーの作り方と Seedance 2.5 の有効化の手順は、その項目に書かれています。",
          "動画を作るエージェントがいる場合、キーチェーンにはすぐに BytePlus が必要と表示されるので、更新の前にキーを追加できます。エージェントコンピューターが更新されるまで、動画生成は OpenRouter のキーで動き続けます。",
          "あわせて動画 Vera 1.1.0 を用意しました。エージェントコンピューターが 0.275.0 になると、Talent に更新として表示されます。",
        ],
      },
      "zh-CN": {
        title: "钥匙串新增用于视频的 BytePlus 密钥",
        changes: [
          "「设置 → 钥匙串」新增了 BytePlus。从智能体电脑 0.275.0 起，视频生成改为在 BytePlus 上运行（不再使用 OpenRouter），并使用这个密钥。该条目说明了如何创建密钥并开通 Seedance 2.5。",
          "如果你有制作视频的智能体，钥匙串会立即显示需要 BytePlus，这样可以在更新之前先添加密钥。在智能体电脑更新之前，视频生成仍使用 OpenRouter 密钥。",
          "同时提供了视频 Vera 1.1.0。智能体电脑更新到 0.275.0 后，Talent 会将其显示为可用更新。",
        ],
      },
    },
  },
  {
    id: "2026-11-13-safari-recording-quality",
    date: "2026-11-13",
    kind: "app",
    copy: {
      en: {
        title: "Clearer meeting recordings on iPhone and Safari",
        changes: [
          "A meeting recorded on an iPhone, or in Safari on a Mac, now keeps the full range of voices. Before, Safari recorded at telephone quality: everything above 4 kHz was cut, so voices sounded muffled and rough even when the transcript came out right.",
          "These recordings are now saved as .m4a files, about 29 MB per hour. Chrome and Edge record as before.",
        ],
      },
      ja: {
        title: "iPhone と Safari での会議の録音がクリアになりました",
        changes: [
          "iPhone や Mac の Safari で録音した会議の声が、高い音域まで残るようになりました。これまで Safari では電話並みの音質で録音され、4 kHz より上の音が失われていたため、文字起こしは正しくても声がこもって粗く聞こえていました。",
          "これらの録音は .m4a ファイルとして保存され、1時間あたり約 29 MB です。Chrome と Edge での録音は変わりません。",
        ],
      },
      "zh-CN": {
        title: "iPhone 和 Safari 上的会议录音更清晰",
        changes: [
          "在 iPhone 或 Mac 的 Safari 上录制的会议，现在能完整保留人声的高频部分。此前 Safari 以电话音质录音，4 kHz 以上的声音都被截掉，即使转写正确，声音听起来也发闷、粗糙。",
          "这些录音现在保存为 .m4a 文件，每小时约 29 MB。Chrome 和 Edge 的录音方式不变。",
        ],
      },
    },
  },
  {
    id: "2026-11-13-agent-question-inbox-only",
    date: "2026-11-13",
    kind: "app",
    copy: {
      en: {
        title: "Questions from agents no longer send email",
        changes: [
          "When an agent asks you a question, it now arrives in your inbox only. Before, each question was also sent to your email.",
          "A question an agent asks while you are away, for example from a task it runs by itself, waits in your inbox until you open Agent OS.",
        ],
      },
      ja: {
        title: "エージェントからの質問でメールが届かなくなりました",
        changes: [
          "エージェントからの質問は、受信トレイにだけ届きます。これまでは、質問のたびにメールも届いていました。",
          "エージェントが自分で実行するタスクなど、あなたが離れている間に届いた質問は、Agent OS を開くまで受信トレイで待ちます。",
        ],
      },
      "zh-CN": {
        title: "智能体的提问不再发送邮件",
        changes: [
          "智能体向你提问时，现在只会出现在收件箱中。此前每个提问还会另外发送邮件。",
          "你不在时收到的提问（例如智能体自行运行的任务中的提问），会留在收件箱中，直到你打开 Agent OS。",
        ],
      },
    },
  },
  {
    id: "2026-11-13-conversation-files",
    date: "2026-11-13",
    kind: "app",
    copy: {
      en: {
        title: "Agents can use files in groups, Project discussions and Project task comments",
        changes: [
          "An agent you mention in a group, a Project discussion or a Project task comment can now fetch a file from Drive and work on it: a file attached to the conversation, or the video a Page plays. Before, in most of these conversations, saving the file was refused, so the agent asked you to attach it again.",
          "For example, ask X Xavi in a Page's discussion to post with the video on that Page.",
        ],
      },
      ja: {
        title: "グループ、プロジェクトのディスカッション、プロジェクトタスクのコメントで、エージェントがファイルを使えるようになりました",
        changes: [
          "グループ、プロジェクトのディスカッション、プロジェクトタスクのコメントでメンションしたエージェントが、ドライブのファイルを取り込んで作業できるようになりました。会話に添付したファイルや、ページで再生している動画が対象です。これまでは、ほとんどの会話でファイルの保存が拒否され、エージェントが添付のやり直しを求めていました。",
          "たとえば、ページのディスカッションで X Xavi に、そのページの動画を付けて投稿するよう頼めます。",
        ],
      },
      "zh-CN": {
        title: "智能体可以在群组、项目讨论和项目任务评论中使用文件",
        changes: [
          "在群组、项目讨论或项目任务评论中被提及的智能体，现在可以从云盘取回文件并进行处理，包括会话中附加的文件，以及页面上播放的视频。此前在大多数这类会话中，保存文件会被拒绝，智能体只能请你重新附加。",
          "例如，在页面的讨论中请 X Xavi 带上该页面的视频发帖。",
        ],
      },
    },
  },
  {
    id: "2026-11-13-project-detail-sidebar",
    date: "2026-11-13",
    kind: "app",
    copy: {
      en: {
        title: "Chat opens beside individual project items",
        changes: [
          "Opening an individual Page, Table or Widget now opens its chat sidebar by default. Close it to focus on the content, and reopen it with the toolbar icon without losing your draft.",
          "Recent updates on the project Overview now shows the ten most recently changed items.",
        ],
      },
      ja: {
        title: "個別のページ・テーブル・ウィジェットでチャットが横に開きます",
        changes: [
          "個別のページ、テーブル、ウィジェットを開くと、チャットのサイドバーが最初から表示されます。閉じて内容に集中し、ツールバーのアイコンから下書きを保ったまま再び開けます。",
          "プロジェクトの概要にある「最近の更新」に、直近で更新された10件を表示するようになりました。",
        ],
      },
      "zh-CN": {
        title: "单个项目内容默认在侧边打开聊天",
        changes: [
          "打开单个页面、表格或小组件时，现在会默认显示聊天侧栏。可以关闭侧栏专注于内容，再通过工具栏图标重新打开，草稿会保留。",
          "项目概览中的“最近更新”现在显示最近修改的10项内容。",
        ],
      },
    },
  },
  {
    id: "2026-11-13-project-discussion-inbox-only",
    date: "2026-11-13",
    kind: "app",
    copy: {
      en: {
        title: "Project discussions no longer send email",
        changes: [
          "A new message, a reply or a mention in a Project discussion, including the ones on its Pages, Tables and Widgets, now arrives in your inbox only. Before, each one was also sent to your email.",
          "Group messages and Project task comments still send email.",
        ],
      },
      ja: {
        title: "プロジェクトのディスカッションでメールが届かなくなりました",
        changes: [
          "プロジェクトのディスカッション（ページ、テーブル、ウィジェットのディスカッションを含む）での新しいメッセージ、返信、メンションは、受信トレイにだけ届きます。これまでは、そのたびにメールも届いていました。",
          "グループのメッセージとプロジェクトタスクのコメントは、これまでどおりメールでも届きます。",
        ],
      },
      "zh-CN": {
        title: "项目讨论不再发送邮件",
        changes: [
          "项目讨论（包括页面、表格和小组件上的讨论）中的新消息、回复和提及，现在只会出现在收件箱中。此前每一条还会另外发送邮件。",
          "群组消息和项目任务评论仍会发送邮件。",
        ],
      },
    },
  },
  {
    id: "2026-11-13-project-chat-entry",
    date: "2026-11-13",
    kind: "app",
    copy: {
      en: {
        title: "Start a conversation right from your project",
        changes: [
          "Projects now have a centered message box on Overview, Pages, Tables, Widgets and Project tasks, with compact entries alongside individual pages, tables and widgets. Sending opens the existing discussion dock with your draft and attachments intact.",
          "Choose who answers with named agent buttons, with Project Managers first. Larger rosters and narrow screens use a searchable picker. Open chat beside the picker and return to the page from the panel header without losing your draft. Your choice is remembered for each project, and project conversations remain visible to its members.",
          "All projects also keeps a visible message box for your private Project Manager conversation, even after you have created projects.",
        ],
      },
      ja: {
        title: "プロジェクトからすぐに会話を始められます",
        changes: [
          "概要、ページ、テーブル、ウィジェット、プロジェクトタスクに中央の入力欄を追加しました。個別のページ、テーブル、ウィジェットにはコンパクトに表示します。送信すると、下書きや添付ファイルを保ったまま既存の会話パネルが開きます。",
          "名前付きのボタンで相手を選べ、プロジェクトマネージャーを先頭に表示します。人数が多い場合や画面が狭い場合は検索できる選択メニューになります。隣の「チャットを開く」から会話を開き、パネル上部の「ページに戻る」で下書きを保って戻れます。選択はプロジェクトごとに記憶され、会話は引き続きプロジェクトメンバーに公開されます。",
          "「すべてのプロジェクト」にも、プロジェクト作成後もプロジェクトマネージャーとの非公開の会話を始める入力欄が表示されます。",
        ],
      },
      "zh-CN": {
        title: "直接从项目开始对话",
        changes: [
          "概览、页面、表格、小组件和项目任务中新增了居中的消息框，单个页面、表格和小组件旁则显示紧凑的入口。发送时会打开现有讨论面板，保留草稿和附件。",
          "通过带名称的智能体按钮选择回复者，项目经理排在最前面。智能体较多或屏幕较窄时，改用可搜索的选择菜单。点击旁边的“打开聊天”进入对话，再通过面板顶部的“返回页面”回到页面，草稿会保留。每个项目都会记住你的选择，对话仍对项目成员可见。",
          "即使已有项目，“所有项目”也会持续显示消息框，方便与你的项目经理进行私密对话。",
        ],
      },
    },
  },
  {
    id: "2026-11-13-chat-skill-list-refresh",
    date: "2026-11-13",
    kind: "app",
    copy: {
      en: {
        title: "A skill an agent adds in chat shows up in the skill list right away",
        changes: [
          "When an agent creates a skill and adds it to itself in chat, for example with /create-skill, the skill button in the message box and the $ menu list it as soon as the agent has added it, with its description. Before, the new skill appeared only after reloading the page.",
          "An agent that another agent creates in chat also appears in the agent list as soon as it is created.",
        ],
      },
      ja: {
        title: "チャットでエージェントが追加したスキルが、すぐにスキル一覧に表示されます",
        changes: [
          "エージェントがチャットでスキルを作成して自分に追加すると（たとえば /create-skill）、入力欄のスキルボタンと $ メニューに、追加後すぐ説明つきで表示されます。これまではページを再読み込みするまで表示されませんでした。",
          "チャットでエージェントが作成した新しいエージェントも、作成後すぐにエージェント一覧に表示されます。",
        ],
      },
      "zh-CN": {
        title: "智能体在聊天中添加的技能会立即出现在技能列表中",
        changes: [
          "智能体在聊天中创建技能并添加给自己后（例如使用 /create-skill），输入框的技能按钮和 $ 菜单会在添加后立即显示该技能及其说明。此前需要刷新页面才能看到。",
          "智能体在聊天中新建的智能体，也会在创建后立即出现在智能体列表中。",
        ],
      },
    },
  },
  {
    id: "2026-11-13-mf-expense",
    date: "2026-11-13",
    kind: "app",
    copy: {
      en: {
        title: "Money Forward Momo now works with クラウド経費 too",
        changes: [
          "Momo, the Money Forward specialist, has a second connection: Money Forward クラウド経費. Update Momo from the Agents page to get it. The クラウド会計 connection works as before.",
          "The Cloud Expense card walks you through registering an API app in your own Cloud Expense account (個人設定 → API連携), pasting its Client ID and Client Secret, and signing in with Money Forward. Momo then works as the person who signed in.",
          "It needs agent computer version 0.274.0. Every expense line, receipt upload, deletion and approval waits for your approval first.",
        ],
      },
      ja: {
        title: "マネーフォワードのももがクラウド経費にも対応しました",
        changes: [
          "マネーフォワードのスペシャリスト「もも」に、マネーフォワード クラウド経費の接続が加わりました。エージェントのページでももを更新すると使えます。クラウド会計の接続はこれまでどおりです。",
          "クラウド経費のカードが、お客様自身のクラウド経費アカウントでの API アプリ登録（個人設定 → API連携）、Client ID と Client Secret の貼り付け、Money Forward でのサインインまでを案内します。ももはサインインした人として動きます。",
          "エージェントコンピューターのバージョン 0.274.0 が必要です。経費明細の登録、領収書のアップロード、削除、承認は、必ず先にあなたの承認を待ちます。",
        ],
      },
      "zh-CN": {
        title: "Money Forward 的もも现在也支持クラウド経費",
        changes: [
          "Money Forward 专家“もも”新增了第二个连接：Money Forward クラウド経費。在智能体页面更新もも即可使用。クラウド会計的连接照旧。",
          "Cloud Expense 卡片会引导你在自己的 Cloud Expense 账户中登记 API 应用（個人設定 → API連携），粘贴其 Client ID 和 Client Secret，并使用 Money Forward 登录。之后もも会以登录者的身份工作。",
          "需要智能体电脑版本 0.274.0。每一条报销明细、收据上传、删除和审批都会先等待你的批准。",
        ],
      },
    },
  },
  {
    id: "2026-11-13-meeting-recording-welcome",
    date: "2026-11-13",
    kind: "app",
    copy: {
      en: {
        title: "Start meeting recordings from the welcome screen",
        changes: [
          "Meeting Minutes Emma and other agents that transcribe meetings now show Start recording directly above the message box, with In person, Browser and Desktop app sources. Your last source is remembered, and audio or video uploads are one click away.",
          "First-time setup covers Windows and Mac. Confirm that participants know about recording, then start; meeting background remains optional. Existing chats also have a visible recording button beside the message box.",
        ],
      },
      ja: {
        title: "会議の録音を開始画面からすぐに始められます",
        changes: [
          "議事録 Emma など、会議を文字起こしするエージェントでは、入力欄の上に「録音を開始」を表示します。「対面」「ブラウザ」「デスクトップアプリ」から音声の取り込み元を選べ、前回の選択を記憶します。音声・動画のアップロードもすぐに開けます。",
          "「初めて使う場合の設定」に Windows と Mac の手順をまとめました。参加者に録音を伝えたことを確認して開始できます。会議の背景は任意で添えられます。会話を始めた後も、入力欄のそばに録音ボタンが表示されます。",
        ],
      },
      "zh-CN": {
        title: "从欢迎页直接开始录制会议",
        changes: [
          "会议纪要 Emma 等支持会议转写的智能体，现在会在输入框上方直接显示录制按钮，可选择面对面、浏览器或桌面应用，并记住上次选择的来源。音频或视频上传也可一键打开。",
          "“首次使用设置”提供 Windows 和 Mac 的操作说明。确认参与者已知晓录音后即可开始，会议背景可选择性补充。开始聊天后，输入框旁仍有可见的录制按钮。",
        ],
      },
    },
  },
  {
    id: "2026-11-13-page-video",
    date: "2026-11-13",
    kind: "app",
    copy: {
      en: {
        title: "Play a video inside a Project Page",
        changes: [
          "A Page can now play a video where it sits in the text, instead of linking to it in another tab. Drop or paste a video into the Page editor (mp4, mov, m4v, webm, up to 150 MB): it is saved to your Drive under Page uploads and plays in the Page, in the editor, and on a print sheet.",
          "Everyone who can open the Page can play the video, whatever the file's sharing in Drive. Publishing the Page makes its videos public too: anyone with the public link can play them, until you unpublish the Page or take the video out. The Publish dialog now says so. Only videos the Page plays become public, never other files in Drive.",
          "You can skip forward and back in a video, and videos play in Safari. This also applies to a video attached in chat when you open its preview.",
          "Agents add a video to a Page the same way once their agent computer is on 0.273.0 or later.",
        ],
      },
      ja: {
        title: "プロジェクトのページ内で動画を再生できます",
        changes: [
          "ページの本文の中で動画を再生できるようになりました。これまでは別のタブで開くリンクを置くしかありませんでした。ページのエディターに動画（mp4、mov、m4v、webm、150 MB まで）をドロップまたは貼り付けると、ドライブの「Page uploads」に保存され、ページ、エディター、印刷用のシートで再生できます。",
          "ページを開ける人は、ドライブでのファイルの共有設定にかかわらず、その動画を再生できます。ページを公開すると、ページ内の動画も一緒に公開されます。公開リンクを知っている人は誰でも再生でき、ページの公開をやめるか動画を取り除くと再生できなくなります。公開のダイアログにもその旨を表示します。公開されるのはページで再生する動画だけで、ドライブのほかのファイルは公開されません。",
          "動画の再生位置を前後に移動できるようになり、Safari でも再生できます。チャットに添付した動画のプレビューも同じです。",
          "エージェントコンピューターが 0.273.0 以降であれば、エージェントも同じ方法でページに動画を追加します。",
        ],
      },
      "zh-CN": {
        title: "可以在项目页面中播放视频",
        changes: [
          "页面现在可以在正文中直接播放视频，而不是只放一个在新标签页打开的链接。把视频（mp4、mov、m4v、webm，最大 150 MB）拖入或粘贴到页面编辑器，它会保存到云盘的“Page uploads”中，并可在页面、编辑器和打印页中播放。",
          "能打开该页面的人都可以播放视频，不受文件在云盘中的共享设置限制。发布页面时，页面中的视频也会一并公开：任何拥有公开链接的人都可以播放，直到取消发布页面或移除该视频。发布对话框中现在会说明这一点。只有页面播放的视频会被公开，云盘中的其他文件不会。",
          "现在可以在视频中前后拖动进度，视频也能在 Safari 中播放。在聊天中附加的视频，打开预览时同样如此。",
          "智能体电脑为 0.273.0 或更高版本时，智能体也会用同样的方式向页面添加视频。",
        ],
      },
    },
  },
  {
    id: "2026-11-13-x-video",
    date: "2026-11-13",
    kind: "app",
    copy: {
      en: {
        title: "X Xavi posts videos",
        changes: [
          "X Xavi can post a video and answer a DM with one: attach the clip in chat and ask. It needs agent computer 0.272.0 and Xavi 1.1.0, which Talent offers as an update.",
          "The approval card plays the video, so you watch exactly what will go out before you approve. A DM answer with a video plays it too.",
        ],
      },
      ja: {
        title: "X Xavi が動画を投稿できます",
        changes: [
          "X Xavi が動画を投稿し、DM の返信にも動画を付けられるようになりました。チャットで動画を添付して頼んでください。エージェントコンピューター 0.272.0 と Xavi 1.1.0 が必要です（1.1.0 は人材ページで更新として表示されます）。",
          "承認カードで動画を再生できるので、投稿される内容をそのまま確認してから承認できます。動画付きの DM の返信も同じく再生できます。",
        ],
      },
      "zh-CN": {
        title: "X Xavi 可以发布视频",
        changes: [
          "X Xavi 现在可以发布视频，回复私信时也能附带视频：在聊天中添加视频并提出要求即可。需要智能体电脑 0.272.0 和 Xavi 1.1.0（人才页面会提示更新到 1.1.0）。",
          "批准卡片会播放视频，您可以先看到将要发出的内容再批准。附带视频的私信回复同样可以播放。",
        ],
      },
    },
  },
  {
    id: "2026-11-13-video-attachments",
    date: "2026-11-13",
    kind: "app",
    copy: {
      en: {
        title: "Attach videos in chat",
        changes: [
          "You can attach videos in chat and in Project discussions — mp4, mov, m4v, webm — up to 150 MB, like any other file. The agent gets the video itself, to post, upload or edit, or to transcribe a recorded meeting.",
          "When a file can't be attached, the message now says why: a kind of file chat doesn't take, an empty file, or a file over 150 MB.",
        ],
      },
      ja: {
        title: "チャットに動画を添付できます",
        changes: [
          "チャットとプロジェクトのディスカッションに、動画（mp4、mov、m4v、webm）をほかのファイルと同じく150 MBまで添付できるようになりました。エージェントは動画そのものを受け取り、投稿・アップロード・編集したり、録画した会議を文字起こししたりできます。",
          "ファイルを添付できないときは、その理由（添付できない形式、空のファイル、150 MB超）を表示するようになりました。",
        ],
      },
      "zh-CN": {
        title: "聊天中可以附加视频",
        changes: [
          "现在可以像其他文件一样，在聊天和项目讨论中附加最大 150 MB 的视频（mp4、mov、m4v、webm）。智能体拿到的是视频文件本身，可以发布、上传或编辑，也可以转写录制的会议。",
          "无法附加文件时，提示会说明原因：不支持的文件类型、空文件，或超过 150 MB。",
        ],
      },
    },
  },
  {
    id: "2026-11-13-meeting-recorder",
    date: "2026-11-13",
    kind: "app",
    copy: {
      en: {
        title: "Record a meeting in the chat",
        changes: [
          "Agents that make meeting minutes, like Meeting Minutes Emma, have Record a meeting in the chat's + menu. Choose where the sound comes from: the room through your microphone, a meeting in a browser tab, or the Zoom or Teams app on your computer.",
          "For an online meeting, your microphone and the meeting's sound are recorded as two files, so the minutes can tell your words from the other side's. Chrome or Edge on a computer can record a tab or the computer's sound; Safari and phones record the room.",
          "The recording keeps going while you use the rest of Agent OS, with a Recording pill in the header to get back. It is saved in your browser as it goes: if the tab closes, the agent's chat offers to attach what was saved. Press Stop and it is attached, ready to send.",
        ],
      },
      ja: {
        title: "チャットで会議を録音できます",
        changes: [
          "議事録 Emma のように議事録を作るエージェントでは、チャットの + メニューに「会議を録音」が表示されます。音声の取り込み元を選べます。マイクで部屋の音声を録る、ブラウザーのタブで開いた会議、パソコンの Zoom や Teams アプリです。",
          "オンライン会議では、あなたのマイクと会議の音声を別々のファイルとして録音するため、議事録であなたの発言と相手側の発言を区別できます。タブやパソコンの音声を録れるのはパソコンの Chrome か Edge で、Safari とスマートフォンでは部屋の音声を録音します。",
          "Agent OS のほかの画面を使っている間も録音は続き、ヘッダーの「録音中」から戻れます。録音はブラウザーに随時保存され、タブが閉じても、保存された分をエージェントのチャットで添付できます。「停止」を押すと添付され、そのまま送信できます。",
        ],
      },
      "zh-CN": {
        title: "可以在聊天中录制会议",
        changes: [
          "会整理会议纪要的智能体（例如会议纪要 Emma）在聊天的 + 菜单中有“录制会议”。可以选择声音来源：用麦克风录房间里的声音、浏览器标签页中的会议，或电脑上的 Zoom、Teams 应用。",
          "录制线上会议时，你的麦克风和会议的声音会分别保存为两个文件，纪要因此能区分你说的话和对方说的话。电脑上的 Chrome 或 Edge 可以录制标签页或电脑的声音；Safari 和手机只录制房间里的声音。",
          "使用 Agent OS 其他页面时录音会继续，可以通过页眉的“正在录音”回到录音。录音会随时保存在浏览器中：如果标签页关闭，智能体的聊天会提供附加已保存部分的选项。按“停止”后录音会被附加，可以直接发送。",
        ],
      },
    },
  },
  {
    id: "2026-11-13-meeting-minutes",
    date: "2026-11-13",
    kind: "app",
    copy: {
      en: {
        title: "Meeting Minutes Emma, and recordings in chat",
        changes: [
          "You can attach audio recordings in chat — m4a, mp3, wav, aac, ogg, opus, flac — up to 150 MB, like any other file.",
          "Meeting Minutes Emma joins the specialists. Send her a meeting recording or transcript: she asks about the meeting first, transcribes it with speakers told apart, and writes minutes in your team's format — decisions, action items with owners and due dates, open questions — then files them in a Project or as a file.",
          "Transcription needs an ElevenLabs API key, which the agent computer's owner adds under Settings → Keychain. ElevenLabs bills that account, about $0.20 per audio hour.",
        ],
      },
      ja: {
        title: "議事録 Emma が登場、チャットに録音を添付できます",
        changes: [
          "チャットに音声の録音（m4a、mp3、wav、aac、ogg、opus、flac）を、ほかのファイルと同じく150 MBまで添付できるようになりました。",
          "スペシャリストに「議事録 Emma」が加わりました。会議の録音か文字起こしを送ると、まず会議について確認し、話者を区別して文字起こしし、決定事項、担当と期限つきの ToDo、保留事項をチームの書式で議事録にまとめ、プロジェクトやファイルに保存します。",
          "文字起こしには ElevenLabs API キーが必要です。エージェントコンピューターのオーナーが設定 → キーチェーンで追加します。ElevenLabs がそのアカウントに音声1時間あたり約0.20ドルを請求します。",
        ],
      },
      "zh-CN": {
        title: "会议纪要 Emma 上线，聊天中可以附加录音",
        changes: [
          "现在可以像其他文件一样，在聊天中附加最大 150 MB 的音频录音（m4a、mp3、wav、aac、ogg、opus、flac）。",
          "专家中新增了“会议纪要 Emma”。把会议录音或文字记录发给她：她会先询问会议情况，再区分说话人进行转写，按团队的格式写出纪要——决议事项、带负责人和期限的待办、待定事项——并保存到项目或文件中。",
          "转写需要 ElevenLabs API 密钥，由智能体电脑的所有者在设置 → 钥匙串中添加。ElevenLabs 按每音频小时约 0.20 美元向该账户计费。",
        ],
      },
    },
  },
  {
    id: "2026-11-12-composer-mobile-controls",
    date: "2026-11-12",
    kind: "app",
    copy: {
      en: {
        title: "A tidier message box on small screens",
        changes: [
          "The model picker sits next to Send. In narrow message boxes, the effort appears below the model name, the main controls have larger touch targets, and commands, mentions, skills and scheduling stay available in a More menu.",
          "Account connections have their own row above the toolbar, with service logos and clear Connect actions. Exa now uses its logo instead of initials. An orange dot marks accounts that need connecting, and a green dot marks connected accounts. Connection errors still stand out.",
        ],
      },
      ja: {
        title: "小さな画面でも使いやすいメッセージ入力欄",
        changes: [
          "モデルの選択メニューを送信ボタンの隣に配置しました。入力欄が狭いときは推論の深さをモデル名の下に表示し、主要なボタンをタップしやすいサイズにします。コマンド、メンション、スキル、タスクの予約は「その他」メニューから使えます。",
          "アカウントの接続はツールバーの上の専用行に表示し、サービスのロゴと接続ボタンで案内します。Exa は頭文字の代わりにロゴを表示します。接続が必要なアカウントにはオレンジの点、接続済みのアカウントには緑の点を表示します。接続エラーは引き続き目立つように表示します。",
        ],
      },
      "zh-CN": {
        title: "小屏幕上的消息输入框更整洁",
        changes: [
          "模型选择器位于发送按钮旁边。输入框较窄时，推理强度显示在模型名称下方，主要按钮更便于触控，命令、提及、技能和任务预约仍可从“更多”菜单使用。",
          "账户连接在工具栏上方的独立一行中显示，配有服务标志和明确的连接按钮。Exa 现在显示其标志，而非名称缩写。需要连接的账户显示橙色圆点，已连接的账户显示绿色圆点。连接错误仍会突出提示。",
        ],
      },
    },
  },
  {
    id: "2026-11-12-shared-chats-in-recents",
    date: "2026-11-12",
    kind: "app",
    copy: {
      en: {
        title: "Chats other members have with your agent appear in Recents",
        changes: [
          "When Share chat history is on for an agent you own, other people's chats appear alongside yours in Recents, newest activity first, with the person's name on each row. A dropdown filters All, Your chats, Others' chats, or Pinned.",
          "Opening one shows it read-only, as in Run history: there is no message box, and questions or approvals in it can't be answered from there. The person still sees the notice that you can read the chat.",
          "Searching Recents also finds these chats by the person's name.",
          "The task list also combines scheduled and Project tasks, ordered by their latest update or run. Its dropdown filters All, Schedule, or Project, and Project tasks show the project name.",
          "An empty task list shows a calendar icon and Set up a task. It opens a guided prompt in your agent's composer; you send it when ready and confirm the setup before creating the task. The Project filter points you to Projects instead.",
        ],
      },
      ja: {
        title: "メンバーとエージェントのチャットを「最近」に表示",
        changes: [
          "自分が所有するエージェントで「チャット履歴を共有」がオンのとき、他の人のチャットが自分のチャットと一緒に「最近」に表示されます。最新のやり取り順に並び、各行に相手の名前が表示されます。ドロップダウンで「すべて」「自分のチャット」「他の人のチャット」「ピン留め」に絞り込めます。",
          "開くと「実行履歴」と同じく閲覧のみで表示されます。メッセージの入力欄はなく、チャット内の質問や承認にここから答えることはできません。相手には、あなたがチャットを読めることが引き続き表示されます。",
          "「最近」の検索では、相手の名前でもこれらのチャットを探せます。",
          "タスク一覧もスケジュールとプロジェクトのタスクをまとめ、最新の更新または実行順に表示します。ドロップダウンで「すべて」「スケジュール」「プロジェクト」に絞り込め、プロジェクトのタスクにはプロジェクト名が表示されます。",
          "タスクがないときはカレンダーのアイコンと「タスクを設定」が表示されます。エージェントの入力欄に設定ガイドが入り、準備ができたら送信し、内容を確認してからタスクを作成します。「プロジェクト」で絞り込んでいる場合はプロジェクト画面へ案内します。",
        ],
      },
      "zh-CN": {
        title: "成员与你的智能体的聊天显示在“最近”中",
        changes: [
          "当你拥有的智能体开启了“共享聊天记录”时，他人的聊天会与你的聊天一起显示在“最近”中，按最新动态排序，每行标有对方的名字。下拉菜单可筛选“全部”“我的聊天”“他人的聊天”或“已置顶”。",
          "打开后与“运行记录”一样以只读方式显示：没有输入框，也不能在这里回答其中的问题或批准操作。对方仍会看到你可以阅读该聊天的提示。",
          "在“最近”中搜索时，也可以按对方的名字找到这些聊天。",
          "任务列表也合并显示计划任务和项目任务，按最近更新或运行时间排序。下拉菜单可筛选“全部”“计划”或“项目”，项目任务还会显示项目名称。",
          "任务列表为空时，会显示日历图标和“设置任务”按钮。点击后在智能体输入框中准备设置引导，你可以在准备好后发送，并确认设置后再创建任务。选择“项目”筛选时，会引导你打开项目页面。",
        ],
      },
    },
  },
  {
    id: "2026-11-12-coding-cli-model-picker",
    date: "2026-11-12",
    kind: "app",
    copy: {
      en: {
        title: "Model and effort picker for Claude Code Cody and Codex Ada",
        changes: [
          "The message box of Claude Code Cody and Codex Ada has a picker for the model and reasoning effort of the coding tool they run: Claude models for Cody, ChatGPT models for Ada, with the effort levels each model takes.",
          "Your choice is remembered in your browser for that agent and goes with each message you send. It needs agent computer version 0.267.0.",
        ],
      },
      ja: {
        title: "Claude Code Cody と Codex Ada にモデルと推論の深さの選択メニュー",
        changes: [
          "Claude Code Cody と Codex Ada のメッセージ入力欄に、エージェントが動かすコーディングツールのモデルと推論の深さを選ぶメニューが付きました。Cody では Claude のモデル、Ada では ChatGPT のモデルを、それぞれのモデルが対応する推論の深さとともに選べます。",
          "選択はそのエージェント用にブラウザーに記憶され、送るメッセージごとに一緒に届きます。エージェントコンピューターのバージョン 0.267.0 が必要です。",
        ],
      },
      "zh-CN": {
        title: "Claude Code Cody 和 Codex Ada 的模型和推理强度选择",
        changes: [
          "Claude Code Cody 和 Codex Ada 的消息输入框里新增了一个菜单，用来选择它们运行的编码工具的模型和推理强度：Cody 可选 Claude 模型，Ada 可选 ChatGPT 模型，并附带每个模型支持的推理强度。",
          "你的选择会按智能体记在浏览器里，并随你发送的每条消息一起送出。需要智能体电脑版本 0.267.0。",
        ],
      },
    },
  },
  {
    id: "2026-11-12-upload-collisions",
    date: "2026-11-12",
    kind: "app",
    copy: {
      en: {
        title: "Uploading several files at once no longer fails now and then",
        changes: [
          "When two files were saved to Drive at almost the same moment, the second could fail. Attaching several files to a chat message, uploading several to Drive, or an agent saving a file while someone else uploaded could all hit it. Each upload is now independent of every other.",
          "Photos sent to an agent in a chat app were affected most. A message with several photos often lost the Drive copy of one or two of them, and the agent then read a reduced copy of that photo instead of the original. Every photo now keeps its full-size copy.",
          "An agent saving a file to Drive, or a person uploading one, could be told that a file with that name already existed when it did not. That message now appears only for a real name clash.",
        ],
      },
      ja: {
        title: "複数のファイルを同時にアップロードしたときに、ときどき失敗する問題を修正しました",
        changes: [
          "2 つのファイルがほぼ同時にドライブへ保存されると、後のほうが失敗することがありました。チャットのメッセージに複数のファイルを添付したとき、ドライブに複数のファイルをアップロードしたとき、ほかの人のアップロード中にエージェントがファイルを保存したときなどに起きていました。今後は、それぞれのアップロードがほかのアップロードの影響を受けません。",
          "最も影響が大きかったのは、チャットアプリからエージェントに送った写真です。複数の写真を含むメッセージでは、そのうち 1〜2 枚のドライブへの保存に失敗することが多く、その場合エージェントは元の写真ではなく縮小した写真を読み取っていました。今後は、すべての写真が元のサイズのまま保存されます。",
          "エージェントがドライブにファイルを保存するとき、またはユーザーがアップロードするときに、同じ名前のファイルが存在しないのに「すでに存在します」と表示されることがありました。今後は、実際に名前が重複している場合にだけ表示されます。",
        ],
      },
      "zh-CN": {
        title: "修复同时上传多个文件时偶尔失败的问题",
        changes: [
          "两个文件几乎同时保存到云盘时，后一个可能失败。在聊天消息中添加多个附件、向云盘上传多个文件，或者智能体保存文件时恰好有人在上传，都可能遇到。现在每次上传互不影响。",
          "受影响最大的是在聊天应用中发给智能体的照片。一条消息包含多张照片时，其中一两张常常无法保存到云盘，智能体读到的就是缩小后的照片而不是原图。现在每张照片都会保留原始尺寸的副本。",
          "智能体向云盘保存文件或用户上传文件时，可能在并不存在同名文件的情况下被提示“已存在同名文件”。现在只有真正重名时才会出现这条提示。",
        ],
      },
    },
  },
  {
    id: "2026-11-11-tool-bundles",
    date: "2026-11-11",
    kind: "app",
    copy: {
      en: {
        title: "Tool bundles on the Tools tab of each agent",
        changes: [
          "An agent's Tools tab shows tools that work together, such as the browser or YouTube, as one bundle card with how many tools and skills it brings. Removing the card removes the whole bundle.",
          "Add tools opens a searchable library with categories, service icons and clear Add buttons. Search also finds tools and skills inside a bundle; adding it adds them all at once.",
          "Connected MCP servers have their own section, with a direct path to connect a new server.",
          "A helper tool that comes with a bundle, such as showing a QR code for a Lark sign-in, says which bundle it comes with and is removed together with that bundle.",
          "Bundles need agent computer version 0.260.0. Older agent computers list tools one by one, as before.",
        ],
      },
      ja: {
        title: "エージェントの「ツール」タブにバンドルを表示",
        changes: [
          "エージェントの「ツール」タブでは、ブラウザーや YouTube のように一緒に使うツールを、含まれるツールとスキルの数とともに 1 枚のバンドルカードで表示します。カードを外すとバンドル全体が外れます。",
          "「ツールを追加」が、カテゴリ、サービスのアイコン、追加ボタンを備えた検索可能なライブラリになりました。バンドル内のツールやスキルも検索でき、追加するとまとめて使えるようになります。",
          "接続済みの MCP サーバーは専用カテゴリに表示され、新しいサーバーもそこから接続できます。",
          "Lark のサインイン用に QR コードを表示するツールのように、バンドルに付いてくる補助ツールには、どのバンドルに含まれるかが表示され、そのバンドルと一緒に外れます。",
          "バンドルの表示にはエージェントコンピューターのバージョン 0.260.0 が必要です。それより古いエージェントコンピューターでは、これまでどおりツールが 1 つずつ表示されます。",
        ],
      },
      "zh-CN": {
        title: "智能体的“工具”标签页显示组合包",
        changes: [
          "智能体的“工具”标签页会把浏览器、YouTube 等需要一起使用的工具显示为一张组合包卡片，并注明包含多少工具和技能。移除卡片即会移除整个组合包。",
          "“添加工具”打开带分类、服务图标和明确添加按钮的可搜索目录。搜索也能找到组合包中的工具和技能，添加时会一次性加入全部内容。",
          "已连接的 MCP 服务器有独立分类，也可以直接连接新服务器。",
          "随组合包提供的辅助工具（例如为 Lark 登录显示二维码的工具）会注明它属于哪个组合包，并与该组合包一起移除。",
          "组合包需要智能体电脑版本 0.260.0。更早版本的智能体电脑仍像以前一样逐个列出工具。",
        ],
      },
    },
  },
  {
    id: "2026-11-11-share-chat-history",
    date: "2026-11-11",
    kind: "app",
    copy: {
      en: {
        title: "Share chat history on an agent you own",
        changes: [
          "The owner of an agent can turn on Share chat history in the agent's Access tab. From then on, the owner can read the chats other people start with that agent. It is off until the owner turns it on.",
          "It covers only chats that start after it is turned on. Earlier chats stay private. Turning it off closes those chats to the owner again, and transferring the agent to a new owner turns it off.",
          "Every chat it covers shows the person a line saying the agent's owner can read it. The Access tab shows everyone whether it is on.",
          "The owner reads those chats, read-only, in the agent's Run history. If the owner can open Audit, traces of those chats open in full there.",
          "Only the agent's owner can read them. People who can edit the agent, and owners and admins of the agent computer, cannot.",
        ],
      },
      ja: {
        title: "自分のエージェントでチャット履歴を共有",
        changes: [
          "エージェントのオーナーは、エージェントの「アクセス」タブで「チャット履歴を共有」をオンにできます。オンにした後は、他のメンバーがそのエージェントと始めるチャットをオーナーが読めるようになります。オーナーがオンにするまではオフです。",
          "対象は、オンにした後に始まったチャットだけです。それより前のチャットは非公開のままです。オフにすると、オーナーは対象だったチャットも読めなくなります。エージェントの所有権を別のメンバーに移譲すると、オフになります。",
          "対象のチャットには、エージェントのオーナーが読めることを知らせる表示が出ます。「アクセス」タブでは、オンかどうかを全員が確認できます。",
          "オーナーは、エージェントの「実行履歴」で対象のチャットを閲覧できます（閲覧のみ）。オーナーが監査を開ける場合は、対象のチャットのトレースも全文で表示されます。",
          "読めるのはエージェントのオーナーだけです。エージェントを編集できるメンバーや、エージェントコンピューターのオーナー・管理者は読めません。",
        ],
      },
      "zh-CN": {
        title: "在自己的智能体上共享聊天记录",
        changes: [
          "智能体的所有者可以在该智能体的“访问权限”标签页中开启“共享聊天记录”。开启之后，所有者可以阅读其他成员与该智能体开始的聊天。在所有者开启之前，它处于关闭状态。",
          "仅包含开启之后开始的聊天，之前的聊天仍然保密。关闭后，所有者将无法再阅读这些聊天；把智能体转让给新的所有者时，它会自动关闭。",
          "每个被包含的聊天都会向对方显示提示，说明智能体的所有者可以阅读。所有人都可以在“访问权限”标签页中看到它是否已开启。",
          "所有者可以在智能体的“运行记录”中以只读方式阅读这些聊天。如果所有者可以打开审计，这些聊天的追踪也会完整显示。",
          "只有智能体的所有者可以阅读。可以编辑该智能体的成员，以及智能体电脑的所有者和管理员都不能阅读。",
        ],
      },
    },
  },
  {
    id: "2026-11-11-skill-source-dropdown",
    date: "2026-11-11",
    kind: "app",
    copy: {
      en: {
        title: "A consistent menu for skill sources",
        changes: [
          "The skill source filter now uses the same dropdown menu as the rest of the app, with a checkmark beside the selected source. Choosing a source keeps the skill picker open.",
        ],
      },
      ja: {
        title: "スキルの作成元メニューを統一",
        changes: [
          "スキルの作成元フィルターを、アプリ共通のドロップダウンメニューに統一しました。選択中の作成元にはチェックマークが表示されます。作成元を選んだ後も、スキルの選択メニューは開いたままです。",
        ],
      },
      "zh-CN": {
        title: "统一技能来源菜单",
        changes: [
          "技能来源筛选现在使用与应用其他位置一致的下拉菜单，已选来源旁会显示勾选标记。选择来源后，技能选择菜单会保持打开。",
        ],
      },
    },
  },
  {
    id: "2026-11-11-skill-picker-filters",
    date: "2026-11-11",
    kind: "app",
    copy: {
      en: {
        title: "Find skills by name and source",
        changes: [
          "The $ skill picker labels built-in and user-created skills, with separate labels for imported skills and those whose source is unknown. User-created skills appear first, followed by imported and other skills, with built-in skills last. Search results use the same order. Search by name or description and filter by source without changing your message. Selected skills also show their source in their details.",
        ],
      },
      ja: {
        title: "名前と作成元でスキルを検索",
        changes: [
          "$ のスキル選択メニューで、組み込み・ユーザー作成・インポート・作成元不明のスキルを区別できるようになりました。ユーザー作成、インポート、その他の順に並び、組み込みスキルが最後に表示されます。検索結果も同じ順序です。メッセージを変更せずに名前や説明で検索し、作成元で絞り込めます。選択したスキルの詳細にも作成元を表示します。",
        ],
      },
      "zh-CN": {
        title: "按名称和来源查找技能",
        changes: [
          "$ 技能选择菜单现在区分内置、用户创建、导入和来源未知的技能。用户创建的技能排在最前面，接着是导入和其他技能，内置技能排在最后。搜索结果也按此顺序排列。可以按名称或描述搜索，并按来源筛选，无需修改消息内容。选中技能的详情也会显示其来源。",
        ],
      },
    },
  },
  {
    id: "2026-11-10-composer-skill-command",
    date: "2026-11-11",
    kind: "app",
    copy: {
      en: {
        title: "Type $ in chat to use a skill",
        changes: [
          "In a chat with an agent, type $ to pick one of that agent's skills, or use the new skills button under the message box. The agent loads that skill before it starts on your message, instead of deciding for itself whether the skill applies. You can name several skills in one message.",
          "Use this skill on an agent's profile now adds the same $ name to your message.",
          "The schedule-task command shows its short prompt directly in its details.",
          "The $, @, and / pickers share compact rows with small icons, a name above a one-line description, and type labels. Long descriptions are shortened in the list. Selected skills, agents, and commands appear as colored icon-and-name labels. Hover or click to see details; open skill instructions or a command's full prompt when needed.",
        ],
      },
      ja: {
        title: "チャットで $ を入力してスキルを使う",
        changes: [
          "エージェントとのチャットで $ を入力すると、そのエージェントのスキルを選べます。メッセージ欄の下の新しいスキルボタンからも選べます。エージェントは、スキルを使うかどうかを自分で判断する代わりに、メッセージに取りかかる前にそのスキルを読み込みます。1 つのメッセージで複数のスキルを指定できます。",
          "エージェントのプロフィールの「このスキルを使う」は、同じ $ 付きのスキル名をメッセージに追加するようになりました。",
          "schedule-task コマンドの詳細に、短いプロンプトをそのまま表示するようになりました。",
          "$・@・/ の選択メニューを、小さなアイコン・名前・その下の1行の説明・種類が並ぶコンパクトな一覧に統一しました。長い説明は一覧では省略されます。選んだスキル・エージェント・コマンドは、色付きのアイコンと名前で表示されます。マウスを重ねるかクリックすると詳細が開き、必要に応じてスキルの指示やコマンドの全文を確認できます。",
        ],
      },
      "zh-CN": {
        title: "在聊天中输入 $ 使用技能",
        changes: [
          "与智能体聊天时，输入 $ 即可选择该智能体的某个技能，也可以点击消息框下方新增的技能按钮。智能体会在处理你的消息之前先加载这个技能，而不是自行判断是否用得上。一条消息里可以指定多个技能。",
          "智能体资料页上的「使用此技能」现在会把同样带 $ 的技能名加入你的消息。",
          "schedule-task 命令的详情现在直接显示其简短提示词。",
          "$、@ 和 / 选择菜单统一为紧凑列表：小图标、名称、名称下方的一行描述和类型标签。过长的描述在列表中省略显示。选中的技能、智能体和命令以彩色图标和名称显示。悬停或点击即可查看详情，也可以打开技能说明或命令的完整提示词。",
        ],
      },
    },
  },
  {
    id: "2026-11-11-keychain-missing-key",
    date: "2026-11-11",
    kind: "app",
    copy: {
      en: {
        title: "Add keys opens the missing key",
        changes: [
          "When an agent needs an API key that isn't set, the Keychain now lists that provider, marked Not set, and opens on it, so Add keys in the sidebar takes you straight to where you paste the key. Before, a missing key appeared only under Add, so the Keychain didn't show the key the warning asked for.",
          "An agent running on an OpenRouter model now shows the same warning when the OpenRouter key isn't set.",
        ],
      },
      ja: {
        title: "「キーを追加」で足りないキーが開くように",
        changes: [
          "エージェントが必要とする API キーが未設定のとき、キーチェーンの一覧にそのプロバイダーが「未設定」として表示され、最初から開いた状態になります。サイドバーの「キーを追加」から、キーを貼り付ける場所へ直接移動できます。これまでは足りないキーが「追加」の中にしかなく、警告が求めているキーがキーチェーンに表示されていませんでした。",
          "OpenRouter のモデルで動くエージェントも、OpenRouter のキーが未設定なら同じ警告が出るようになりました。",
        ],
      },
      "zh-CN": {
        title: "“添加密钥”会打开缺少的那个密钥",
        changes: [
          "当智能体需要的 API 密钥尚未设置时，钥匙串列表会显示该提供商并标为“未设置”，并直接打开它。点击侧边栏的“添加密钥”即可进入粘贴密钥的位置。此前缺少的密钥只出现在“添加”里，钥匙串中看不到警告所要求的那个密钥。",
          "使用 OpenRouter 模型运行的智能体，在 OpenRouter 密钥未设置时也会显示同样的警告。",
        ],
      },
    },
  },
  {
    id: "2026-11-10-mark-up-pictures",
    date: "2026-11-11",
    kind: "app",
    copy: {
      en: {
        title: "Draw on a picture to show what you mean",
        changes: [
          "Mark up is on every picture an agent makes for you in chat, on the picture thumbnails in the message box, and in the picture preview. Circle or scribble on the part you mean, add it to your message, and say what to do.",
          "A pencil button stays visible on generated pictures. The drawing dialog fits the picture, with larger controls for touch. After adding your marks, the message box prompts you to describe the change.",
          "With Image Iris, or any agent that makes images, the change lands where your marks point and the marks are left out of the result. Other agents see the marked picture, so you can point at a number or a detail and ask about it.",
          "It works on PNG, JPEG and WebP pictures. Editing a picture from your marks needs agent computer 0.254.0 or later.",
        ],
      },
      ja: {
        title: "画像に書き込んで、変えたい場所を伝えられるように",
        changes: [
          "チャットでエージェントが作った画像、メッセージ欄の画像サムネイル、画像プレビューに「書き込む」が付きました。変えたい部分を丸で囲んだり線を描いたりしてメッセージに追加し、どうしたいかを書いて送ります。",
          "生成した画像には鉛筆ボタンが常に表示されます。書き込み画面は画像の大きさに合わせて表示され、タッチ操作のボタンも大きくなりました。書き込みを追加すると、メッセージ欄で変更内容を入力するよう案内します。",
          "画像 Iris など画像を作れるエージェントでは、書き込みが指す場所に変更が入り、書き込み自体は仕上がりに残りません。ほかのエージェントには書き込み入りの画像が見えるので、数字や細部を指して質問できます。",
          "PNG・JPEG・WebP の画像で使えます。書き込みに沿った画像の編集には、エージェントコンピューター 0.254.0 以降が必要です。",
        ],
      },
      "zh-CN": {
        title: "在图片上标注，指出你想改的地方",
        changes: [
          "聊天中智能体生成的图片、消息框里的图片缩略图以及图片预览上新增了“标注”。圈出或画出你指的部分，添加到消息中，再写下要怎么改。",
          "生成的图片上始终显示铅笔按钮。标注窗口随图片大小调整，触控按钮也更大。添加标注后，消息框会提示你说明想怎么改。",
          "对图像 Iris 等能生成图片的智能体，修改会落在标注所指的位置，标注本身不会留在结果里。其他智能体能看到带标注的图片，所以你可以指着某个数字或细节提问。",
          "支持 PNG、JPEG 和 WebP 图片。按标注编辑图片需要智能体电脑 0.254.0 或更高版本。",
        ],
      },
    },
  },
  {
    id: "2026-11-10-tiktok-specialist",
    date: "2026-11-10",
    kind: "app",
    copy: {
      en: {
        title: "TikTok Tia, a specialist that posts your videos to TikTok",
        changes: [
          "TikTok Tia turns your clips into vertical videos with subtitles, drafts the caption, and posts to your TikTok account after you approve, or sends the video to your TikTok inbox as a draft to finish in the app. It also reports your followers and how your public videos are doing.",
          "Connect Tia with the TikTok card on its page: sign in with TikTok and leave every permission on.",
          "The approval card for a TikTok post is TikTok's posting screen. You choose who can see the post, whether to allow comments, Duet and Stitch, and whether it is commercial content, with nothing chosen for you, and you can edit the caption. It can only be approved in Agent OS on the web.",
          "Watch the video in the posting card before choosing Approve and post. Larger controls make it easier to review on a phone, and reconnecting TikTok keeps your draft caption in place.",
          "When you disconnect TikTok, or remove Agent OS in your TikTok settings, what Tia stored from TikTok is removed from its conversations and records.",
        ],
      },
      ja: {
        title: "TikTok に動画を投稿するスペシャリスト TikTok Tia",
        changes: [
          "TikTok Tia は、動画素材を字幕付きの縦型動画に仕上げ、キャプションの案を作り、あなたの承認後に TikTok アカウントへ投稿します。動画を下書きとして TikTok の受信箱に送り、アプリで仕上げてもらうこともできます。フォロワー数や公開動画の反応も報告します。",
          "Tia のページの TikTok カードで接続します。TikTok でサインインし、すべての権限をオンのままにしてください。",
          "TikTok への投稿の承認カードは、TikTok の投稿画面そのものです。投稿を見られる人、コメント・デュエット・Stitch を許可するかどうか、商業コンテンツかどうかを、初期値なしであなたが選び、キャプションも編集できます。承認できるのは Web 版の Agent OS だけです。",
          "投稿カード内で動画を再生してから「承認して投稿」を選べます。スマートフォンでも操作しやすい大きさになり、TikTok を再接続しても編集中のキャプションは保持されます。",
          "TikTok の接続を解除したとき、または TikTok の設定から Agent OS を削除したときは、Tia が TikTok から保存した情報が会話と記録から削除されます。",
        ],
      },
      "zh-CN": {
        title: "TikTok Tia：帮你把视频发布到 TikTok 的专家",
        changes: [
          "TikTok Tia 会把你的素材做成带字幕的竖屏视频，起草文案，经你批准后发布到你的 TikTok 账号，或把视频作为草稿发送到你的 TikTok 收件箱，由你在应用中完成。它还会汇报你的粉丝数和公开视频的表现。",
          "在 Tia 页面上的 TikTok 卡片中连接：用 TikTok 登录，并保持所有权限开启。",
          "TikTok 发布的批准卡片就是 TikTok 的发布页面。谁可以观看、是否允许评论、合拍和拼接、是否属于商业内容，都由你选择，不会替你预先选好；你也可以修改文案。只能在网页版 Agent OS 中批准。",
          "在发布卡片内播放视频，确认后再选择“批准并发布”。更大的控件方便在手机上检查，重新连接 TikTok 时也会保留草稿文案。",
          "当你断开 TikTok 连接，或在 TikTok 设置中移除 Agent OS 时，Tia 从 TikTok 保存的信息会从它的对话和记录中删除。",
        ],
      },
    },
  },
  {
    id: "2026-11-10-archived-agents-leave-sidebar",
    date: "2026-11-10",
    kind: "app",
    copy: {
      en: {
        title: "Archived agents leave the sidebar",
        changes: [
          "An archived agent no longer appears in the sidebar's agent list, where it showed up next to a new agent with the same name even though it can't answer. It is still on the Agents page, where you can restore it.",
        ],
      },
      ja: {
        title: "アーカイブしたエージェントをサイドバーに表示しないように",
        changes: [
          "アーカイブしたエージェントは、サイドバーのエージェント一覧に表示されなくなりました。これまでは応答できないのに一覧に残り、同じ名前の新しいエージェントと並んで表示されていました。エージェントページには引き続き表示され、そこから元に戻せます。",
        ],
      },
      "zh-CN": {
        title: "已归档的智能体不再显示在侧边栏",
        changes: [
          "已归档的智能体不再出现在侧边栏的智能体列表中。此前它虽然无法回复，却仍留在列表里，和同名的新智能体并排显示。它仍会显示在智能体页面，可以在那里恢复。",
        ],
      },
    },
  },
  {
    id: "2026-11-10-audit-active-agent-total",
    date: "2026-11-10",
    kind: "app",
    copy: {
      en: {
        title: "Active agents shown alongside the total",
        changes: [
          "The Active agents card in Audit → Overview now shows the active count alongside the total, such as 19 / 143, and uses the Agent OS agent icon.",
        ],
      },
      ja: {
        title: "稼働エージェント数と総数を並べて表示",
        changes: [
          "監査 → 概要の稼働エージェントカードに、19 / 143 のように稼働数と総数を並べて表示するようになりました。アイコンも Agent OS のエージェントアイコンに統一しました。",
        ],
      },
      "zh-CN": {
        title: "同时显示活跃智能体数量和总数",
        changes: [
          "审计 → 概览中的活跃智能体卡片现在同时显示活跃数量和总数，例如 19 / 143，并使用 Agent OS 的智能体图标。",
        ],
      },
    },
  },
  {
    id: "2026-11-10-usage-agent-model",
    date: "2026-11-10",
    kind: "app",
    copy: {
      en: {
        title: "A clearer Audit Overview",
        changes: [
          "Usage, runs and active agents lead the overview. The compact agent list shows the top 10 with their icons, owners and models; sort by usage or runs, show all agents, or expand a row for token and connection details. Member growth is available below the list.",
          "In Audit → Overview, each agent's usage row now shows the model the agent is set to. It is the current model, so an agent whose model changed during the selected range shows the new one.",
        ],
      },
      ja: {
        title: "監査の概要を見やすく改善",
        changes: [
          "使用量・実行回数・稼働エージェントを概要の先頭にまとめました。エージェント一覧は上位10件のアイコン・オーナー・モデルを表示し、使用量や実行回数での並べ替え、全件表示、行を開いてトークンや接続の詳細確認ができます。メンバー数の推移は一覧の下から確認できます。",
          "監査 → 概要のエージェント別の使用量に、各エージェントに設定されているモデルが表示されるようになりました。表示されるのは現在のモデルのため、選択した期間中にモデルを変更したエージェントには変更後のモデルが表示されます。",
        ],
      },
      "zh-CN": {
        title: "更清晰的审计概览",
        changes: [
          "概览顶部集中显示用量、运行次数和活跃智能体。紧凑列表默认显示前10个智能体的图标、所有者和模型，可按用量或运行次数排序、显示全部，或展开查看词元和连接详情。成员增长趋势可在列表下方查看。",
          "在审计 → 概览中，每个智能体的用量行现在会显示该智能体设置的模型。显示的是当前模型，因此在所选时间范围内更换过模型的智能体会显示更换后的模型。",
        ],
      },
    },
  },
  {
    id: "2026-11-10-youtube-specialist",
    date: "2026-11-10",
    kind: "app",
    copy: {
      en: {
        title: "YouTube Yara, a specialist that runs your YouTube channel",
        changes: [
          "YouTube Yara turns your clips into videos and Shorts with subtitles, writes the title and description, uploads or schedules them after you approve, answers comments as your channel and reports how your videos are doing. Add Yara from Talent; it needs agent computer 0.254.0.",
          "Connect Yara with the YouTube card on its page: sign in with Google and pick your channel, no keys or developer account needed.",
          "The approval card for a YouTube upload shows the video as it will be published: title and description with YouTube's limits, who can watch and when, whether it's made for kids, the AI label, thumbnail and playlist. Replies show the comment they answer.",
          "What Yara reads from YouTube is kept only as long as YouTube allows. Disconnecting YouTube removes it from Yara's conversations and records within a week, and video details and comments older than about three weeks are removed on their own; where one was, the conversation says the data was deleted, and asking again fetches it fresh. Analytics figures stay while the connection does.",
        ],
      },
      ja: {
        title: "YouTube チャンネルを運営するスペシャリスト YouTube Yara",
        changes: [
          "YouTube Yara は、動画素材を字幕付きの動画やショートに仕上げ、タイトルと説明を書き、あなたの承認後にアップロードや予約公開を行い、チャンネルとしてコメントに返信し、動画の成績を報告します。「人材」から追加できます。エージェントコンピューター 0.254.0 が必要です。",
          "Yara のページの YouTube カードで接続します。Google にサインインしてチャンネルを選ぶだけで、キーや開発者アカウントは不要です。",
          "YouTube へのアップロードの承認カードには、公開される動画の内容がそのまま表示されます。YouTube の上限に対するタイトルと説明、公開範囲と公開日時、子ども向けかどうか、AI ラベル、サムネイル、再生リストがわかります。返信の承認カードには、返信先のコメントも表示されます。",
          "Yara が YouTube から読み取った情報は、YouTube が認める期間だけ保存します。YouTube の接続を解除すると、1 週間以内に Yara の会話と記録から削除されます。また、約 3 週間より前の動画の詳細やコメントは自動的に削除され、その箇所には削除済みであることが表示されます。もう一度依頼すれば最新の情報を取得します。アナリティクスの数値は、接続している間は残ります。",
        ],
      },
      "zh-CN": {
        title: "YouTube Yara：帮你运营 YouTube 频道的专家",
        changes: [
          "YouTube Yara 会把你的素材做成带字幕的视频和 Shorts，撰写标题和说明，经你批准后上传或定时发布，以频道身份回复评论，并汇报视频表现。可以从“人才”添加，需要智能体电脑 0.254.0。",
          "在 Yara 页面上的 YouTube 卡片中连接：用 Google 登录并选择你的频道即可，不需要密钥或开发者账号。",
          "YouTube 上传的批准卡片会直接显示将要发布的内容：相对 YouTube 上限的标题和说明、谁可以观看以及何时公开、是否面向儿童、AI 标注、缩略图和播放列表。回复的批准卡片会显示所回复的评论。",
          "Yara 从 YouTube 读取的信息只在 YouTube 允许的期限内保存。断开 YouTube 连接后，这些信息会在一周内从 Yara 的对话和记录中删除；约三周之前的视频信息和评论也会自动删除，原位置会显示数据已删除，再次提问即可重新获取。分析数据在保持连接期间会保留。",
        ],
      },
    },
  },
  {
    id: "2026-11-10-data-deletion",
    date: "2026-11-10",
    kind: "app",
    copy: {
      en: {
        title: "Deletions are finished and checked, even when something fails",
        changes: [
          "Deleting an agent now also removes what the app kept about it outside the agent itself: its channel connections, the people linked to it on LINE and other channels, its records of sent email, and its task runs. A task that was assigned to the agent becomes unassigned instead of blocking the delete.",
          "If part of a deletion can't finish right away, for example because the agent computer is asleep, it continues in the background until a final check finds nothing left. The agent leaves the app immediately either way.",
          "Deleting an agent computer now double-checks that its cloud storage is empty, and no longer fails when one of its tasks was watching a Drive folder.",
        ],
      },
      ja: {
        title: "削除は、途中で失敗しても最後まで実行され、確認されます",
        changes: [
          "エージェントを削除すると、エージェント本体以外にアプリが保持していた情報も削除されるようになりました。チャネルの接続、LINEなどのチャネルでエージェントに紐づいた人の情報、メール送信の記録、タスクの実行記録です。エージェントに割り当てられていたタスクは、削除を妨げるのではなく、未割り当てになります。",
          "エージェントコンピューターがスリープ中などで削除の一部がすぐに終わらない場合は、最後の確認で何も残っていない状態になるまでバックグラウンドで続けます。どちらの場合も、エージェントはアプリからすぐに消えます。",
          "エージェントコンピューターを削除すると、クラウドストレージが空になったことを再確認するようになりました。また、タスクがドライブのフォルダーを監視していた場合に削除が失敗する問題を修正しました。",
        ],
      },
      "zh-CN": {
        title: "删除即使中途失败，也会执行到底并经过检查",
        changes: [
          "删除智能体时，应用在智能体本身之外保存的相关信息现在也会删除：它的渠道连接、在 LINE 等渠道上与它关联的人员信息、邮件发送记录，以及任务运行记录。原本分配给该智能体的任务会变为未分配，而不再阻止删除。",
          "如果删除的一部分无法立即完成（例如智能体电脑处于休眠状态），会在后台继续，直到最后一次检查确认没有残留。无论哪种情况，智能体都会立即从应用中消失。",
          "删除智能体电脑时，现在会再次确认其云存储已清空；任务正在监视云盘文件夹时删除失败的问题也已修复。",
        ],
      },
    },
  },
  {
    id: "2026-11-10-legal-pages",
    date: "2026-11-10",
    kind: "app",
    copy: {
      en: {
        title: "Privacy Policy and Terms of Service",
        changes: [
          "Agent OS now has a Privacy Policy and Terms of Service, in English, Japanese and Chinese. The policy explains what Agent OS collects, how agents use data from Google and YouTube, and how to delete your data.",
          "Both are linked at the bottom of the homepage and under the sign-in form, and can be read without signing in.",
        ],
      },
      ja: {
        title: "プライバシーポリシーと利用規約",
        changes: [
          "Agent OSのプライバシーポリシーと利用規約を、日本語・英語・中国語で公開しました。Agent OSが取得する情報、エージェントによるGoogleやYouTubeのデータの使い方、データの削除方法を説明しています。",
          "どちらもホームページの一番下とサインインフォームの下にリンクがあり、サインインせずに読めます。",
        ],
      },
      "zh-CN": {
        title: "隐私政策和服务条款",
        changes: [
          "Agent OS 发布了隐私政策和服务条款，提供中文、日文和英文版本。隐私政策说明了 Agent OS 收集哪些信息、智能体如何使用来自 Google 和 YouTube 的数据，以及如何删除你的数据。",
          "两者的链接位于首页底部和登录表单下方，无需登录即可阅读。",
        ],
      },
    },
  },
  {
    id: "2026-11-09-user-message-copy",
    date: "2026-11-09",
    kind: "app",
    copy: {
      en: {
        title: "Copy your own messages in chat",
        changes: [
          "A Copy button now sits under each message you send, next to Add as test. It copies the words you wrote; a slash command copies as the command you chose.",
          "Both are icon buttons that show their name when you point at them. On a phone, press and hold the message to show them.",
        ],
      },
      ja: {
        title: "会話で自分のメッセージをコピー",
        changes: [
          "送信したメッセージの下、「テストとして追加」の隣にコピーのボタンが付きました。あなたが書いた文章をコピーします。スラッシュコマンドは選んだコマンドとしてコピーされます。",
          "どちらもアイコンのボタンで、カーソルを合わせると名前が表示されます。スマートフォンではメッセージを長押しすると表示されます。",
        ],
      },
      "zh-CN": {
        title: "在对话中复制自己的消息",
        changes: [
          "你发送的每条消息下方，“添加为测试”旁边新增了复制按钮。它复制你写的文字；斜杠命令会复制为你选择的命令。",
          "两个都是图标按钮，鼠标指向时显示名称。在手机上，长按消息即可显示。",
        ],
      },
    },
  },
  {
    id: "2026-11-09-note-specialist",
    date: "2026-11-09",
    kind: "app",
    copy: {
      en: {
        title: "note しおり, a specialist that writes and publishes on note",
        changes: [
          "note しおり writes articles in your voice and publishes them on your note account: title, headings, header image and pictures, built in note's own editor. Add しおり from Talent; it needs agent computer 0.253.0.",
          "しおり shows you the finished article and a screenshot of note's preview, and publishes only when you say yes. In a scheduled task it saves a draft and tells you it's waiting.",
          "note has no official API, so しおり works in note's editor in its own browser, one article at a time. Sign in to note once in しおり's browser and it stays signed in.",
        ],
      },
      ja: {
        title: "note で書いて公開するスペシャリスト note しおり",
        changes: [
          "note しおり はあなたの口調で記事を書き、あなたの note アカウントで公開します。タイトル、見出し、見出し画像、写真まで、note のエディタで仕上げます。「人材」から追加できます。エージェントコンピューター 0.253.0 が必要です。",
          "しおり は完成した記事と note のプレビューのスクリーンショットを見せ、あなたが「はい」と言ったときだけ公開します。予定実行のタスクでは下書き保存して、公開を待っていることを知らせます。",
          "note には公式 API がないため、しおり は自分のブラウザで note のエディタを使い、1 本ずつ進めます。しおり のブラウザで note に一度サインインすれば、そのままサインインした状態が続きます。",
        ],
      },
      "zh-CN": {
        title: "note しおり：在 note 上写作并发布的专家",
        changes: [
          "note しおり 用你的语气撰写文章并发布到你的 note 账号：标题、小标题、标题图片和配图，都在 note 自己的编辑器里完成。可以从“人才”添加，需要智能体电脑 0.253.0。",
          "しおり 会给你看完成的文章和 note 预览的截图，只在你同意后发布。在定时任务中，它会保存草稿并告诉你它在等待发布。",
          "note 没有官方 API，所以 しおり 在自己的浏览器里使用 note 的编辑器，一次一篇。在 しおり 的浏览器里登录 note 一次，之后会一直保持登录。",
        ],
      },
    },
  },
  {
    id: "2026-11-09-product-comparisons",
    date: "2026-11-09",
    kind: "app",
    copy: {
      en: {
        title: "Product comparisons in chat",
        changes: [
          "Japanese-yen prices now include Chinese-yuan reference amounts using one verified, dated rate. Missing rates stay unconfirmed; payment-provider rates and fees may differ.",
          "Product shortlists use a magazine layout designed for phones, with visible shopping preferences, single-column alternatives, readable totals and large Buy this for me buttons that continue in chat. The cash payment is prominent, with later points and conditional rewards shown separately. Sending these shortlists requires agent computer version 0.251.0.",
        ],
      },
      ja: {
        title: "会話の商品比較カード",
        changes: [
          "日本円の価格に、確認済みの日付付きレートによる人民元の目安を併記します。不明なレートは未確認のまま表示し、決済会社のレートや手数料との差を明示します。",
          "商品をスマートフォン向けの雑誌風レイアウトで紹介します。選ぶ条件を上部に示し、候補は1列で、金額は読みやすく、購入準備のボタンは押しやすく表示します。「これを代わりに買って」で会話を続けられ、支払額と後日付与のポイント・条件付き特典を分けて表示します。送信にはエージェントコンピューターのバージョン 0.251.0 が必要です。",
        ],
      },
      "zh-CN": {
        title: "对话中的商品比较卡片",
        changes: [
          "日元价格旁新增人民币参考金额，使用同一份已核实且注明日期的汇率。缺失汇率会显示待确认，实际支付机构的汇率与手续费可能不同。",
          "商品采用手机优先的杂志式设计：顶部展示购物偏好，候选单列排列，金额清晰，按钮易于点击。点击“这件，帮我买”即可在对话中继续，预计实付突出显示，之后返还的积分与附条件奖励单独列出。发送这类展示需要智能体电脑版本 0.251.0。",
        ],
      },
    },
  },
  {
    id: "2026-11-09-linkedin-specialist",
    date: "2026-11-09",
    kind: "app",
    copy: {
      en: {
        title: "LinkedIn Lena, a specialist that posts on your LinkedIn",
        changes: [
          "LinkedIn Lena drafts posts in your voice and publishes them on your LinkedIn profile after you approve, with photos, a slide or PDF carousel, a video, a link card or a poll. Add Lena from Talent; it needs agent computer 0.249.0.",
          "Connect Lena with the LinkedIn card on its page: sign in with LinkedIn, no keys or developer account needed. The card shows whose profile Lena posts on and until when the sign-in lasts — LinkedIn asks for a reconnect every 60 days.",
          "The approval card for a LinkedIn post shows the post itself: its length against LinkedIn's 3,000 characters, where the feed cuts it off behind “…see more”, who can see it, and what it carries.",
        ],
      },
      ja: {
        title: "LinkedIn に投稿するスペシャリスト LinkedIn Lena",
        changes: [
          "LinkedIn Lena はあなたの口調で投稿を下書きし、承認後にあなたの LinkedIn プロフィールに公開します。写真、スライドや PDF のカルーセル、動画、リンクカード、アンケートも付けられます。「人材」から追加できます。エージェントコンピューター 0.249.0 が必要です。",
          "Lena のページの LinkedIn カードで接続します。LinkedIn にサインインするだけで、キーや開発者アカウントは不要です。カードには、Lena がどのプロフィールに投稿するか、サインインがいつまで有効かが表示されます。LinkedIn では 60 日ごとに再接続が必要です。",
          "LinkedIn 投稿の承認カードに、投稿そのものが表示されます。LinkedIn の上限 3,000 文字に対する長さ、フィードで「…もっと見る」に折りたたまれる位置、公開範囲、添付の内容がわかります。",
        ],
      },
      "zh-CN": {
        title: "LinkedIn Lena：在你的 LinkedIn 上发帖的专家",
        changes: [
          "LinkedIn Lena 会用你的语气起草帖子，经你批准后发布到你的 LinkedIn 主页，可附照片、幻灯片或 PDF 轮播、视频、链接卡片或投票。可以从“人才”添加，需要智能体电脑 0.249.0。",
          "在 Lena 页面上的 LinkedIn 卡片中连接：登录 LinkedIn 即可，不需要密钥或开发者账号。卡片会显示 Lena 在谁的主页发帖，以及登录的有效期——LinkedIn 要求每 60 天重新连接一次。",
          "LinkedIn 帖子的批准卡片会直接显示帖子内容：相对 LinkedIn 3,000 字上限的长度、动态中在“…展开”处折叠的位置、可见范围以及附件内容。",
        ],
      },
    },
  },
  {
    id: "2026-11-08-x-specialist",
    date: "2026-11-08",
    kind: "app",
    copy: {
      en: {
        title: "X Xavi, a specialist that runs your X account",
        changes: [
          "X Xavi drafts posts and threads, answers people who mention or message your account, and reports how your posts do. Add Xavi from Talent; it needs agent computer 0.247.0.",
          "Connect Xavi with the X card on its page: paste the four keys of your own X developer app (console.x.com). Agent OS checks them with X before saving and shows which account Xavi posts as and whether it can reach DMs. Each agent connects its own account, and the keys are never shared with other agents.",
          "The approval card for a post now shows the posts themselves, with X's character count, a warning when a post contains a link, and what X will bill.",
        ],
      },
      ja: {
        title: "X アカウントを運用するスペシャリスト X Xavi",
        changes: [
          "X Xavi は投稿やスレッドを下書きし、アカウントをメンションした人や DM をくれた人に返信し、投稿の反応をレポートします。「人材」から追加できます。エージェントコンピューター 0.247.0 が必要です。",
          "Xavi のページの X カードで接続します。ご自身の X 開発者アプリ（console.x.com）の 4 つのキーを貼り付けてください。Agent OS は保存前に X でキーを確認し、Xavi がどのアカウントとして投稿するか、DM を扱えるかを表示します。アカウントはエージェントごとに接続し、キーをほかのエージェントと共有することはありません。",
          "投稿の承認カードに、投稿そのものが X の文字数カウント、リンクを含む場合の注意、X が請求する金額とともに表示されるようになりました。",
        ],
      },
      "zh-CN": {
        title: "X Xavi：运营你 X 账号的专家",
        changes: [
          "X Xavi 会起草帖子和串推，回复提及你账号或给你发私信的人，并汇报帖子的表现。可以从“人才”添加，需要智能体电脑 0.247.0。",
          "在 Xavi 页面上的 X 卡片中连接：粘贴你自己的 X 开发者应用（console.x.com）的四个密钥。Agent OS 会在保存前向 X 核验，并显示 Xavi 以哪个账号发帖、能否处理私信。每个智能体连接自己的账号，密钥从不与其他智能体共享。",
          "帖子的批准卡片现在会直接显示帖子内容，附上 X 的字数统计、含链接时的提醒，以及 X 将收取的费用。",
        ],
      },
    },
  },
  {
    id: "2026-11-08-takeover-passkey-hint",
    date: "2026-11-08",
    kind: "app",
    copy: {
      en: {
        title: "The take-control window explains passkeys",
        changes: [
          "When you take control of an agent's browser, the window now says that passkeys on your phone or computer can't be used there, so if the page asks for one, choose another way to sign in.",
        ],
      },
      ja: {
        title: "ブラウザ操作の画面でパスキーについて案内",
        changes: [
          "エージェントのブラウザを操作する画面に、スマートフォンやパソコンのパスキーはそこでは使えないため、パスキーを求められたら別の方法でサインインするよう表示されるようになりました。",
        ],
      },
      "zh-CN": {
        title: "接管浏览器的窗口会说明通行密钥",
        changes: [
          "接管智能体的浏览器时，窗口现在会说明手机或电脑上的通行密钥无法在那里使用；如果页面要求使用通行密钥，请选择其他登录方式。",
        ],
      },
    },
  },
  {
    id: "2026-11-08-create-skill-attaches",
    date: "2026-11-08",
    kind: "app",
    copy: {
      en: {
        title: "/create-skill adds the skill to the agent",
        changes: [
          "The /create-skill command now adds the new skill to the agent you made it with, so the agent uses it from its next reply. Before, the skill only went into the skill library. Other agents can still add it from their own Skills tab.",
          "If you can't edit that agent, it says so, and someone who can edit it adds the skill from its Skills tab.",
        ],
      },
      ja: {
        title: "/create-skill でスキルをエージェントに追加",
        changes: [
          "/create-skill コマンドで作ったスキルが、そのエージェント自身に追加されるようになり、次の返信から使われます。これまではスキルライブラリに入るだけでした。ほかのエージェントも、それぞれのスキルタブから追加できます。",
          "そのエージェントを編集できない場合はその旨が表示され、編集できる人がスキルタブから追加します。",
        ],
      },
      "zh-CN": {
        title: "/create-skill 会把技能添加给智能体",
        changes: [
          "用 /create-skill 命令创建的技能，现在会添加给创建它的那个智能体，从它的下一条回复开始使用。以前技能只会进入技能库。其他智能体仍可在各自的技能标签页中添加。",
          "如果你无法编辑该智能体，它会告诉你，由能编辑它的人在技能标签页中添加。",
        ],
      },
    },
  },
  {
    id: "2026-11-08-chat-no-false-busy-card",
    date: "2026-11-08",
    kind: "app",
    copy: {
      en: {
        title: "Replies that mention an error stay replies, and failed runs can be retried",
        changes: [
          "When an agent's reply quoted an error from a connected service, such as \"Too many requests\" or a rate limit, the chat could replace the whole reply with \"The model is busy\". The reply now shows as written. Error cards appear only when the agent's run actually failed.",
          "When a run fails because the AI model is busy or the connection dropped, the error card now has a button. Try again sends your message again if the agent hadn't started any work yet; Continue asks the agent to pick up where it stopped if it had, so finished steps aren't repeated.",
        ],
      },
      ja: {
        title: "エラーに触れた返信もそのまま表示、失敗した実行は再試行可能に",
        changes: [
          "エージェントが接続先サービスのエラー（「Too many requests」やリクエスト制限など）を返信で伝えると、チャットが返信全体を「モデルが混雑しています」に置き換えてしまうことがありました。返信は書かれたとおりに表示されるようになり、エラーカードはエージェントの実行が実際に失敗したときだけ表示されます。",
          "AIモデルの混雑や接続切れで実行が失敗したとき、エラーカードにボタンが表示されるようになりました。エージェントがまだ作業を始めていなければ「再試行」でメッセージを再送信し、作業の途中だった場合は「続行」で中断したところから続けるよう依頼するため、完了した手順は繰り返されません。",
        ],
      },
      "zh-CN": {
        title: "提到错误的回复照常显示，失败的运行可以重试",
        changes: [
          "智能体在回复中转述所连接服务的错误（如“Too many requests”或请求频率限制）时，聊天可能会把整条回复替换为“模型繁忙”。现在回复会按原文显示，只有智能体的运行真正失败时才会显示错误卡片。",
          "当运行因 AI 模型繁忙或连接中断而失败时，错误卡片上现在会显示一个按钮。如果智能体尚未开始工作，“重试”会重新发送你的消息；如果已经做了一部分，“继续”会请它从中断处接着做，已完成的步骤不会重复。",
        ],
      },
    },
  },
  {
    id: "2026-11-08-chat-attachment-pills",
    date: "2026-11-08",
    kind: "app",
    copy: {
      en: {
        title: "Compact file attachments in chat",
        changes: [
          "Sent documents now appear as compact file pills inside your message, without duplicate cards above it. Long names shorten while keeping the extension visible; click a pill to preview the file. Images keep their previews.",
          "Japanese filenames now resolve consistently, and older messages or messages containing only attachments also show file pills.",
        ],
      },
      ja: {
        title: "チャットの添付ファイルをコンパクトに表示",
        changes: [
          "送信した書類はメッセージ内のコンパクトなファイルボタンで表示され、上部のカードとの重複がなくなりました。長い名前は拡張子を残して省略され、クリックするとプレビューが開きます。画像のプレビューは引き続き表示されます。",
          "日本語のファイル名も正しく認識されるようになりました。過去のメッセージや添付ファイルだけのメッセージにもファイルボタンを表示します。",
        ],
      },
      "zh-CN": {
        title: "聊天附件显示更紧凑",
        changes: [
          "发送的文档现在以紧凑的文件胶囊按钮显示在消息中，不再在上方重复显示卡片。长文件名会缩短并保留扩展名，点击即可预览。图片仍保留预览。",
          "日文文件名现在也能正确识别。历史消息和仅包含附件的消息同样会显示文件胶囊按钮。",
        ],
      },
    },
  },
  {
    id: "2026-11-08-chat-panel-header",
    date: "2026-11-08",
    kind: "app",
    copy: {
      en: {
        title: "Open the agent panel from the header",
        changes: [
          "On tablets and narrow desktop windows, the agent panel button now sits beside Search in the top header, clear of Call and Settings. It disappears when the panel fits beside the chat.",
        ],
      },
      ja: {
        title: "ヘッダーからエージェントパネルを開く",
        changes: [
          "タブレットや幅の狭いデスクトップ画面では、エージェントパネルを開くボタンを上部ヘッダーの検索の隣に移動しました。通話や設定のボタンに重ならず、チャットの横にパネルを表示できる幅になると非表示になります。",
        ],
      },
      "zh-CN": {
        title: "从顶部栏打开智能体面板",
        changes: [
          "在平板电脑和较窄的桌面窗口中，智能体面板按钮现在位于顶部栏的搜索按钮旁，不再遮挡通话和设置按钮。当聊天旁有足够空间显示面板时，该按钮会自动隐藏。",
        ],
      },
    },
  },
  {
    id: "2026-11-08-localized-agent-tools",
    date: "2026-11-08",
    kind: "app",
    copy: {
      en: {
        title: "See what each agent tool can do",
        changes: [
          "Agent profiles now show every tool and skill as compact pills. Tool names and explanations follow your language. Hover or focus a tool to read its explanation, or click or tap to keep it open.",
          "The same English, Japanese, and Simplified Chinese explanations appear in the chat sidebar and agent tool settings, without changing tool permissions.",
          "Retired tools left in older agent configurations no longer appear in capability lists or their counts. Past chat messages remain readable.",
        ],
      },
      ja: {
        title: "エージェントのツールでできることを確認",
        changes: [
          "エージェントのプロフィールに、すべてのツールとスキルをコンパクトな丸いボタンで表示するようになりました。ツール名と説明はお使いの言語で表示されます。ツールにカーソルを合わせるかキーボードでフォーカスすると説明が表示され、クリックやタップで開いたままにできます。",
          "チャットのサイドバーとツール設定にも、英語・日本語・簡体字中国語の同じ説明を表示します。ツールの権限は変わりません。",
          "古いエージェント設定に残っている廃止済みツールを、機能の一覧や件数に表示しなくなりました。過去のチャットメッセージは引き続き読めます。",
        ],
      },
      "zh-CN": {
        title: "了解智能体的工具能做什么",
        changes: [
          "智能体资料现在以紧凑的胶囊按钮显示全部工具和技能。工具名称和说明使用你的语言。悬停或通过键盘聚焦工具即可阅读说明，点击或轻触可保持打开。",
          "聊天侧栏和智能体工具设置也显示相同的英语、日语和简体中文说明，不改变工具权限。",
          "旧智能体配置中残留的已停用工具不再显示在能力列表中，也不再计入数量。历史聊天消息仍可阅读。",
        ],
      },
    },
  },
  {
    id: "2026-11-08-homepage-lin-rosa",
    date: "2026-11-08",
    kind: "app",
    copy: {
      en: {
        title: "Lin joins the homepage, and Rosa is marked coming soon",
        changes: [
          "Lin, who runs the Agent OS LINE Official Account, now has a card on the homepage: add Lin on LINE to ask how agents could help your team and request an invitation.",
          "Rosa's card now says Coming soon, since phone requests aren't open yet.",
        ],
      },
      ja: {
        title: "ホームページにLinが加わり、Rosaは近日公開に",
        changes: [
          "Agent OSのLINE公式アカウントを担当するLinのカードをホームページに追加しました。LINEで友だち追加すると、エージェントでチームの仕事をどう進められるかを相談でき、招待もリクエストできます。",
          "電話での受付はまだ始まっていないため、Rosaのカードに「近日公開」と表示するようにしました。",
        ],
      },
      "zh-CN": {
        title: "首页新增 Lin，Rosa 标为即将推出",
        changes: [
          "负责 Agent OS LINE 官方账号的 Lin 现在在首页有了自己的卡片：在 LINE 上添加 Lin，即可咨询智能体能如何帮助你的团队，并申请邀请。",
          "电话申请尚未开放，因此 Rosa 的卡片现在显示「即将推出」。",
        ],
      },
    },
  },
  {
    id: "2026-11-07-line-rin-account",
    date: "2026-11-07",
    kind: "app",
    copy: {
      en: {
        title: "LINE りん can run more of your Official Account",
        changes: [
          "An update for LINE りん adds the menu under your LINE chat and the account's numbers: messages left this month, followers, deliveries and menu taps. It needs agent computer version 0.235.0.",
        ],
      },
      ja: {
        title: "LINE りんが公式アカウントをさらに運用できるように",
        changes: [
          "LINE りんのアップデートで、トーク画面の下のメニューとアカウントの数値（今月の残り通数、友だち数、配信数、メニューのタップ数）を扱えるようになりました。エージェントコンピューターのバージョン 0.235.0 が必要です。",
        ],
      },
      "zh-CN": {
        title: "LINE りん 可以运营更多官方账号工作",
        changes: [
          "LINE りん 的更新加入了 LINE 聊天下方的菜单和账号数据：本月剩余消息数、关注者、送达数和菜单点击数。需要智能体电脑版本 0.235.0。",
        ],
      },
    },
  },
  {
    id: "2026-11-07-agent-computer-hero",
    date: "2026-11-07",
    kind: "app",
    copy: {
      en: {
        title: "Meet the agent computer",
        changes: [
          "The homepage now introduces how Agent OS turns a cloud computer into an agent computer for your team and AI agents. The organization chart in the hero demo is labeled Team, while Agent OS names the system that powers it.",
          "The hero dock and animation tour now group File system, Shared knowledge and Cloud storage together, in that order. Shared knowledge is the new name for the Project knowledge demo.",
        ],
      },
      ja: {
        title: "エージェントコンピューターを紹介",
        changes: [
          "ホームページで、Agent OSがクラウドコンピューターを、人とAIエージェントがともに働くエージェントコンピューターに変えることを紹介するようにしました。ヒーローデモの組織図は「チーム」と表示し、Agent OSは全体を支えるOSの名前として表示します。",
          "ヒーローのドックとアニメーションを、ファイルシステム、共有ナレッジ、クラウドストレージがこの順に並ぶように変更しました。プロジェクトの知識を紹介するデモは「共有ナレッジ」という名前になりました。",
        ],
      },
      "zh-CN": {
        title: "认识智能体电脑",
        changes: [
          "主页现在介绍 Agent OS 如何将云电脑变成团队与 AI 智能体共同工作的智能体电脑。首屏演示中的组织图标为“团队”，Agent OS 则作为整个系统的名称。",
          "首屏图标栏和动画现在依次展示文件系统、共享知识和云存储。项目知识演示更名为“共享知识”。",
        ],
      },
    },
  },
  {
    id: "2026-11-06-landing-hero-graph",
    date: "2026-11-06",
    kind: "app",
    copy: {
      en: {
        title: "The homepage shows the real Project graph",
        changes: [
          "The Local knowledge demo on the homepage now uses the same graph as Projects: a new Page joins the Project, then its links to other Pages and Tables in that same Project appear.",
        ],
      },
      ja: {
        title: "ホームページのデモを実際のプロジェクトグラフに更新",
        changes: [
          "ホームページの「ローカルナレッジ」のデモを、プロジェクトと同じグラフに変更しました。新しいページがプロジェクトに加わり、同じプロジェクト内の他のページやテーブルへのリンクがつながる様子を見られます。",
        ],
      },
      "zh-CN": {
        title: "主页演示改用真实的项目图谱",
        changes: [
          "主页的“本地知识”演示现在使用与项目相同的图谱：新页面加入项目后，可以看到它与同一项目内其他页面和表格的链接逐一出现。",
        ],
      },
    },
  },
  {
    id: "2026-11-05-landing-sana-sandbox-wording",
    date: "2026-11-05",
    kind: "app",
    copy: {
      en: {
        title: "Homepage wording corrected",
        changes: [
          "The homepage now says the command sandbox is on by default, and explains that Sana passes a request to the team only with the visitor's permission.",
        ],
      },
      ja: {
        title: "ホームページの表記を修正",
        changes: [
          "ホームページで、コマンドサンドボックスが初期設定で有効であること、Sanaは訪問者の了承を得てからリクエストをチームに伝えることを案内するようにしました。",
        ],
      },
      "zh-CN": {
        title: "修正首页文案",
        changes: [
          "首页现在说明命令沙箱默认开启，并说明 Sana 只有在访客同意后才会把申请转交给团队。",
        ],
      },
    },
  },
  {
    id: "2026-11-05-keychain-shared-private",
    date: "2026-11-05",
    kind: "app",
    copy: {
      en: {
        title: "Keychain splits into Shared and Private",
        changes: [
          "Settings → Keychain now has two groups. Shared is set by owners and admins. Private holds what belongs to the agents you own: website sign-ins, an agent's own keys, and its channel connections.",
          "Owners and admins can switch any shared key between All agents and By approval, and approve or remove agents. This needs agent computer version 0.230.0 or newer.",
          "Security: the web app no longer sends other people's sign-in usernames and sites, or hints of their agents' keys, to members' browsers.",
        ],
      },
      ja: {
        title: "キーチェーンが「共有」と「非公開」に分かれました",
        changes: [
          "設定 → キーチェーンが 2 つのグループになりました。「共有」はオーナーと管理者が設定します。「非公開」には、自分が所有するエージェントのもの（ウェブサイトのサインイン、エージェント専用のキー、チャネル接続）が入ります。",
          "オーナーと管理者は、共有キーごとに「すべてのエージェント」と「承認制」を切り替え、エージェントを承認または解除できます。エージェントコンピューターのバージョン 0.230.0 以降が必要です。",
          "セキュリティ: 他の人のサインインのユーザー名とサイト、エージェントのキーのヒントが、メンバーのブラウザーに送られないようになりました。",
        ],
      },
      "zh-CN": {
        title: "钥匙串分为“共享”和“私有”",
        changes: [
          "设置 → 钥匙串现在分为两组。“共享”由所有者和管理员设置。“私有”包含属于你所拥有智能体的内容：网站登录、智能体自己的密钥及其渠道连接。",
          "所有者和管理员可以为每个共享密钥切换“所有智能体”和“需批准”，并批准或移除智能体。此功能需要智能体电脑版本 0.230.0 或更新。",
          "安全：网页应用不再把他人的登录用户名和网站、以及其智能体密钥的提示发送到成员的浏览器。",
        ],
      },
    },
  },
  {
    id: "2026-11-05-project-graph",
    date: "2026-11-05",
    kind: "app",
    copy: {
      en: {
        title: "A clearer map of each Project",
        changes: [
          "The Graph view on a Project's Pages is now a flat map: the Project in the center, its folders and Tables around it, and what's inside them fanned out behind, with a searchable list beside it. It works on phones too.",
          "Hover or select something to see what links to it and what it links to. Focus shows it with its parent, what's inside it and its links.",
          "Pin a page for agents from its ⋯ menu, so they have its text on every turn in that Project's discussions.",
        ],
      },
      ja: {
        title: "プロジェクト全体を見渡しやすく",
        changes: [
          "プロジェクトのページのグラフ表示を平面のマップに一新しました。中央にプロジェクト、その周りにフォルダーとテーブル、さらに外側にそれぞれの中身が広がり、横には検索できる一覧があります。スマートフォンでも使えます。",
          "項目にカーソルを合わせるか選択すると、その項目へのリンクとその項目からのリンクが表示されます。フォーカスすると、親、中身、リンク先とともに表示します。",
          "ページの ⋯ メニューからエージェント向けにピン留めできます。そのプロジェクトのディスカッションの各ターンで、エージェントがページの内容を参照できます。",
        ],
      },
      "zh-CN": {
        title: "更清晰的项目全景图",
        changes: [
          "项目页面的图谱视图改为平面地图：项目位于中央，文件夹和表格环绕四周，其内容向外展开，旁边还有可搜索的列表。手机上也能使用。",
          "悬停或选中某一项，即可查看指向它的链接和它指向的链接。聚焦后会显示它的上级、内容和链接。",
          "可以在页面的 ⋯ 菜单中为智能体置顶页面，让智能体在该项目讨论的每一轮都能获得页面内容。",
        ],
      },
    },
  },
  {
    id: "2026-11-05-model-change-dialog",
    date: "2026-11-05",
    kind: "app",
    copy: {
      en: {
        title: "Changing a model tells you if its API key is missing",
        changes: [
          "When you pick a model, the confirmation now shows whether its API key is set on this agent computer. If it's missing, it says the agent can't respond until the key is added, and links to Keychain.",
          "The confirmation also shows model names as well as their ids, and its contents no longer run up to the edge of the dialog.",
        ],
      },
      ja: {
        title: "モデル変更時に API キーの未設定をお知らせ",
        changes: [
          "モデルを選ぶと、確認画面にそのモデルの API キーがこのエージェントコンピューターに設定されているかどうかが表示されるようになりました。未設定の場合は、キーを追加するまでエージェントが応答できないことを伝え、キーチェーンへのリンクを表示します。",
          "確認画面には ID に加えてモデル名も表示されるようになり、内容がダイアログの端に接しないようになりました。",
        ],
      },
      "zh-CN": {
        title: "更改模型时提示 API 密钥未设置",
        changes: [
          "选择模型时，确认窗口现在会显示此智能体电脑是否已设置该模型的 API 密钥。如果未设置，会说明添加密钥之前智能体无法回复，并提供钥匙串链接。",
          "确认窗口现在除 ID 外还会显示模型名称，内容也不再紧贴窗口边缘。",
        ],
      },
    },
  },
  {
    id: "2026-11-05-claude-5-5-models",
    date: "2026-11-05",
    kind: "app",
    copy: {
      en: {
        title: "Claude Sonnet 5.5 and Claude Haiku 5.5 in the model list",
        changes: [
          "An agent's LLM settings now offer Claude Sonnet 5.5 and Claude Haiku 5.5 in place of Claude Sonnet 5 and Claude Haiku 4.5. Claude Haiku 5.5 needs agent computer version 0.228.0 or newer.",
          "Agents already on Claude Sonnet 5 or Claude Haiku 4.5 stay on them until someone picks another model, but no longer switch to another model when theirs is overloaded.",
        ],
      },
      ja: {
        title: "モデル一覧に Claude Sonnet 5.5 と Claude Haiku 5.5 を追加",
        changes: [
          "エージェントの LLM 設定で、Claude Sonnet 5 と Claude Haiku 4.5 に代わって Claude Sonnet 5.5 と Claude Haiku 5.5 を選べるようになりました。Claude Haiku 5.5 には、エージェントコンピューターのバージョン 0.228.0 以降が必要です。",
          "Claude Sonnet 5 または Claude Haiku 4.5 を使っているエージェントは、別のモデルを選ぶまでそのまま動作します。ただし、モデルが混雑しているときに別のモデルへ切り替わることはなくなります。",
        ],
      },
      "zh-CN": {
        title: "模型列表新增 Claude Sonnet 5.5 和 Claude Haiku 5.5",
        changes: [
          "智能体的 LLM 设置现在提供 Claude Sonnet 5.5 和 Claude Haiku 5.5，取代 Claude Sonnet 5 和 Claude Haiku 4.5。Claude Haiku 5.5 需要智能体电脑版本 0.228.0 或更新版本。",
          "正在使用 Claude Sonnet 5 或 Claude Haiku 4.5 的智能体会继续使用这些模型，直到有人选择其他模型，但在模型过载时不会再切换到其他模型。",
        ],
      },
    },
  },
  {
    id: "2026-11-05-traces-internal-threads",
    date: "2026-11-05",
    kind: "app",
    copy: {
      en: {
        title: "Traces load alongside internal agent runs",
        changes: [
          "Fixed Audit traces failing to load when an internal agent run appears in the results. These runs stay listed with private content hidden and no broken conversation link.",
        ],
      },
      ja: {
        title: "エージェントの内部実行を含むトレースも読み込み可能に",
        changes: [
          "エージェントの内部実行が結果に含まれると監査のトレースを読み込めない問題を修正しました。内部実行は非公開の内容を隠したまま一覧に表示され、開けない会話リンクも表示されなくなります。",
        ],
      },
      "zh-CN": {
        title: "包含智能体内部运行的追踪也能正常加载",
        changes: [
          "修复了结果包含智能体内部运行时，审计追踪无法加载的问题。这些运行仍会显示在列表中，私密内容保持隐藏，也不会再显示无法打开的对话链接。",
        ],
      },
    },
  },
  {
    id: "2026-11-05-landing-no-whatsapp",
    date: "2026-11-05",
    kind: "app",
    copy: {
      en: {
        title: "WhatsApp removed from the homepage",
        changes: [
          "The homepage's channel lists no longer include WhatsApp, because agents can't connect to it.",
        ],
      },
      ja: {
        title: "ホームページのチャネル一覧から WhatsApp を削除",
        changes: [
          "エージェントを WhatsApp に接続できないため、ホームページのチャネル一覧から外しました。",
        ],
      },
      "zh-CN": {
        title: "首页渠道列表移除 WhatsApp",
        changes: [
          "由于智能体无法连接 WhatsApp，首页的渠道列表不再显示它。",
        ],
      },
    },
  },
  {
    id: "2026-11-04-power-one-dialog",
    date: "2026-11-04",
    kind: "app",
    copy: {
      en: {
        title: "Power settings stay in one dialog",
        changes: [
          "Confirming Always on, or allowing sleep while channels are connected, now happens inside the Power dialog instead of in a second dialog on top of it. Back returns to your choices.",
        ],
      },
      ja: {
        title: "電源の設定をひとつのダイアログで",
        changes: [
          "常時オンの確認や、チャネルを接続したままスリープを許可する確認を、ダイアログを重ねずに電源ダイアログ内で行えるようになりました。「戻る」で選択内容に戻れます。",
        ],
      },
      "zh-CN": {
        title: "电源设置保持在同一个对话框中",
        changes: [
          "确认始终开启，或在已连接渠道时允许休眠，现在都在电源对话框内完成，不再叠加第二个对话框。点击“返回”可回到你的选择。",
        ],
      },
    },
  },
  {
    id: "2026-11-04-file-link-share",
    date: "2026-11-04",
    kind: "app",
    copy: {
      en: {
        title: "Share a file link with anyone",
        changes: [
          "The page for a file an agent sent now has a Share button. Any member can switch the link between members of the agent computer and anyone with the link.",
          "A public file's link still stops working 30 days after the agent made it.",
        ],
      },
      ja: {
        title: "ファイルのリンクを誰とでも共有",
        changes: [
          "エージェントが送ったファイルのページに共有ボタンを追加しました。メンバーなら誰でも、リンクを開ける人をエージェントコンピューターのメンバーとリンクを知っている全員の間で切り替えられます。",
          "公開したファイルのリンクも、エージェントが作成してから 30 日で無効になります。",
        ],
      },
      "zh-CN": {
        title: "可与任何人共享文件链接",
        changes: [
          "智能体发送的文件页面现在有共享按钮。任何成员都可以在智能体电脑的成员和任何拥有链接的人之间切换链接的打开范围。",
          "公开的文件链接同样在智能体创建 30 天后失效。",
        ],
      },
    },
  },
  {
    id: "2026-11-04-browser-ben-seed",
    date: "2026-11-04",
    kind: "app",
    copy: {
      en: {
        title: "New agent computers start with Browser Ben",
        changes: [
          "A new agent computer now has Browser Ben on your team from the start, ready to browse websites, fill in forms and download files without adding anything first.",
          "Everyone who joins an agent computer gets their own Browser Ben, with its own sign-ins, private to them.",
          "Existing agent computers and members don't change. You can still add Browser Ben from the Talent pool.",
          "The homepage now shows the four agents a team starts with.",
        ],
      },
      ja: {
        title: "新しいエージェントコンピューターに最初から Browser Ben",
        changes: [
          "新しいエージェントコンピューターでは、最初から Browser Ben がチームにいます。追加の手順なしで、Web サイトの閲覧、フォーム入力、ファイルのダウンロードを任せられます。",
          "エージェントコンピューターに参加するメンバーにも、それぞれ専用の Browser Ben が用意されます。サインイン情報も本人専用で、ほかのメンバーには公開されません。",
          "既存のエージェントコンピューターとメンバーに変更はありません。これまでどおりタレントプールから追加できます。",
          "ホームページで、チームが最初から利用できる4つのエージェントを紹介するようになりました。",
        ],
      },
      "zh-CN": {
        title: "新智能体电脑一开始就有 Browser Ben",
        changes: [
          "新智能体电脑从一开始就有 Browser Ben 在你的团队中，无需额外添加，即可让它浏览网站、填写表单和下载文件。",
          "每位加入智能体电脑的成员都会获得自己的 Browser Ben，登录信息也各自独立，仅本人可用。",
          "现有智能体电脑和成员不受影响。你仍可从人才库添加 Browser Ben。",
          "首页现在展示团队一开始就拥有的四位智能体。",
        ],
      },
    },
  },
  {
    id: "2026-11-04-landing-company-info",
    date: "2026-11-04",
    kind: "app",
    copy: {
      en: {
        title: "Company details on the homepage",
        changes: [
          "The homepage footer now says who develops Agent OS: Funfo Inc., where more than 100 agents support the team, with a link to the company's site. Company info in the homepage menu goes straight to it.",
          "The homepage introduction, footer and site descriptions now explain how Agent OS turns an agent computer into a place where the whole team works with its agents. The headline, page titles and share images introduce an OS designed for teamwork on an agent computer.",
          "The homepage demo now opens with an Agent OS app before Browser. Its org chart follows the app's dotted canvas and hand-drawn agent cards, connecting three signed-in members to their agents and showing who is working.",
          "The homepage computer demo has a slimmer frame, a compact dock with labels for every app, and a clearer Keychain illustration. Narrow desktop views keep the desktop layout instead of switching to a tall phone layout inside the monitor.",
        ],
      },
      ja: {
        title: "ホームページに会社情報を掲載",
        changes: [
          "ホームページのフッターに、Agent OSを開発するファンフォ株式会社と、社内で100を超えるエージェントがチームを支えていることを、会社のサイトへのリンクとともに掲載しました。メニューの「会社情報」からすぐに移動できます。",
          "ホームページの紹介文、フッター、サイトの説明文で、Agent OSがエージェントコンピューターをチーム全員がエージェントとともに働く場所に変えることを説明。見出し、ページタイトル、シェア画像では、エージェントコンピューターでチームが協働するためのOSとして紹介しています。",
          "ホームページのデモは、ブラウザの前に Agent OS アプリから始まります。実際のアプリと同じドット背景と手描き風のカードで組織図を表示し、ログイン中の3人のメンバーとそれぞれのエージェントをつなぎ、作業中の状態を示します。",
          "ホームページのコンピューターデモを、細いフレーム、各アプリ名が見えるコンパクトなドック、わかりやすいキーチェーンの図に整えました。幅の狭いデスクトップ画面でも、モニター内はデスクトップのレイアウトを保ちます。",
        ],
      },
      "zh-CN": {
        title: "首页新增公司信息",
        changes: [
          "首页页脚现在说明 Agent OS 由 Funfo Inc. 开发，公司内部有超过 100 个智能体为团队提供支持，并附上公司网站链接。点击首页菜单中的“公司信息”即可直接跳转。",
          "首页介绍、页脚和网站简介现在说明，Agent OS 将智能体电脑变成整个团队与智能体共同工作的地方。标题、页面标题和分享图片将产品介绍为智能体电脑上的团队协作而设计的操作系统。",
          "首页演示现在从浏览器前面的 Agent OS 应用开始。组织图沿用实际应用的点阵背景和手绘智能体卡片，将三位已登录成员与各自的智能体连接起来，并显示工作状态。",
          "首页电脑演示采用更窄的边框、显示各应用名称的紧凑程序坞，以及更清晰的钥匙串示意图。桌面窗口变窄时，显示器内仍保持桌面布局。",
        ],
      },
    },
  },
  {
    id: "2026-11-04-sana-use-case",
    date: "2026-11-04",
    kind: "app",
    copy: {
      en: {
        title: "The homepage asks about your use case",
        changes: [
          "Sana's card on the homepage now asks visitors what they'd like agents to do for their team, and the email button opens with that question already written.",
          "Rosa, the receptionist specialist, is now blue.",
        ],
      },
      ja: {
        title: "ホームページでエージェントに任せたい仕事をお聞きします",
        changes: [
          "ホームページの Sana のカードで、チームでエージェントに任せたい仕事をお聞きするようになりました。メールのボタンを押すと、その問いかけが入力された状態で開きます。",
          "受付スペシャリストの Rosa が青になりました。",
        ],
      },
      "zh-CN": {
        title: "首页会询问你希望智能体做什么",
        changes: [
          "首页上 Sana 的卡片现在会询问访客希望智能体为团队做什么，点击邮件按钮时会预先填好这个问题。",
          "前台专家 Rosa 现在是蓝色。",
        ],
      },
    },
  },
  {
    id: "2026-11-04-email-channel",
    date: "2026-11-04",
    kind: "app",
    copy: {
      en: {
        title: "Email on the Channels tab",
        changes: [
          "The Channels tab has a new Email card: paste an AgentMail API key and inbox address to give an agent its own address. Anyone can write to it, so connect it to an agent built for that. It needs agent computer version 0.220.0.",
          "On the homepage, Sana's Email button opens once our team turns it on, and contact options that aren't open yet no longer show on her card.",
        ],
      },
      ja: {
        title: "エージェントの「チャネル」タブにメールを追加",
        changes: [
          "「チャネル」タブに「Email」カードを追加しました。AgentMail の API キーと受信箱のアドレスを貼り付けると、エージェントに専用のアドレスを持たせられます。誰でも送信できるため、この用途のために作ったエージェントに接続してください。エージェントコンピューターのバージョン 0.220.0 が必要です。",
          "ホームページの Sana のメールボタンは、チームが有効にすると使えるようになります。まだ開いていない連絡方法は、カードに表示されなくなりました。",
        ],
      },
      "zh-CN": {
        title: "智能体的「频道」标签页新增邮件",
        changes: [
          "「频道」标签页新增 Email 卡片：粘贴 AgentMail API 密钥和收件箱地址，即可为智能体提供专属地址。任何人都可以写信，因此请连接到专门用于此用途的智能体。需要智能体电脑版本 0.220.0。",
          "首页上 Sana 的邮件按钮会在团队开启后开放，尚未开放的联系方式不再显示在卡片上。",
        ],
      },
    },
  },
  {
    id: "2026-11-04-new-agents-gpt-6-1",
    date: "2026-11-04",
    kind: "app",
    copy: {
      en: {
        title: "New agent computers start on GPT-6.1",
        changes: [
          "On a new agent computer, the 管理者, Agent Manager and Project Manager now start on GPT-6.1 Sol, and specialists you add start on GPT-6.1 Terra. The same goes for a new member's managers and new specialists on an existing agent computer.",
          "Agents you create from the Agents page start on GPT-6.1 Terra, and use your ChatGPT subscription when one is connected. This release doesn't change the agents you already have.",
        ],
      },
      ja: {
        title: "新しいエージェントコンピューターは GPT-6.1 で開始",
        changes: [
          "新しいエージェントコンピューターの管理者、エージェントマネージャー、プロジェクトマネージャーは GPT-6.1 Sol で、追加するスペシャリストは GPT-6.1 Terra で始まるようになりました。既存のエージェントコンピューターでも、新しいメンバーのマネージャーと新しく追加するスペシャリストは同様です。",
          "エージェントのページから作成するエージェントは GPT-6.1 Terra で始まり、ChatGPT サブスクリプションが接続されている場合はそれを使います。今回のリリースで既存のエージェントは変更されません。",
        ],
      },
      "zh-CN": {
        title: "新的智能体电脑从 GPT-6.1 开始",
        changes: [
          "新智能体电脑上的管理者、智能体经理和项目经理现在使用 GPT-6.1 Sol，你添加的专员使用 GPT-6.1 Terra。现有智能体电脑上新成员的经理和新添加的专员也是如此。",
          "从智能体页面创建的智能体使用 GPT-6.1 Terra，如已连接 ChatGPT 订阅则通过订阅运行。本次发布不会更改你现有的智能体。",
        ],
      },
    },
  },
  {
    id: "2026-11-04-manager-prompts",
    date: "2026-11-04",
    kind: "app",
    copy: {
      en: {
        title: "Clearer first replies from your managers",
        changes: [
          "On new agent computers, the 管理者 and the Project Manager reply directly instead of writing a plan file first, and asking your Agent Manager how to get started now begins setting up agents around your work.",
        ],
      },
      ja: {
        title: "マネージャーの最初の返信をわかりやすく",
        changes: [
          "新しいエージェントコンピューターでは、管理者とプロジェクトマネージャーが最初に方針ファイルを書かず直接返信します。また、エージェントマネージャーに使い始め方を尋ねると、仕事に合わせたエージェントのセットアップを始めます。",
        ],
      },
      "zh-CN": {
        title: "经理的首次回复更清晰",
        changes: [
          "在新的智能体电脑上，管理者和项目经理会直接回复，不再先写一份计划文件；向智能体经理询问如何开始使用时，它会开始根据你的工作设置智能体。",
        ],
      },
    },
  },
  {
    id: "2026-11-04-imessage-photon-link",
    date: "2026-11-04",
    kind: "app",
    copy: {
      en: {
        title: "A link to Photon on the iMessage card",
        changes: [
          "The iMessage card on an agent's Channels tab now links to Photon, both while connecting and once connected, so you can create an account or open your project from there.",
        ],
      },
      ja: {
        title: "iMessage カードに Photon へのリンク",
        changes: [
          "エージェントの「チャネル」タブにある iMessage カードに、接続前も接続後も Photon へのリンクを表示するようにしました。アカウントの作成やプロジェクトの確認はこのリンクから行えます。",
        ],
      },
      "zh-CN": {
        title: "iMessage 卡片新增 Photon 链接",
        changes: [
          "智能体“渠道”标签页中的 iMessage 卡片，现在在连接前后都会显示 Photon 链接，你可以从这里注册账号或打开你的项目。",
        ],
      },
    },
  },
  {
    id: "2026-11-04-agent-manager-no-plan-file",
    date: "2026-11-04",
    kind: "app",
    copy: {
      en: {
        title: "Agent Managers reply without a plan file",
        changes: [
          "On new agent computers, the Agent Manager replies directly instead of writing a plan file first.",
        ],
      },
      ja: {
        title: "エージェントマネージャーが方針ファイルなしで返信",
        changes: [
          "新しいエージェントコンピューターでは、エージェントマネージャーが最初に方針ファイルを書かず、直接返信します。",
        ],
      },
      "zh-CN": {
        title: "智能体经理不再先写计划文件",
        changes: [
          "在新的智能体电脑上，智能体经理会直接回复，不再先写一份计划文件。",
        ],
      },
    },
  },
  {
    id: "2026-11-04-imessage-photon",
    date: "2026-11-04",
    kind: "app",
    copy: {
      en: {
        title: "iMessage through Photon, and Sana on the homepage",
        changes: [
          "The iMessage card on an agent's Channels tab now asks for a Photon project ID and secret instead of a Linq API key. Connecting it needs agent computer version 0.215.0.",
          "On Photon's shared pool, Add someone to iMessage on the card registers a person's phone number and shows the number they text, with a QR code that opens Messages. Each person uses one of the Photon plan's slots.",
          "Linking your own phone on a shared pool now asks for your number first, then gives you the number to text the pairing code to.",
        ],
      },
      ja: {
        title: "Photon 経由の iMessage と、ホームページの Sana",
        changes: [
          "エージェントの「チャネル」タブにある iMessage カードで、Linq の API キーではなく Photon のプロジェクト ID とシークレットを入力するようになりました。接続にはエージェントコンピューターのバージョン 0.215.0 が必要です。",
          "Photon の共有プールでは、カードの「iMessage に相手を追加」で相手の電話番号を登録すると、相手がメッセージを送る番号と、メッセージアプリを開く QR コードが表示されます。1 人につき Photon プランの枠を 1 つ使います。",
          "共有プールで自分の電話番号を連携するときは、先に番号を入力し、表示された番号にペアリングコードを送る流れになりました。",
        ],
      },
      "zh-CN": {
        title: "通过 Photon 使用 iMessage，首页可联系 Sana",
        changes: [
          "智能体“渠道”标签页中的 iMessage 卡片，现在填写 Photon 项目 ID 和密钥，不再使用 Linq API 密钥。连接需要智能体电脑版本 0.215.0。",
          "在 Photon 共享号码池中，用卡片上的“添加 iMessage 联系人”登记对方的电话号码后，会显示对方要发消息的号码，以及可打开“信息”应用的二维码。每人占用 Photon 套餐的一个名额。",
          "在共享号码池中关联自己的手机号时，现在先填写你的号码，再把配对码发送到显示的号码。",
        ],
      },
    },
  },
  {
    id: "2026-11-04-switcher-running-first",
    date: "2026-11-04",
    kind: "app",
    copy: {
      en: {
        title: "Running agent computers come first",
        changes: [
          "The agent computer switcher now lists running agent computers at the top, followed by the rest, newest first within each part.",
        ],
      },
      ja: {
        title: "稼働中のエージェントコンピューターを先頭に",
        changes: [
          "エージェントコンピューターの切り替えメニューで、稼働中のエージェントコンピューターを先頭に、続けてそれ以外を表示するようにしました。どちらも作成日の新しい順に並びます。",
        ],
      },
      "zh-CN": {
        title: "运行中的智能体电脑排在最前",
        changes: [
          "智能体电脑切换菜单现在将运行中的智能体电脑排在最前，其余的排在后面，两部分都按创建时间从新到旧排列。",
        ],
      },
    },
  },
  {
    id: "2026-11-04-lark-reconnect-keeps-bot",
    date: "2026-11-04",
    kind: "app",
    copy: {
      en: {
        title: "Fixing a Lark connection keeps your bot",
        changes: [
          "A Lark connection error now offers Reconnect, which brings back the same bot. Connect used to create a new bot in its place. To replace a bot on purpose, disconnect it first.",
          "The error clears from the agent's Lark card once the connection has recovered.",
        ],
      },
      ja: {
        title: "Lark の接続を直してもボットはそのまま",
        changes: [
          "Lark の接続エラーでは「再接続」を選べるようになり、同じボットのまま復旧できます。これまでの「接続」では、新しいボットに置き換わっていました。ボットを置き換える場合は、先に切断してください。",
          "接続が回復すると、エージェントの Lark カードからエラーが消えます。",
        ],
      },
      "zh-CN": {
        title: "修复 Lark 连接时保留原有机器人",
        changes: [
          "Lark 连接出错时现在可以选择“重新连接”，恢复的仍是同一个机器人。此前的“连接”会用新机器人替换它。如需更换机器人，请先断开连接。",
          "连接恢复后，智能体 Lark 卡片上的错误会自动消失。",
        ],
      },
    },
  },
  {
    id: "2026-11-04-file-card-one-click",
    date: "2026-11-04",
    kind: "app",
    copy: {
      en: {
        title: "One click on a file in chat",
        changes: [
          "Files an agent mentions in chat no longer have a separate Show button. Clicking the file opens its preview and highlights it in the Files panel.",
        ],
      },
      ja: {
        title: "チャットのファイルはワンクリックで",
        changes: [
          "エージェントがチャットで示すファイルから、別の「表示」ボタンをなくしました。ファイルをクリックすると、プレビューが開き、ファイルパネルでもそのファイルがハイライトされます。",
        ],
      },
      "zh-CN": {
        title: "点击一次即可打开聊天中的文件",
        changes: [
          "智能体在聊天中提到的文件不再有单独的“显示”按钮。点击文件即可打开预览，并在文件面板中高亮显示该文件。",
        ],
      },
    },
  },
  {
    id: "2026-11-04-landing-share-card",
    date: "2026-11-04",
    kind: "app",
    copy: {
      en: {
        title: "A new link preview and home-screen icon",
        changes: [
          "A link to the Agent OS homepage now previews as a wide card with the homepage's headline and team chart, in English, Japanese or Chinese. Saving Agent OS to an iPhone or iPad home screen now shows the Agent OS mark.",
          "The homepage's team chart now gives every person and agent a name and a job, in larger, easier-to-read text.",
        ],
      },
      ja: {
        title: "リンクプレビューとホーム画面のアイコンを刷新",
        changes: [
          "Agent OSのホームページのリンクが、見出しとチームの組織図を載せた横長のカードで表示されるようになりました（日本語・英語・中国語）。iPhoneやiPadのホーム画面に追加すると、Agent OSのマークが表示されます。",
          "ホームページのチームの組織図で、人にもエージェントにも名前と役割を表示し、文字を大きく読みやすくしました。",
        ],
      },
      "zh-CN": {
        title: "全新的链接预览和主屏幕图标",
        changes: [
          "Agent OS 首页的链接现在会显示为横版卡片，包含首页标题和团队组织图，并提供中文、英文和日文版本。将 Agent OS 添加到 iPhone 或 iPad 主屏幕后，会显示 Agent OS 标志。",
          "首页的团队组织图现在为每位成员和智能体标明姓名和职责，文字也更大、更易读。",
        ],
      },
    },
  },
  {
    id: "2026-11-02-landing-agent-computer",
    date: "2026-11-03",
    kind: "app",
    copy: {
      en: {
        title: "Meet your team on an agent computer",
        changes: [
          "The homepage introduces Agent OS as the OS for agent computers, where agents join your team. The hero starts with a human-and-AI team chart, zooms into one AI teammate, then tours all seven tools on its computer. The same agent avatar connects the introduction to the demos; the introduction can be skipped or replayed. Browser, Terminal, and File system demonstrate signing into a service and filling a form, running commands, and working with Python, spreadsheet, CSV, and Markdown files. Keychain shows encrypted logins and API keys, Traces explains the agent’s working history with timestamps and results, and Cloud storage previews HTML reports and pages with link sharing. Selecting any icon restarts the tour from that demo. The knowledge demo connects Project pages and a SQLite-backed directory in a graph and page list. Each tool appears in an aligned app window above the dock, with one title bar and explanations inside the content. The team-to-computer transition keeps the window at full size without overlapping the dock. The desktop top bar identifies Agent OS and the computer your agent team uses. Phones keep the compact app layout; pause and reduced motion are supported.",
        ],
      },
      ja: {
        title: "エージェントコンピューターで、チームを紹介",
        changes: [
          "ホームページで、Agent OSがエージェントコンピューターのOSであり、エージェントがチームの一員になることを紹介。人とAIの組織図から始まり、1人のAIエージェントにズームして、そのコンピューターの7つのツールを紹介します。同じアバターでチームと操作をつなぎ、冒頭の紹介はスキップしたり、もう一度再生したりできます。ブラウザーでのログインとフォーム入力、ターミナルでのコマンド実行、Python・表計算・CSV・Markdownファイルの読み書きをデモで自動再生します。キーチェーンは暗号化したログイン情報とAPIキー、トレースは時刻と結果を含む作業履歴、クラウドストレージはHTMLレポートやページのプレビューとリンク共有を紹介します。アイコンを選ぶと、そのデモから自動再生を続けます。ナレッジのデモでは、プロジェクトのページとSQLiteの顧客データベースをグラフと一覧で紹介。デスクトップではAgent OSのトップバーにエージェントチームが使うコンピューターであることを表示し、各ツールがドックの上にアプリのウィンドウとして表示されます。チーム紹介から切り替わる際も、ウィンドウが縮んだりドックに重なったりしません。アプリのタイトルバーは1つにまとめ、説明は内容の中に表示します。スマートフォン向けのコンパクトな画面、一時停止、視差効果を減らす設定にも対応しています。",
        ],
      },
      "zh-CN": {
        title: "在智能体电脑上认识你的团队",
        changes: [
          "首页介绍Agent OS是智能体电脑的操作系统，智能体在其中成为团队成员。演示从人与AI组成的团队组织图开始，聚焦一位AI队友，再展示它电脑上的全部七个工具。同一个头像贯穿介绍和操作，团队介绍可以跳过或重播。浏览器登录服务并填写表单、终端执行命令，以及读写Python、电子表格、CSV和Markdown文件均有演示；钥匙串展示加密登录信息和API密钥，追踪展示含时间和结果的工作记录，云存储展示HTML报告、页面预览和链接分享。点击任意图标可从该演示继续轮播。知识演示用关系图和页面列表展示项目页面及基于SQLite的客户数据库。桌面视图在Agent OS顶栏注明这是供智能体团队使用的电脑，每个工具显示在程序坞上方的应用窗口中，团队介绍切换到电脑时，窗口保持完整大小，不会与程序坞重叠；只保留一个应用标题栏，说明显示在内容中。手机保留紧凑的应用布局，支持暂停和减少动态效果设置。",
        ],
      },
    },
  },
  {
    id: "2026-11-03-connection-status-in-chat",
    date: "2026-11-03",
    kind: "app",
    copy: {
      en: {
        title: "Clearer connections next to the message box",
        changes: [
          "Connect buttons, connect cards and an agent's Connections tab now say Google Workspace (Gmail, Calendar, Drive) or Google Business Profile (reviews) instead of just Google.",
          "Next to the message box, an agent's connected accounts now share one pill showing their logos. Hover it, or tap it on a phone, to see each service and the account it uses. When two or more connections are missing, one Connect pill lists them, each with its own Connect button.",
          "Agents an Agent Manager builds for Lark work no longer get the Lark specialist's tools for viewing and changing other agents, and the Agent Manager now tells you to connect Lark for them.",
        ],
      },
      ja: {
        title: "メッセージ欄の横の接続表示をわかりやすく",
        changes: [
          "接続ボタン、接続カード、エージェントの「接続」タブで、単に Google ではなく Google Workspace（Gmail・カレンダー・ドライブ）または Google ビジネスプロフィール（クチコミ）と表示するようになりました。",
          "メッセージ欄の横では、エージェントの接続済みアカウントを、ロゴを並べた1つの表示にまとめました。カーソルを合わせるか、スマートフォンではタップすると、サービスごとに使用中のアカウントを確認できます。未接続が2つ以上ある場合は1つの「接続」表示にまとめ、一覧からそれぞれ接続できます。",
          "エージェントマネージャーが Lark の作業用に作るエージェントには、Lark スペシャリストが持つ、他のエージェントを閲覧・変更するツールが付かなくなりました。また、エージェントマネージャーがそのエージェントの Lark 接続を案内するようになりました。",
        ],
      },
      "zh-CN": {
        title: "消息框旁的连接状态更清晰",
        changes: [
          "连接按钮、连接卡片和智能体的「连接」标签页现在会显示 Google Workspace（Gmail、日历、云端硬盘）或 Google 商家资料（评价），而不再只显示 Google。",
          "消息框旁，智能体已连接的账号现在合并为一个显示图标的标识。将鼠标悬停在上面，或在手机上轻点，即可查看每项服务及其使用的账号。如有两个或更多连接尚未完成，会合并为一个「连接」标识，可在列表中逐一连接。",
          "智能体经理为 Lark 工作创建的智能体，不再获得 Lark 专家用于查看和修改其他智能体的工具；智能体经理也会提示你为其连接 Lark。",
        ],
      },
    },
  },
  {
    id: "2026-11-02-update-waits-for-new-version",
    date: "2026-11-02",
    kind: "app",
    copy: {
      en: {
        title: "Updates finish when the new version is running",
        changes: [
          "Updating an agent computer that is awake now finishes only once the new version has started and answers, not while the previous version is still shutting down. If the new version does not start, automatic updates put the previous version back and stop updating that agent computer.",
        ],
      },
      ja: {
        title: "更新は新しいバージョンが動いてから完了",
        changes: [
          "起動中のエージェントコンピューターの更新は、旧バージョンの停止中ではなく、新しいバージョンが起動して応答してから完了するようになりました。新しいバージョンが起動しない場合、自動更新は以前のバージョンに戻し、そのエージェントコンピューターの更新を止めます。",
        ],
      },
      "zh-CN": {
        title: "新版本运行后更新才算完成",
        changes: [
          "更新正在运行的智能体电脑时，现在要等新版本启动并响应后才算完成，而不是在旧版本仍在关闭时就结束。如果新版本无法启动，自动更新会恢复之前的版本，并停止更新这台智能体电脑。",
        ],
      },
    },
  },
  {
    id: "2026-11-02-channel-page-maps",
    date: "2026-11-02",
    kind: "app",
    copy: {
      en: {
        title: "Explore recommendations on Google Maps",
        changes: [
          "Channel pages with place information offer an Explore places view with numbered Google Maps pins and a matching list. On phones you can switch between the map and the article. Creating these pages needs agent computer version 0.211.0.",
          "When Google Maps is configured, places linked to a Google listing can load current ratings and regular opening hours on request. If the map cannot load, the place links still work. Downloaded pages keep the article and its links; interactive maps open in the viewer.",
        ],
      },
      ja: {
        title: "おすすめの場所を Google マップで確認",
        changes: [
          "場所の情報を含むチャットの回答ページに「場所を地図で見る」が加わりました。Google マップの番号付きピンと一覧を表示し、スマートフォンでは地図と記事を切り替えられます。このページの作成にはエージェントコンピューター 0.211.0 が必要です。",
          "Google マップが設定済みの場合、Google の店舗情報に紐づく場所は、操作したときに最新の評価と通常の営業時間を読み込めます。地図を表示できなくても場所のリンクは使えます。ダウンロードには記事とリンクが残り、操作できる地図は閲覧画面で開きます。",
        ],
      },
      "zh-CN": {
        title: "在 Google 地图上查看推荐地点",
        changes: [
          "包含地点信息的聊天回答页面新增了「在地图上查看地点」，显示带编号的 Google 地图标记和对应列表。手机上可以在地图与文章之间切换。创建这类页面需要智能体电脑版本 0.211.0。",
          "配置 Google 地图后，关联 Google 商家信息的地点可按需加载最新评分和常规营业时间。即使地图无法加载，地点链接仍可使用。下载的页面保留文章与链接，交互地图在查看器中打开。",
        ],
      },
    },
  },
  {
    id: "2026-11-02-chat-streaming-indicator",
    date: "2026-11-02",
    kind: "app",
    copy: {
      en: {
        title: "One working indicator as a reply progresses",
        changes: [
          "While an agent replies, earlier working indicators disappear as new text or tool calls arrive, instead of accumulating between steps.",
        ],
      },
      ja: {
        title: "返信中の処理インジケーターを 1 つに",
        changes: [
          "エージェントの返信中、新しいテキストやツール呼び出しが届くと、前の処理インジケーターが消えるようになりました。ステップの間に残り続けることはありません。",
        ],
      },
      "zh-CN": {
        title: "回复过程中只显示一个工作指示器",
        changes: [
          "智能体回复时，随着新文本或工具调用出现，之前的工作指示器会消失，不再残留在各个步骤之间。",
        ],
      },
    },
  },
  {
    id: "2026-11-01-owner-setup-wizard",
    date: "2026-11-01",
    kind: "app",
    copy: {
      en: {
        title: "A two-step setup for new agent computers",
        changes: [
          "After creating an agent computer, the owner connects a model and invites the team in two short steps, replacing the old five-slide tour.",
          "With a model connected, finishing opens a chat with your Agent Manager, which asks about your work and sets up agents for it. Start the same chat any time from Set up my agents in the account menu.",
          "New agent computers no longer get the \"Welcome to Agent OS\" project. Existing ones keep theirs.",
          "OpenCode is no longer offered in Settings → CLI or the Talent pool.",
        ],
      },
      ja: {
        title: "新しいエージェントコンピューターのセットアップを 2 ステップに",
        changes: [
          "エージェントコンピューターを作成すると、オーナーは 2 つの短い手順でモデルを接続し、チームを招待できます。以前の 5 枚のツアーはなくなりました。",
          "モデルを接続して完了すると、エージェントマネージャーとのチャットが開き、あなたの仕事について質問してから、それに合わせてエージェントをセットアップします。同じチャットは、アカウントメニューの「エージェントをセットアップ」からいつでも始められます。",
          "新しいエージェントコンピューターには「Agent OS へようこそ」プロジェクトが作成されなくなりました。既存のものはそのまま残ります。",
          "OpenCode は「設定 → CLI」とタレントプールから削除しました。",
        ],
      },
      "zh-CN": {
        title: "新智能体电脑只需两步完成设置",
        changes: [
          "创建智能体电脑后，所有者只需两个简短步骤即可连接模型并邀请团队，取代了原来的五页导览。",
          "连接模型后点击完成，会打开与智能体经理的聊天：它会询问你的工作，并据此设置智能体。随时可以从账户菜单的「设置我的智能体」开始同样的聊天。",
          "新的智能体电脑不再创建「欢迎使用 Agent OS」项目，已有的项目保持不变。",
          "「设置 → CLI」和人才库中不再提供 OpenCode。",
        ],
      },
    },
  },
  {
    id: "2026-11-01-files-open-without-exec",
    date: "2026-11-01",
    kind: "app",
    copy: {
      en: {
        title: "Text files open again right away",
        changes: [
          "Opening an agent's notes, pages, CSV and code files works again, up to 256 KB, without waiting for an agent computer update. Images, PDFs and Office documents open again once the agent computer is updated to 0.209.0.",
        ],
      },
      ja: {
        title: "テキストファイルをすぐに開けるように",
        changes: [
          "エージェントのメモ、ページ、CSV、コードのファイルを、エージェントコンピューターの更新を待たずに再び開けるようになりました（256 KB まで）。画像、PDF、Office 文書は、エージェントコンピューターを 0.209.0 に更新すると再び開けます。",
        ],
      },
      "zh-CN": {
        title: "文本文件可以立即重新打开",
        changes: [
          "无需等待智能体电脑更新，即可重新打开智能体的笔记、页面、CSV 和代码文件（最大 256 KB）。图片、PDF 和 Office 文档在智能体电脑更新到 0.209.0 后即可重新打开。",
        ],
      },
    },
  },
  {
    id: "2026-11-01-file-storage-hardening",
    date: "2026-11-01",
    kind: "app",
    copy: {
      en: {
        title: "Profile pictures are back, and file links are safer",
        changes: [
          "Uploaded profile pictures load again, including ones uploaded earlier. A new upload must be a real JPEG, PNG or WebP image.",
          "Security fix: an HTML or SVG file opened from a preview or shared link now opens in an isolated page that can't act as you. Files sent to LINE or iMessage that aren't images, audio, video or PDFs download instead of opening.",
          "Deleting an agent computer now also deletes its screenshots, channel media, log backups and trace archives, not only its Drive files.",
        ],
      },
      ja: {
        title: "プロフィール画像の表示を復旧し、ファイルリンクをより安全に",
        changes: [
          "アップロードしたプロフィール画像が、以前アップロードしたものも含めて再び表示されます。新しくアップロードする画像は、実際のJPEG、PNG、WebP画像である必要があります。",
          "セキュリティ修正：プレビューや共有リンクから開いたHTMLやSVGファイルは、あなたとして操作できない隔離されたページで開くようになりました。LINEやiMessageに送られた画像・音声・動画・PDF以外のファイルは、開かずにダウンロードされます。",
          "エージェントコンピューターを削除すると、ドライブのファイルだけでなく、スクリーンショット、チャネルのメディア、ログのバックアップ、トレースのアーカイブも削除されるようになりました。",
        ],
      },
      "zh-CN": {
        title: "头像恢复显示，文件链接更安全",
        changes: [
          "上传的头像已恢复显示，包括之前上传的头像。新上传的图片必须是真实的 JPEG、PNG 或 WebP 图片。",
          "安全修复：通过预览或分享链接打开的 HTML 和 SVG 文件，现在会在无法以你的身份操作的隔离页面中打开。发送到 LINE 或 iMessage 的文件，若不是图片、音频、视频或 PDF，将直接下载而不是打开。",
          "删除智能体电脑时，除了云盘文件，现在还会删除其截图、渠道媒体、日志备份和追踪归档。",
        ],
      },
    },
  },
  {
    id: "2026-11-01-security-open-source-transparency",
    date: "2026-11-01",
    kind: "app",
    copy: {
      en: {
        title: "Open-source plans in the security overview",
        changes: [
          "The homepage security section now explains the planned open-source release: inspect the code and run Agent OS in your own cloud. Both are clearly marked as in preparation.",
        ],
      },
      ja: {
        title: "セキュリティの紹介にオープンソースの計画を追加",
        changes: [
          "ホームページのセキュリティ欄で、公開後にソースコードを確認し、自分たちのクラウド環境で運用できる計画を紹介しています。現在は公開準備中と明記しています。",
        ],
      },
      "zh-CN": {
        title: "在安全介绍中说明开源计划",
        changes: [
          "首页安全部分新增开源计划说明：发布后可查看源代码，并在自己的云环境中运行Agent OS。页面明确标注目前仍在筹备中。",
        ],
      },
    },
  },
  {
    id: "2026-11-01-public-home-app-entry",
    date: "2026-11-01",
    kind: "app",
    copy: {
      en: {
        title: "A public homepage and a dedicated app entry",
        changes: [
          "The homepage stays visible when you are signed in. Choose Open agent computer to enter through /app; signing in and accepting invitations still take you into the application.",
          "Your homepage language choice is remembered independently of your account language and travels with shared links.",
        ],
      },
      ja: {
        title: "公開ホームページとアプリの入口を分離",
        changes: [
          "ログイン中もホームページを閲覧できます。「エージェントコンピューターを開く」から/appに進むと、アプリを開けます。ログイン後や招待の承諾後も、引き続きアプリに移動します。",
          "ホームページで選んだ言語はアカウントの言語とは別に保存され、共有リンクにも引き継がれます。",
        ],
      },
      "zh-CN": {
        title: "公开首页与独立的应用入口",
        changes: [
          "登录后仍可浏览首页。选择“打开智能体电脑”即可通过/app进入应用；登录和接受邀请后仍会进入应用。",
          "首页语言选择会独立于账户语言保存，并随分享链接保留。",
        ],
      },
    },
  },
  {
    id: "2026-11-01-agent-os-landing",
    date: "2026-11-01",
    kind: "app",
    copy: {
      en: {
        title: "Explore Agent OS on the new homepage",
        changes: [
          "The homepage now introduces Agent OS in English, Japanese and Simplified Chinese, with examples of team collaboration, Projects, agent and skill sharing, and security.",
          "Browse specialist agents and open their profiles to see what they can do. Compare hosted plans, working-hour and always-on options, and computer, disk and member upgrades.",
          "The homepage introduces Rosa and Mori as invitation contacts. Their phone and messaging options are marked opening soon while setup is in progress.",
        ],
      },
      ja: {
        title: "新しいホームページでAgent OSを紹介",
        changes: [
          "英語・日本語・簡体字中国語のホームページを公開しました。チームでの協働、プロジェクト、エージェントとスキルの共有、セキュリティを具体例で紹介します。",
          "タレントプールからエージェントの詳細を開き、できることを確認できます。ホスティングプラン、稼働時間帯と24時間稼働の選択肢、コンピューター・ディスク容量・メンバーの追加料金も掲載しています。",
          "招待窓口としてRosaとMoriを紹介しています。電話とメッセージの受付は、準備中と明記しています。",
        ],
      },
      "zh-CN": {
        title: "在新首页了解Agent OS",
        changes: [
          "新首页支持英语、日语和简体中文，通过实例介绍团队协作、项目、智能体与技能共享，以及安全机制。",
          "浏览人才库并打开智能体资料，了解它们能完成的工作。页面还列出托管方案、运行时段与全天运行选项，以及电脑、磁盘容量和成员的升级费用。",
          "首页介绍了邀请联系人Rosa和Mori。电话和消息联系选项在准备期间明确标为即将开放。",
        ],
      },
    },
  },
  {
  "id": "2026-10-31-real-task-tests",
  "date": "2026-10-31",
  "kind": "app",
  "copy": {
    "en": {
      "title": "Test real tasks across models",
      "changes": [
        "Tests now centers on typical tasks, clear success criteria, model comparisons, and expandable evidence. Choose candidates and a fixed judge before running. Requires agent computer version 0.207.0 or later."
      ]
    },
    "ja": {
      "title": "実際のタスクでモデルを比較",
      "changes": [
        "テスト画面が代表的なタスク・成功条件・モデル比較・展開可能な根拠を中心に刷新されました。実行前に候補モデルと共通の判定用モデルを選択できます。エージェントコンピューターのバージョン 0.207.0 以降が必要です。"
      ]
    },
    "zh-CN": {
      "title": "用真实任务比较模型",
      "changes": [
        "测试界面现在围绕典型任务、成功标准、模型对比和可展开的证据组织。运行前可选择候选模型和固定评判模型。需要智能体电脑版本 0.207.0 或更高版本。"
      ]
    }
  }
},
  {
    id: "2026-10-31-agent-tests",
    date: "2026-10-31",
    kind: "app",
    copy: {
      en: {
        title: "Build confidence in your agents with Tests",
        changes: [
          "The Tests tab on each agent's page lets you write checks, run them once or three times, compare pass rates across agent versions, and review replies alongside the reasons they passed or failed. Requires agent computer version 0.206.0 or later.",
          "Choose Add as test under a user message to turn it into an editable test, with clear fields for the message and expected behavior. Owners and editors maintain the shared test set; detailed run replies stay private to the person who started the run.",
        ],
      },
      ja: {
        title: "テストでエージェントの動作を確認",
        changes: [
          "各エージェントのページにある「テスト」タブで、チェックの作成、1 回または 3 回の試行、バージョンごとの合格率比較、返信と判定理由の確認ができます。エージェントコンピューターのバージョン 0.206.0 以降が必要です。",
          "ユーザーのメッセージの下の「テストとして追加」から、メッセージと期待する動作を分けて編集できるテストを作成できます。共有テストセットはオーナーと編集者が管理し、実行結果の返信は実行を開始した人だけが閲覧できます。",
        ],
      },
      "zh-CN": {
        title: "用测试确认智能体的表现",
        changes: [
          "每个智能体页面中的“测试”标签页支持编写检查项、尝试 1 次或 3 次、比较不同智能体版本的通过率，并结合判定理由查看回复。需要智能体电脑版本 0.206.0 或更高版本。",
          "在用户消息下选择“添加为测试”，即可在清晰区分消息和预期行为的编辑器中创建测试。所有者和编辑者维护共享测试集；运行中的详细回复仅对发起者可见。",
        ],
      },
    },
  },
  {
    id: "2026-10-31-chat-reply-layout-stability",
    date: "2026-10-31",
    kind: "app",
    copy: {
      en: {
        title: "Replies stay in place when streaming finishes",
        changes: ["Fixed a remaining jump when a reply finishes: the text stays visible while the working indicator changes to copy controls and the reply time. Loading saved replies also avoids a brief blank frame."],
      },
      ja: {
        title: "返信の完了時も表示位置を維持",
        changes: ["返信完了時に残っていた表示のずれを修正しました。作業中の表示がコピーボタンと返信時刻に変わる際も、文章は表示されたままになります。保存済みの返信を読み込む際に一瞬空白になる問題も修正しました。"],
      },
      "zh-CN": {
        title: "流式回复结束时文字保持原位",
        changes: ["修复了回复完成时仍会出现的跳动：工作指示器切换为复制按钮和回复时间时，文字保持显示。加载已保存的回复时也不再短暂出现空白。"],
      },
    },
  },
  {
    id: "2026-10-31-chat-catch-up-on-return",
    date: "2026-10-31",
    kind: "app",
    copy: {
      en: {
        title: "Coming back to a chat shows the reply as it stands",
        changes: [
          "After your computer sleeps, your phone locks, or you leave the tab, the chat now jumps straight to the reply as it stands — or to the finished reply — instead of re-typing everything you missed.",
          "Fixed the text you were reading jumping up when a reply finishes and its activity folds away, including in Safari.",
        ],
      },
      ja: {
        title: "チャットに戻ると最新の返信をすぐに表示",
        changes: [
          "パソコンのスリープ、スマートフォンのロック、タブの切り替えから戻ったとき、見逃した部分を最初から打ち直すのではなく、現時点の返信（完了していれば最終的な返信）をすぐに表示するようにしました。",
          "返信が完了してアクティビティが折りたたまれる際に、読んでいた文章が上にずれる問題を修正しました（Safari を含む）。",
        ],
      },
      "zh-CN": {
        title: "回到聊天时直接显示当前回复",
        changes: [
          "电脑休眠、手机锁屏或切换标签页后回来时，聊天现在会直接显示当前的回复（若已完成则显示完整回复），不再把错过的内容重新逐字打出来。",
          "修复了回复完成、活动记录折叠时，正在阅读的文字向上跳动的问题（包括 Safari）。",
        ],
      },
    },
  },
  {
    id: "2026-10-31-chat-stream-completion",
    date: "2026-10-31",
    kind: "app",
    copy: {
      en: {
        title: "Smoother chat reply completion",
        changes: ["Fixed replies briefly appearing twice and the conversation repeatedly refreshing as streaming finishes. Updates from other members and devices still arrive automatically."],
      },
      ja: {
        title: "チャットの返信完了時の表示を改善",
        changes: ["返信のストリーミングが終わる際に、同じ返信が一時的に二重に表示されたり、会話の表示が繰り返し更新されたりする問題を修正しました。他のメンバーや端末からの更新は引き続き自動で反映されます。"],
      },
      "zh-CN": {
        title: "聊天回复完成时显示更稳定",
        changes: ["修复了流式回复结束时，回复短暂重复显示、对话反复刷新的问题。其他成员和设备的更新仍会自动同步。"],
      },
    },
  },
  {
    id: "2026-10-30-overview-audio-input-position",
    date: "2026-10-31",
    kind: "app",
    copy: {
      en: {
        title: "Audio input settings below the Agent OS card",
        changes: ["In Settings → Overview, the audio input toggle for members now sits directly below the Agent OS version and updates card."],
      },
      ja: {
        title: "音声入力の設定を Agent OS カードの下に移動",
        changes: ["「設定 → 概要」で、メンバーの音声入力を有効にするスイッチを、Agent OS のバージョンと更新を表示するカードのすぐ下に移動しました。"],
      },
      "zh-CN": {
        title: "语音输入设置移至 Agent OS 卡片下方",
        changes: ["在“设置 → 概览”中，成员语音输入开关现位于 Agent OS 版本和更新卡片的正下方。"],
      },
    },
  },
  {
    id: "2026-10-30-audit-chart-cursor-tooltip",
    date: "2026-10-30",
    kind: "app",
    copy: {
      en: {
        title: "Chart values beside your pointer",
        changes: ["In Audit → Overview, exact values for members, agents and tokens now appear beside your pointer as you move across a chart. Keyboard focus also shows the values next to the selected interval."],
      },
      ja: {
        title: "グラフの値をポインターのそばに表示",
        changes: ["「監査 → 概要」のグラフにポインターを合わせると、メンバー数・エージェント数・トークン数の正確な値がポインターのそばに表示されるようになりました。キーボードでフォーカスした場合も、選択した区間のそばに値が表示されます。"],
      },
      "zh-CN": {
        title: "图表数值显示在指针旁",
        changes: ["在“审计 → 概览”中移动图表上的指针时，成员数、智能体数和词元数的准确数值现在会显示在指针旁。使用键盘聚焦时，数值也会显示在所选时间段旁。"],
      },
    },
  },
  {
    id: "2026-10-30-welcome-widget-content",
    date: "2026-10-30",
    kind: "app",
    copy: {
      en: {
        title: "A simpler getting-started widget",
        changes: ["New welcome Projects show progress and the getting-started list directly in their widget. Its title and explanation stay in the surrounding Page, and the widget follows light and dark themes."],
      },
      ja: {
        title: "はじめの一歩のウィジェットをシンプルに",
        changes: ["新しく作成されるウェルカムプロジェクトのウィジェットは、進捗とはじめの一歩のリストを直接表示します。タイトルと説明は周囲のページに置き、ウィジェットはライト・ダーク両方のテーマに対応します。"],
      },
      "zh-CN": {
        title: "更简洁的入门小组件",
        changes: ["新建欢迎项目的小组件直接展示进度和入门清单。标题和说明保留在周围的页面中，小组件同时支持浅色和深色主题。"],
      },
    },
  },
  {
    id: "2026-10-30-update-hint-dots",
    date: "2026-10-30",
    kind: "app",
    copy: {
      en: {
        title: "A dot shows when an update is ready to install",
        changes: [
          "When a new Agent OS version is out for your agent computer, a dot appears on the Settings icon in the sidebar. Owners and admins see it, since they are the ones who can install it from Settings → Overview with Update now.",
          "When a specialist you added has a newer version, a dot appears on the Talent icon. Point at the icon to see how many have updates; Update all in the Talent pool installs them.",
          "The Settings icon is now an agent computer instead of a gear, because everything in Settings belongs to your agent computer.",
        ],
      },
      ja: {
        title: "インストールできる更新があるとドットでお知らせ",
        changes: [
          "エージェントコンピューターに Agent OS の新しいバージョンが出ると、サイドバーの「設定」アイコンにドットが表示されます。「設定」→「概要」の「今すぐ更新」でインストールできるオーナーと管理者に表示されます。",
          "追加したスペシャリストに新しいバージョンがあると、「人材」アイコンにドットが表示されます。アイコンにポインターを合わせると更新のある件数がわかり、タレントプールの「すべて更新」でインストールできます。",
          "「設定」のアイコンが歯車からエージェントコンピューターに変わりました。設定の内容はすべてエージェントコンピューターに属するものだからです。",
        ],
      },
      "zh-CN": {
        title: "有可安装的更新时显示圆点提示",
        changes: [
          "智能体电脑有新的 Agent OS 版本时，侧边栏的“设置”图标上会出现一个圆点。所有者和管理员会看到它，因为他们可以在“设置”→“概览”中点击“立即更新”进行安装。",
          "你添加的专员有新版本时，“人才”图标上会出现一个圆点。将指针移到图标上可查看有更新的数量，在人才库中点击“全部更新”即可安装。",
          "“设置”图标从齿轮改为智能体电脑，因为设置中的一切都属于你的智能体电脑。",
        ],
      },
    },
  },
  {
    id: "2026-10-30-chat-visual-hover-share",
    date: "2026-10-30",
    kind: "app",
    copy: {
      en: {
        title: "Visuals in chat sit in the reply, and can be shared",
        changes: [
          "An HTML visual an agent shows in chat is no longer wrapped in a card, and it shows at its full height, without a scroll bar of its own. A very tall one sits in a card that keeps to most of the screen's height and scrolls inside. Open, Download and Share appear when you point at it; on a phone or tablet they sit under the visual.",
          "Share uploads a copy of the visual to cloud storage and gives you a public link, the same as sharing any other file. You can update the copy or stop sharing at any time.",
        ],
      },
      ja: {
        title: "チャットのビジュアルが返信になじみ、共有もできるように",
        changes: [
          "エージェントがチャットで表示する HTML のビジュアルが、カードで囲まれなくなり、ビジュアル内でスクロールせずに全体が表示されるようになりました。とても縦長のものは画面に収まる高さのカードに入り、その中でスクロールできます。ポインターを合わせると「開く」「ダウンロード」「共有」が表示されます。スマートフォンやタブレットでは、ビジュアルの下に表示されます。",
          "「共有」でビジュアルのコピーをクラウドストレージにアップロードし、公開リンクを作成できます。ほかのファイルの共有と同じく、コピーの更新や共有の停止はいつでも行えます。",
        ],
      },
      "zh-CN": {
        title: "聊天中的可视化内容融入回复，并可共享",
        changes: [
          "智能体在聊天中展示的 HTML 可视化内容不再包在卡片里，并以完整高度显示，内部不再出现滚动条。特别长的内容会放在高度不超过屏幕的卡片中，可在卡片内滚动。将指针移到上面时会出现“打开”“下载”和“共享”；在手机或平板上，这些按钮显示在可视化内容下方。",
          "“共享”会把可视化内容的副本上传到云存储并生成公开链接，与共享其他文件相同。你可以随时更新副本或停止共享。",
        ],
      },
    },
  },
  {
    id: "2026-10-30-email-full-message",
    date: "2026-10-30",
    kind: "app",
    copy: {
      en: {
        title: "The whole message in notification emails",
        changes: [
          "Emails about a group message, a Project comment or a task comment now include the whole message instead of its first few lines, so you can read it to the end without opening Agent OS.",
          "A long message shows its first lines with Show more under them, which opens the rest in place. Mail apps that can't expand it, such as Gmail and Outlook.com, show the whole message.",
        ],
      },
      ja: {
        title: "通知メールにメッセージ全文",
        changes: [
          "グループのメッセージ、プロジェクトのコメント、タスクのコメントの通知メールに、冒頭の数行ではなくメッセージ全文が入るようになりました。Agent OS を開かなくても最後まで読めます。",
          "長いメッセージは冒頭の数行の下に「続きを表示」が付き、クリックするとその場で残りが開きます。Gmail や Outlook.com など展開できないメールアプリでは、全文がそのまま表示されます。",
        ],
      },
      "zh-CN": {
        title: "通知邮件包含完整消息",
        changes: [
          "群组消息、项目评论和任务评论的通知邮件现在包含完整消息，而不只是开头几行，无需打开 Agent OS 就能读完。",
          "较长的消息先显示开头几行，下方有“显示更多”，点击即可在原处展开其余内容。Gmail、Outlook.com 等无法展开的邮件应用会直接显示完整消息。",
        ],
      },
    },
  },
  {
    id: "2026-10-30-agent-computer-switcher-search",
    date: "2026-10-30",
    kind: "app",
    copy: {
      en: {
        title: "Find an agent computer by name",
        changes: [
          "When you belong to six or more agent computers, the switcher at the top of the sidebar has a search box. Type part of a name, or of the ID shown under it, to narrow the list, and press Enter to open the top match.",
          "Only the list scrolls now, so Create agent computer, Agent computer settings and Invite teammates stay in view. The agent computer you're in is scrolled into view when the menu opens.",
        ],
      },
      ja: {
        title: "エージェントコンピューターを名前で検索",
        changes: [
          "6 台以上のエージェントコンピューターに参加している場合、サイドバー上部の切り替えメニューに検索ボックスが表示されます。名前や、その下に表示される ID の一部を入力すると一覧が絞り込まれ、Enter で一番上の候補を開けます。",
          "スクロールするのは一覧だけになり、「エージェントコンピューターを作成」「エージェントコンピューター設定」「チームメイトを招待」が常に表示されます。メニューを開くと、使用中のエージェントコンピューターが見える位置までスクロールされます。",
        ],
      },
      "zh-CN": {
        title: "按名称查找智能体电脑",
        changes: [
          "当你加入 6 台或更多智能体电脑时，侧边栏顶部的切换菜单会显示搜索框。输入名称或其下方 ID 的一部分即可筛选列表，按 Enter 打开第一个结果。",
          "现在只有列表会滚动，“创建智能体电脑”“智能体电脑设置”和“邀请队友”始终可见。打开菜单时，会自动滚动到你当前所在的智能体电脑。",
        ],
      },
    },
  },
  {
    id: "2026-10-30-supabase-vercel-specialists",
    date: "2026-10-30",
    kind: "app",
    copy: {
      en: {
        title: "Supabase Sora and Vercel Vic join the specialists",
        changes: [
          "Supabase Sora works in your Supabase projects: it explores schemas and data, checks migrations and Edge Functions, and generates types. Its queries run read-only on Supabase's side, so asking can't change anything.",
          "Vercel Vic works in your Vercel projects: it checks deployments, finds why a build failed, and reviews environment variables and domains. It deploys, promotes or rolls back only after you approve.",
          "Add either one from Specialists, then connect a token on its page. A Supabase account with a read-only role, or a Vercel token for a single project, keeps the agent to reading.",
        ],
      },
      ja: {
        title: "スペシャリストに Supabase Sora と Vercel Vic が加わりました",
        changes: [
          "Supabase Sora は Supabase プロジェクトで作業します。スキーマやデータの確認、マイグレーションと Edge Functions のチェック、型の生成を行います。クエリは Supabase 側で読み取り専用として実行されるため、質問で何かが変わることはありません。",
          "Vercel Vic は Vercel プロジェクトで作業します。デプロイ状況の確認、ビルドが失敗した理由の調査、環境変数とドメインの点検を行います。デプロイ、プロモート、ロールバックはあなたの承認後にだけ行います。",
          "どちらも「スペシャリスト」から追加し、エージェントのページでトークンを接続します。読み取り専用ロールの Supabase アカウントや、1 つのプロジェクトに限定した Vercel トークンを使えば、エージェントは読み取りだけに留まります。",
        ],
      },
      "zh-CN": {
        title: "专家新增 Supabase Sora 和 Vercel Vic",
        changes: [
          "Supabase Sora 在你的 Supabase 项目中工作：查看表结构和数据、检查迁移和 Edge Functions、生成类型。它的查询在 Supabase 一侧以只读方式执行，所以提问不会改动任何东西。",
          "Vercel Vic 在你的 Vercel 项目中工作：检查部署、找出构建失败的原因、核对环境变量和域名。部署、提升或回滚只在你批准后进行。",
          "从“专家”中添加其中任何一个，然后在它的页面上连接令牌。使用只读角色的 Supabase 账号，或仅限单个项目的 Vercel 令牌，可以让智能体只做读取。",
        ],
      },
    },
  },
  {
    id: "2026-10-30-github-supabase-vercel-cli",
    date: "2026-10-30",
    kind: "app",
    copy: {
      en: {
        title: "GitHub, Supabase and Vercel in Settings → CLI",
        changes: [
          "Settings → CLI lists the GitHub CLI, built into every agent computer, so you can see its version and update it.",
          "The Supabase and Vercel CLIs can be installed from Settings → CLI, each with a skill for its common jobs.",
          "Agents that use them get a Supabase or Vercel card on their page to connect their own token. A token in Keychain (SUPABASE_ACCESS_TOKEN, VERCEL_TOKEN) is the shared fallback.",
        ],
      },
      ja: {
        title: "「設定 → CLI」に GitHub、Supabase、Vercel",
        changes: [
          "すべてのエージェントコンピューターに組み込まれている GitHub CLI が「設定 → CLI」に表示され、バージョンの確認と更新ができるようになりました。",
          "Supabase と Vercel の CLI を「設定 → CLI」からインストールできます。それぞれ、よくある作業のためのスキルが付きます。",
          "これらを使うエージェントのページには、自分のトークンを接続する Supabase / Vercel カードが表示されます。キーチェーンのトークン（SUPABASE_ACCESS_TOKEN、VERCEL_TOKEN）は共有のフォールバックです。",
        ],
      },
      "zh-CN": {
        title: "“设置 → CLI”新增 GitHub、Supabase 和 Vercel",
        changes: [
          "“设置 → CLI”现在会列出内置于每台智能体电脑的 GitHub CLI，可以查看并更新其版本。",
          "可以从“设置 → CLI”安装 Supabase 和 Vercel CLI，每个都附带用于常见工作的技能。",
          "使用它们的智能体页面上会出现 Supabase 或 Vercel 卡片，用于连接自己的令牌。钥匙串中的令牌（SUPABASE_ACCESS_TOKEN、VERCEL_TOKEN）是共享的回退。",
        ],
      },
    },
  },
  {
    id: "2026-10-30-audio-input-controls",
    date: "2026-10-30",
    kind: "app",
    copy: {
      en: {
        title: "Audio controls beside Send",
        changes: ["The microphone now sits beside Send in agent chats and discussions. While recording, click the gray microphone button to stop and transcribe the audio; its appearance is distinct from the button that stops an agent's reply. Send returns after transcription finishes."],
      },
      ja: {
        title: "音声入力の操作を送信ボタンの横に集約",
        changes: ["エージェントとのチャットやディスカッションで、マイクを送信ボタンの横に移動しました。録音中はグレーのマイクボタンで録音を停止して文字起こしでき、エージェントの応答を停止するボタンと見分けやすくなりました。文字起こしが完了すると送信ボタンが戻ります。"],
      },
      "zh-CN": {
        title: "语音输入控件移至发送按钮旁",
        changes: ["智能体聊天和讨论中的麦克风现位于发送按钮旁。录音时，点击灰色麦克风按钮即可停止并转写音频，其外观与停止智能体回复的按钮不同。转写完成后，发送按钮重新出现。"],
      },
    },
  },
  {
    id: "2026-10-30-cli-versions",
    date: "2026-10-30",
    kind: "app",
    copy: {
      en: {
        title: "See and update CLI versions",
        changes: ["Settings → CLI shows the version of each installed CLI. When a newer release is out, owners and admins can update it there with one click.", "Installing or updating a CLI now always takes its latest release, including Claude Code, Codex and OpenCode.", "If a new Claude Code or Codex release no longer works with your agents' sign-in, the update stops and the previous version stays in place."],
      },
      ja: {
        title: "CLI のバージョンを確認・更新",
        changes: ["「設定 → CLI」に、インストール済みの各 CLI のバージョンが表示されます。新しいリリースが出ていれば、オーナーと管理者はその場でワンクリックで更新できます。", "CLI のインストールと更新では、Claude Code、Codex、OpenCode を含め、常に最新リリースが入るようになりました。", "Claude Code や Codex の新しいリリースがエージェントのサインインに対応していない場合、更新は中止され、それまでのバージョンがそのまま使われます。"],
      },
      "zh-CN": {
        title: "查看并更新 CLI 版本",
        changes: ["“设置 → CLI”会显示每个已安装 CLI 的版本。有新版本发布时，所有者和管理员可在此一键更新。", "安装或更新 CLI 时现在始终使用最新版本，包括 Claude Code、Codex 和 OpenCode。", "如果 Claude Code 或 Codex 的新版本不再支持智能体的登录方式，更新会停止，并继续使用原来的版本。"],
      },
    },
  },
  {
    id: "2026-10-30-release-history",
    date: "2026-10-30",
    kind: "app",
    copy: {
      en: {
        title: "Release history is easier to find and read",
        changes: ["What's new is now Release history, at the bottom of the Agent OS card in Settings → Overview, apart from Update now.", "The newest agent computer version now appears above web app changes from the same day."],
      },
      ja: {
        title: "更新履歴を見つけやすく、読みやすく",
        changes: ["「新着情報」は「更新履歴」になり、「設定 → 概要」の Agent OS カードの下部、「今すぐ更新」とは別の場所に移動しました。", "同じ日の Web アプリの変更より先に、最新のエージェントコンピューターのバージョンが表示されるようになりました。"],
      },
      "zh-CN": {
        title: "更新记录更易查找和阅读",
        changes: ["“更新内容”现已改为“更新记录”，位于“设置 → 概览”中 Agent OS 卡片的底部，与“立即更新”分开。", "最新的智能体电脑版本现在会显示在同一天的网页应用更改之前。"],
      },
    },
  },
  {
    id: "2026-10-29-audio-input",
    date: "2026-10-29",
    kind: "app",
    copy: {
      en: {
        title: "Dictate messages with audio input",
        changes: ["Owners and admins can enable audio input with a compact toggle in Settings → Overview. When unavailable, a short warning beside Details explains what is needed; expand it for setup instructions. Uses a shared OpenAI API key saved in Keychain and requires agent computer version 0.199.0 or later.", "Record up to three minutes in agent chats and discussions, then review and edit the transcript before sending. Transcription is billed to your OpenAI account; Agent OS does not save the audio.", "Audio input and automatic update switches now share a teal-to-blue on state that matches the Send button."],
      },
      ja: {
        title: "音声入力でメッセージを作成",
        changes: ["オーナーと管理者は「設定 → 概要」のコンパクトなスイッチで音声入力を有効にできます。利用できない場合は「詳細」の横に理由が表示され、開くと設定手順を確認できます。キーチェーンに保存した共有 OpenAI API キーと、エージェントコンピューターのバージョン 0.199.0 以降が必要です。", "エージェントとのチャットやディスカッションで最大 3 分間録音し、文字起こしを確認・編集してから送信できます。料金はお使いの OpenAI アカウントに請求され、Agent OS は音声を保存しません。", "音声入力と自動アップデートのスイッチは、オンのときに送信ボタンと同系色の青緑から青のグラデーションで表示されます。"],
      },
      "zh-CN": {
        title: "通过语音输入编写消息",
        changes: ["所有者和管理员可通过“设置 → 概览”中的紧凑开关启用语音输入。不可用时，“详情”旁会显示简短提示；展开后可查看设置说明。需要保存在钥匙串中的共享 OpenAI API 密钥，以及智能体电脑版本 0.199.0 或更高版本。", "在智能体聊天和讨论中最多录音 3 分钟，发送前可检查和编辑转写文字。转写费用由您的 OpenAI 账户承担，Agent OS 不会保存音频。", "语音输入和自动更新开关开启时，均采用与发送按钮相呼应的青绿至蓝色渐变。"],
      },
    },
  },
  {
    id: "2026-10-29-members-layout",
    date: "2026-10-29",
    kind: "app",
    copy: {
      en: {
        title: "See more of your team in Members",
        changes: ["On wider screens, Settings → Members shows the member list beside a compact invitation form and pending invitations. Smaller screens keep a single column with members first."],
      },
      ja: {
        title: "メンバー画面でチームを見やすく",
        changes: ["広い画面では「設定 → メンバー」のメンバー一覧と、コンパクトな招待フォーム・保留中の招待が横に並びます。小さな画面では、メンバー一覧を先頭にした1列表示になります。"],
      },
      "zh-CN": {
        title: "在成员页面查看更多团队成员",
        changes: ["在较宽的屏幕上，“设置 → 成员”会将成员列表与紧凑的邀请表单和待处理邀请并排显示。较小的屏幕保持单列布局，成员列表显示在前。"],
      },
    },
  },
  {
    id: "2026-10-29-audit-usage-trends",
    date: "2026-10-29",
    kind: "app",
    copy: {
      en: {
        title: "Track member and agent growth and usage over time",
        changes: [
          "Owners and admins can see member and agent growth in one chart, plus active agents, run counts, and failed background runs, in Audit → Overview. Growth counts current members by join date and current agents by creation date; former members and deleted agents are excluded.",
          "Explore input and output token usage by interval or as a cumulative total, with exact values on hover or keyboard focus. In the 24-hour view, both charts lay the last 24 hours out as one day in your local time, with working hours in the middle.",
          "Trends refresh every minute and include archived token history. Unavailable intervals appear as gaps instead of zero usage.",
        ],
      },
      ja: {
        title: "メンバー数・エージェント数と利用状況の推移を確認",
        changes: [
          "オーナーと管理者は「監査 → 概要」で、メンバー数とエージェント数の推移を 1 つのグラフで確認できるほか、稼働エージェント数、実行回数、バックグラウンド実行の失敗数も確認できます。推移は現在のメンバーを参加日、現在のエージェントを作成日で集計し、退会済みのメンバーと削除済みのエージェントは含みません。",
          "入力・出力トークンの使用量を区間ごと、または累計で表示できます。カーソルを合わせるかキーボードでフォーカスすると正確な値を確認できます。24時間表示では、どちらのグラフも直近24時間をローカル時刻の1日として並べ、勤務時間帯が中央に来るように表示します。",
          "推移は毎分更新され、アーカイブ済みのトークン履歴も含まれます。取得できない区間は使用量ゼロではなく空白で表示します。",
        ],
      },
      "zh-CN": {
        title: "查看成员与智能体增长及使用趋势",
        changes: [
          "所有者和管理员可在“审计 → 概览”中通过同一张图表查看成员与智能体数量的增长，并查看活跃智能体、运行次数和后台运行失败次数。当前成员按加入日期统计，当前智能体按创建日期统计，不含已退出成员和已删除智能体。",
          "按时间段或累计查看输入与输出 token 使用量，悬停或使用键盘聚焦即可查看准确数值。在 24 小时视图中，两张图表都按当地时间将最近 24 小时排成一天，工作时段位于中间。",
          "趋势每分钟刷新，并包含已归档的 token 历史。无法获取的时间段显示为空缺，而非零使用量。",
        ],
      },
    },
  },
  {
    id: "2026-10-29-power-channel-warning",
    date: "2026-10-29",
    kind: "app",
    copy: {
      en: {
        title: "See which agent connections need Always on",
        changes: ["Power settings now list the agents and channels that go offline when the agent computer sleeps.", "Before saving auto-sleep or working hours, review and confirm the risk of missed messages and unanswered calls."],
      },
      ja: {
        title: "常時オンが必要なエージェントの接続を確認",
        changes: ["電源設定に、エージェントコンピューターのスリープ中にオフラインになるエージェントとチャネルが表示されるようになりました。", "自動スリープや稼働時間を保存する前に、メッセージの受信漏れや電話に応答できなくなる可能性を確認できます。"],
      },
      "zh-CN": {
        title: "查看哪些智能体连接需要始终开启",
        changes: ["电源设置现在会列出智能体电脑休眠时离线的智能体及其渠道。", "保存自动休眠或工作时间前，需要查看并确认可能漏收消息或无法接听电话的风险。"],
      },
    },
  },
  {
    id: "2026-10-29-update-preferences",
    date: "2026-10-29",
    kind: "app",
    copy: {
      en: {
        title: "Choose when your agent computer updates",
        changes: ["Owners and admins can turn off automatic updates in Settings → Overview to keep an agent computer pinned. Manual updates remain available.", "What's new now explains fixes and improvements across Agent OS, including web app changes and agent computer versions.", "Overview now uses Agent OS branding for the version heading and agent computer icon."],
      },
      ja: {
        title: "エージェントコンピューターを更新するタイミングを選択",
        changes: ["オーナーと管理者は「設定 → 概要」で自動アップデートをオフにして、エージェントコンピューターのバージョンを固定できます。手動での更新は引き続き利用できます。", "「新着情報」で、Web アプリの変更とエージェントコンピューターのバージョンを含む Agent OS 全体の修正・改善を確認できます。", "概要画面のバージョン表示とエージェントコンピューターのアイコンに Agent OS のロゴを取り入れました。"],
      },
      "zh-CN": {
        title: "选择智能体电脑的更新时间",
        changes: ["所有者和管理员可以在“设置 → 概览”中关闭自动更新，固定智能体电脑的版本。仍可手动更新。", "“更新内容”现在会说明 Agent OS 的修复和改进，包括网页应用更改和智能体电脑版本。", "概览页面的版本标题和智能体电脑图标现已采用 Agent OS 品牌标志。"],
      },
    },
  },
  {
    id: "2026-10-29-mobile-agent-card",
    date: "2026-10-29",
    kind: "app",
    copy: {
      en: { title: "Better spacing on phones", changes: ["The agent hub card now keeps consistent spacing from the edges of the chat on smaller screens."] },
      ja: { title: "スマートフォンでの余白を改善", changes: ["小さな画面でも、エージェントハブのカードとチャットの端の間に適切な余白が保たれるようになりました。"] },
      "zh-CN": { title: "改善手机上的间距", changes: ["在较小屏幕上，智能体中心卡片现在会与聊天区域边缘保持一致的间距。"] },
    },
  },
  {
    id: "2026-10-28-overview-and-chat",
    date: "2026-10-28",
    kind: "app",
    copy: {
      en: {
        title: "A clearer Overview and cleaner chat history",
        changes: ["Agent computer identity, capacity, power, and version are now together in Settings → Overview.", "Fixed duplicate chat-history entries and replies appearing in the wrong place in task threads."],
      },
      ja: {
        title: "概要画面とチャット履歴を改善",
        changes: ["エージェントコンピューターの基本情報、容量、電源、バージョンを「設定 → 概要」にまとめました。", "チャット履歴の重複表示と、タスクのスレッドで返信が誤った位置に表示される問題を修正しました。"],
      },
      "zh-CN": {
        title: "更清晰的概览和聊天记录",
        changes: ["智能体电脑的基本信息、容量、电源和版本现在集中显示在“设置 → 概览”中。", "修复了聊天记录重复，以及任务会话中回复位置错误的问题。"],
      },
    },
  },
];

export function agentOsReleaseHistory(latestImageRef: string | null): AgentOsRelease[] {
  const computerReleases: AgentOsRelease[] = publishedRuntimeReleaseNotes(latestImageRef).map((entry) => ({
    ...entry, id: `computer-${entry.version}`, kind: "computer",
  }));
  // Newest day first. Within a day, agent computer releases lead: they are the
  // ones an update installs, and several web app entries on the same date
  // otherwise pushed the latest version below the fold.
  return [...APP_RELEASE_NOTES, ...computerReleases].sort((a, b) =>
    b.date.localeCompare(a.date) || Number(b.kind === "computer") - Number(a.kind === "computer"));
}
