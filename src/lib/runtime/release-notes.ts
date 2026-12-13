import type { Locale } from "@/lib/i18n/locales";
import { runtimeImageVersion } from "@/lib/api/runtime-images-shared";

export type RuntimeReleaseNote = {
  version: string;
  date: string;
  copy: Record<Locale, { title: string; changes: string[] }>;
};

/**
 * User-facing notes, reviewed with each runtime package-version bump. Keep
 * past entries: pinned computers need the changes across skipped releases.
 * Only notes at/below the registered target are offered as an upgrade.
 */
export const RUNTIME_RELEASE_NOTES: readonly RuntimeReleaseNote[] = [
  {
    version: "0.396.0",
    date: "2026-12-13",
    copy: {
      en: {
        title: "Saved website passwords are typed only on the sites you allow",
        changes: [
          "An agent now types a saved website password only on a page whose site is on that sign-in's allowed sites. On any other page it types nothing and asks you in the chat whether to allow the new site.",
          "Only the agent's owner can allow a site: not an admin, another member or a visitor. The agent can never add a site itself.",
          "A sign-in saved with a site may be typed on that site. One saved before this update keeps the site it was saved with. One saved with no site asks before it is first typed anywhere.",
          "A site has to match exactly: allowing acme.com doesn't allow shop.acme.com.",
          "When nobody is in the chat, such as during a scheduled task, the agent stops and says which site its owner can add in Settings → Keychain.",
          "Settings → Keychain and an agent's page no longer show any characters of a saved website password. Before, they showed its first and last four.",
        ],
      },
      ja: {
        title: "保存したウェブサイトのパスワードは、許可したサイトでだけ入力されるようになりました",
        changes: [
          "エージェントは、保存したウェブサイトのパスワードを、そのサインイン情報で許可されたサイトのページでだけ入力するようになりました。ほかのページでは何も入力せず、新しいサイトを許可するかをチャットであなたに確認します。",
          "サイトを許可できるのはエージェントの所有者だけです。管理者、ほかのメンバー、訪問者は許可できません。エージェントが自分でサイトを追加することもできません。",
          "サイトを指定して保存したサインイン情報は、そのサイトで入力できます。この更新より前に保存したものは、保存時のサイトで引き続き入力できます。サイトなしで保存したものは、どのサイトでも最初に入力する前に確認します。",
          "サイトは完全に一致する必要があります。acme.com を許可しても、shop.acme.com では入力しません。",
          "スケジュールされたタスクの実行中など、チャットに誰もいないときは、エージェントは処理を止め、所有者が「設定 → キーチェーン」で追加できるサイトを伝えます。",
          "「設定 → キーチェーン」とエージェントのページで、保存したウェブサイトのパスワードの文字が一切表示されなくなりました。これまでは最初と最後の 4 文字が表示されていました。",
        ],
      },
      "zh-CN": {
        title: "保存的网站密码只会在你允许的网站上输入",
        changes: [
          "智能体现在只会在该登录信息允许的网站页面上输入保存的网站密码。在其他页面上它不会输入任何内容，而是在聊天中询问你是否允许这个新网站。",
          "只有智能体的所有者可以允许网站，管理员、其他成员和访客都不行。智能体也永远无法自己添加网站。",
          "保存时填写了网站的登录信息，可以在该网站上输入。此次更新前保存的登录信息，仍可在保存时的网站上输入。没有填写网站的登录信息，在任何网站上首次输入前都会先询问。",
          "网站必须完全一致：允许 acme.com 并不代表允许 shop.acme.com。",
          "没有人在聊天中时（例如计划任务运行期间），智能体会停下来，并说明所有者可以在“设置 → 钥匙串”中添加哪个网站。",
          "“设置 → 钥匙串”和智能体页面不再显示保存的网站密码中的任何字符。此前会显示前四个和后四个字符。",
        ],
      },
    },
  },
  {
    version: "0.395.0",
    date: "2026-12-13",
    copy: {
      en: {
        title: "Previews for HTML Pages",
        changes: [
          "The Pages grid shows the opening paragraph of a styled Page and updates it when an agent edits the first sheet.",
        ],
      },
      ja: {
        title: "HTML ページのプレビュー",
        changes: [
          "「ページ」のグリッドに、デザインを適用したページの最初の段落が表示されます。エージェントが 1 枚目を編集すると、プレビューも更新されます。",
        ],
      },
      "zh-CN": {
        title: "HTML 页面预览",
        changes: [
          "「页面」网格现在会显示带样式页面的首段文字。智能体编辑第一页后，预览也会随之更新。",
        ],
      },
    },
  },
  {
    version: "0.394.0",
    date: "2026-12-13",
    copy: {
      en: {
        title: "Agents can write searchable HTML Pages",
        changes: [
          "Ask an agent to create a Project Page with A4 sheets or a dashboard that reads from Tables. Agents can find the written text and revise individual sheets. Page history keeps earlier versions.",
          "Pages in a Project can share an accent color and include interactive charts, calendars, checklists and copyable code.",
        ],
      },
      ja: {
        title: "検索できる HTML ページをエージェントが作成",
        changes: [
          "プロジェクト内で、A4 のページやテーブルのデータを表示するダッシュボードの作成を依頼できます。エージェントは本文を検索して 1 枚ずつ修正でき、以前の版は履歴に残ります。",
          "プロジェクト内のページでアクセントカラーを統一し、操作できるグラフやカレンダー、チェックリスト、コピーできるコードを使えます。",
        ],
      },
      "zh-CN": {
        title: "智能体可以编写可搜索的 HTML 页面",
        changes: [
          "可以请智能体在项目中创建 A4 文档或读取数据表的仪表盘。智能体能搜索正文并逐页修改，历史记录会保留旧版本。",
          "同一项目的页面可以共用一种主题色，并加入交互式图表、日历、清单和可复制的代码。",
        ],
      },
    },
  },
  {
    version: "0.393.0",
    date: "2026-12-12",
    copy: {
      en: {
        title: "Security fixes for agent commands, skills, MCP servers, Lark sign-ins, voice calls, Slack, Teams and the Keychain",
        changes: [
          "A voice call now opens only with a pass made for this agent computer. Before, the key an agent's own commands hold for Claude could also open a voice call as that agent.",
          "A key saved in Settings → Keychain as SLACK_SOCKET_FORWARDING_SECRET or TEAMS_API_URL is no longer used by the Slack or Teams connection. The first could let someone send messages that look like they come from Slack, and the second could send Teams replies, with the bot's token, to another address. Keys already saved under these names stay in Keychain but are not used.",
          "An agent's commands can no longer leave the agent's own folder through a link. Before, someone who chats with an agent both alone and in a group could leave a link in their own folder, and the agent's next command in that group could then read and change files outside the agent's folder: other agents' sign-ins, other members' conversations, and the Keychain file.",
          "Signing an agent in to Codex, Claude Code, GitHub, Google, AWS, Salesforce, Supabase, Vercel, Cloudflare or Lark, and keeping its Lark bot's token up to date, no longer writes through a file link made by the agent's own commands. Such a link could have overwritten the agent computer's Keychain.",
          "One agent's commands can no longer get another agent's Lark sign-in or Lark bot. Before, a link left in an agent's Lark sign-in folder could make the agent computer copy another agent's personal Lark sign-in into it, or hand it that agent's Lark bot token. The agent computer no longer follows such a link, and runs the Lark CLI it uses to sign an agent in inside that agent's sandbox.",
          "Updating an agent's skills no longer follows a link the agent's commands left in place of its skills folder. Before, such a link could make the update delete files outside the agent's folder, the Keychain file among them.",
          "The settings saved for an MCP server that runs on the agent computer, such as PATH or LD_PRELOAD, now apply only inside the sandbox the server runs in. Before, they also applied to the program that starts the sandbox, so a program in the agent's folder could run outside the sandbox with the agent computer's full access.",
          "Keychain no longer accepts a key named GLIBC_TUNABLES, LOCPATH, NLSPATH, GCONV_PATH or another name the system reads when a program starts. Such a key could change what the agent computer's own programs load. A key saved earlier under one of these names stays in Keychain but is not used.",
          "The agent computer now keeps a copy of the Keychain from the last save. If the Keychain file is ever damaged or missing, it is put back from that copy at the next start. Before, a damaged file kept the agent computer from starting.",
          "The keys of an agent's phone number are no longer lost from the Keychain when another key is saved after the number is connected.",
        ],
      },
      ja: {
        title: "エージェントのコマンド、スキル、MCP サーバー、Lark サインイン、音声通話、Slack、Teams、キーチェーンのセキュリティ修正",
        changes: [
          "音声通話は、このエージェントコンピューター用に発行された通行証でだけ始まるようになりました。これまでは、エージェントのコマンドが Claude 用に持っているキーでも、そのエージェントとして音声通話を始められました。",
          "設定 → キーチェーンに SLACK_SOCKET_FORWARDING_SECRET または TEAMS_API_URL という名前で保存したキーは、Slack と Teams の接続で使われなくなりました。前者は Slack から届いたように見えるメッセージを第三者が送れるおそれがあり、後者は Teams の返信をボットのトークンごと別のアドレスに送ってしまうおそれがありました。すでにこの名前で保存されているキーはキーチェーンに残りますが、使われません。",
          "エージェントのコマンドが、リンクを通してエージェント自身のフォルダーの外に出られなくなりました。これまでは、エージェントと 1 対 1 でもグループでもチャットしている人が自分のフォルダーにリンクを置くと、そのグループでのエージェントの次のコマンドが、エージェントのフォルダーの外にあるファイル（ほかのエージェントのサインイン情報、ほかのメンバーの会話、キーチェーンのファイル）を読み書きできました。",
          "Codex、Claude Code、GitHub、Google、AWS、Salesforce、Supabase、Vercel、Cloudflare、Lark にエージェントをサインインさせるとき、および Lark ボットのトークンを更新するときに、エージェントのコマンドが作ったファイルのリンクを通して書き込まなくなりました。そのようなリンクで、エージェントコンピューターのキーチェーンが上書きされるおそれがありました。",
          "あるエージェントのコマンドが、ほかのエージェントの Lark サインインや Lark ボットを取得できなくなりました。これまでは、エージェントの Lark サインイン用フォルダーにリンクを置くと、エージェントコンピューターがほかのエージェントの個人の Lark サインインをそこにコピーしたり、そのエージェントの Lark ボットのトークンを渡したりするおそれがありました。エージェントコンピューターはこのようなリンクをたどらなくなり、エージェントをサインインさせるための Lark CLI は、そのエージェントのサンドボックスの中で動かすようになりました。",
          "エージェントのスキルを更新するとき、エージェントのコマンドがスキルフォルダーの代わりに置いたリンクをたどらなくなりました。これまでは、そのようなリンクによって、更新がエージェントのフォルダーの外にあるファイル（キーチェーンのファイルを含む）を削除するおそれがありました。",
          "エージェントコンピューター上で動く MCP サーバーに保存した設定（PATH や LD_PRELOAD など）は、サーバーが動くサンドボックスの中でだけ使われるようになりました。これまでは、サンドボックスを起動するプログラムにも適用されていたため、エージェントのフォルダーにあるプログラムが、エージェントコンピューターのすべての権限でサンドボックスの外で動くおそれがありました。",
          "GLIBC_TUNABLES、LOCPATH、NLSPATH、GCONV_PATH など、プログラムの起動時にシステムが読む名前のキーは、キーチェーンに保存できなくなりました。このようなキーで、エージェントコンピューター自身のプログラムが読み込むものを変えられるおそれがありました。すでにこれらの名前で保存されているキーはキーチェーンに残りますが、使われません。",
          "エージェントコンピューターは、最後に保存したときのキーチェーンのコピーを保管するようになりました。キーチェーンのファイルが壊れたり無くなったりした場合は、次の起動時にそのコピーから元に戻します。これまでは、ファイルが壊れるとエージェントコンピューターが起動できなくなっていました。",
          "エージェントの電話番号を接続したあとに別のキーを保存しても、その電話番号のキーがキーチェーンから消えなくなりました。",
        ],
      },
      "zh-CN": {
        title: "智能体命令、技能、MCP 服务器、Lark 登录、语音通话、Slack、Teams 和钥匙串的安全修复",
        changes: [
          "语音通话现在只能用为这台智能体电脑签发的通行凭证开启。此前，智能体自身命令为 Claude 持有的密钥也能以该智能体的身份开启语音通话。",
          "在设置 → 钥匙串中以 SLACK_SOCKET_FORWARDING_SECRET 或 TEAMS_API_URL 为名保存的密钥，不再被 Slack 或 Teams 连接使用。前者可能让他人发送看似来自 Slack 的消息，后者可能把 Teams 回复连同机器人的令牌发送到别的地址。已用这些名称保存的密钥会留在钥匙串中，但不再使用。",
          "智能体的命令不能再通过链接离开智能体自己的文件夹。此前，既与智能体单独聊天、又在群组中与它聊天的人，可以在自己的文件夹里放一个链接，智能体在该群组中的下一条命令就能读取和修改智能体文件夹之外的文件：其他智能体的登录信息、其他成员的对话以及钥匙串文件。",
          "让智能体登录 Codex、Claude Code、GitHub、Google、AWS、Salesforce、Supabase、Vercel、Cloudflare 或 Lark 时，以及更新其 Lark 机器人的令牌时，不再通过智能体自身命令创建的文件链接写入。这类链接可能会覆盖智能体电脑的钥匙串。",
          "一个智能体的命令不能再获取其他智能体的 Lark 登录或 Lark 机器人。此前，在智能体的 Lark 登录文件夹中留下的链接，可能让智能体电脑把其他智能体的个人 Lark 登录复制进去，或交出那个智能体的 Lark 机器人令牌。智能体电脑现在不再跟随这类链接，并在该智能体的沙箱内运行用于让智能体登录的 Lark CLI。",
          "更新智能体的技能时，不再跟随智能体命令在技能文件夹位置留下的链接。此前，这类链接可能让更新删除智能体文件夹之外的文件，其中包括钥匙串文件。",
          "为在智能体电脑上运行的 MCP 服务器保存的设置（例如 PATH 或 LD_PRELOAD）现在只在该服务器运行的沙箱内生效。此前，这些设置也会作用于启动沙箱的程序，因此智能体文件夹中的程序可能以智能体电脑的全部权限在沙箱外运行。",
          "钥匙串不再接受名为 GLIBC_TUNABLES、LOCPATH、NLSPATH、GCONV_PATH 或其他系统在程序启动时读取的名称的密钥。这类密钥可能改变智能体电脑自身程序加载的内容。此前已用这些名称保存的密钥会留在钥匙串中，但不再使用。",
          "智能体电脑现在会保留一份上次保存时的钥匙串副本。如果钥匙串文件损坏或丢失，下次启动时会用这份副本恢复。此前文件损坏时智能体电脑无法启动。",
          "连接智能体的电话号码后再保存其他密钥时，该电话号码的密钥不会再从钥匙串中丢失。",
        ],
      },
    },
  },
  {
    version: "0.392.0",
    date: "2026-12-12",
    copy: {
      en: {
        title: "Maintenance",
        changes: ["An update to the software your agents run on. This version adds no new features."],
      },
      ja: {
        title: "メンテナンス",
        changes: ["エージェントを動かすソフトウェアを更新しました。このバージョンに新機能はありません。"],
      },
      "zh-CN": {
        title: "维护",
        changes: ["更新了智能体运行所依赖的软件。此版本不包含新功能。"],
      },
    },
  },
  {
    version: "0.391.0",
    date: "2026-12-12",
    copy: {
      en: {
        title: "Google Business Profile: find the reviews that matter in a business with many",
        changes: [
          "Ask your Business Profile agent for the reviews since a date, the ones still waiting for a reply, or the low-rated ones, and it finds them by itself, however many reviews the business has. Before, it read 50 at a time and could stop after the first 50.",
          "It now tells you how much it covered: how many reviews it checked out of the total, how many have each star rating, and how many have no reply. When it hasn't checked them all yet, it says so and can carry on.",
          "Each review now shows when the reviewer last edited it and when the business replied.",
          "The agent still can't write a review: Google doesn't allow that. It reads reviews and replies as the business.",
        ],
      },
      ja: {
        title: "Google ビジネス プロフィール：クチコミの多いお店でも、大事なクチコミを見つけられます",
        changes: [
          "ビジネス プロフィールのエージェントに、ある日付以降のクチコミ、まだ返信していないクチコミ、評価の低いクチコミを頼むと、クチコミが何件あっても自分で探し出します。これまでは50件ずつ読み込み、最初の50件で止まることがありました。",
          "どこまで確認したかを伝えるようになりました。全体のうち何件を確認したか、星の数ごとの件数、返信のない件数です。まだ全部を確認していないときはそう伝え、続きを確認できます。",
          "各クチコミに、投稿者が最後に編集した日時と、お店が返信した日時が表示されるようになりました。",
          "エージェントがクチコミを書くことは、これまでどおりできません。Google が認めていないためです。クチコミを読み、お店として返信します。",
        ],
      },
      "zh-CN": {
        title: "Google 商家资料：评论再多，也能找到重要的评论",
        changes: [
          "让商家资料智能体查找某个日期之后的评论、还没有回复的评论或低分评论，无论商家有多少条评论，它都会自己找出来。以前它每次读取 50 条，可能读完前 50 条就停下。",
          "它现在会告诉你查看了多少：在全部评论中查看了多少条、每个星级各有多少条、多少条没有回复。还没有全部查看完时，它会说明，并可以继续查看。",
          "每条评论现在会显示评论者最后编辑的时间，以及商家回复的时间。",
          "智能体仍然不能撰写评论：Google 不允许这样做。它读取评论，并以商家的身份回复。",
        ],
      },
    },
  },
  {
    version: "0.390.0",
    date: "2026-12-12",
    copy: {
      en: {
        title: "A busy model can hand over to GPT-6.3 Astra",
        changes: [
          "When an agent's model is too busy to answer, the reply now tries GPT-6.3 Astra first, on the same API key or ChatGPT subscription, before the older models. An agent set to GPT-6.3 Astra gets this hand-over too.",
        ],
      },
      ja: {
        title: "混み合ったモデルの代わりに GPT-6.3 Astra も使うように",
        changes: [
          "エージェントのモデルが混み合っていて応答できないとき、同じ API キーまたは ChatGPT サブスクリプションで、まず GPT-6.3 Astra を試し、それから以前のモデルを試すようになりました。GPT-6.3 Astra に設定したエージェントでも、この切り替えが働きます。",
        ],
      },
      "zh-CN": {
        title: "模型繁忙时也会改用 GPT-6.3 Astra",
        changes: [
          "当智能体使用的模型繁忙无法回复时，现在会在同一个 API 密钥或 ChatGPT 订阅上先尝试 GPT-6.3 Astra，再尝试较早的模型。设置为 GPT-6.3 Astra 的智能体也会这样切换。",
        ],
      },
    },
  },
  {
    version: "0.387.0",
    date: "2026-12-11",
    copy: {
      en: {
        title: "Your Project Manager can give tasks to your colleagues",
        changes: [
          "Ask your Project Manager to give a colleague a task (\"ask Aya to send the November invoices by Friday\") and it does: by name, with what's needed and when it's due. Your colleague sees it in their Tasks tab at HQ and gets an Inbox notice and an email. Only the two of you can open it.",
          "It checks with you first: who, what and by when. If a name fits more than one member, it asks which one you mean.",
          "Ask it what you're waiting on, or what's been given to you, and it lists the open tasks between people. It can change a task, mark it done, or send the person it's with a short reminder in the task's thread.",
          "Other agents can be given this too, from their Tools. Agents that had the older task tools now have this one in their place. An agent's own scheduled work is unchanged.",
        ],
      },
      ja: {
        title: "プロジェクトマネージャーが、同僚にタスクを依頼できるようになりました",
        changes: [
          "プロジェクトマネージャーに「金曜までに11月の請求書を送るよう Aya に頼んで」のように伝えると、名前で相手を指定し、必要な内容と期限を添えてタスクを渡します。相手は本部のタスクタブで確認でき、受信箱とメールに通知が届きます。開けるのは、依頼したあなたと相手の2人だけです。",
          "渡す前に、誰に・何を・いつまでにをあなたに確認します。名前が複数のメンバーに当てはまるときは、どの人かを尋ねます。",
          "あなたが待っているタスクや、あなたに頼まれているタスクを尋ねると、人と人の未完了のタスクを一覧にします。タスクの変更や完了の記録、担当の人へのタスクのスレッドでの短いリマインドもできます。",
          "ほかのエージェントにも、ツールから追加できます。以前のタスクツールを持っていたエージェントは、代わりにこのツールを持つようになりました。エージェント自身の定期実行の作業は変わりません。",
        ],
      },
      "zh-CN": {
        title: "项目经理可以给同事分配任务了",
        changes: [
          "对项目经理说「请 Aya 在周五前发出11月的发票」，它就会按名字找到对方，附上所需内容和截止时间，把任务交给对方。同事会在总部的「任务」标签页看到，并在收件箱和邮件中收到通知。只有你和对方可以打开这个任务。",
          "交出任务前，它会先和你确认交给谁、做什么、何时截止。如果名字对应多位成员，它会问你指的是哪一位。",
          "问它你在等哪些任务、别人交给了你哪些任务，它会列出人与人之间未完成的任务。它还可以修改任务、标记完成，或在任务的对话中给负责的人发一条简短的提醒。",
          "其他智能体也可以在「工具」中添加这个工具。原来带有旧任务工具的智能体，现在改为带有这个工具。智能体自己按计划执行的工作不受影响。",
        ],
      },
    },
  },
  {
    version: "0.386.0",
    date: "2026-12-11",
    copy: {
      en: {
        title: "A server nobody uses stops after an hour, and the cloud Browser tab lists the servers",
        changes: [
          "A server an agent starts on the agent computer, such as a dev server for a site it is building, now stops by itself after an hour that nothing uses it. It counts as used while a page has it open, in your browser or in the agent's, and while its chat has a run going. A forgotten server no longer holds memory until the agent computer restarts.",
          "If you come back to a page that no longer answers, ask the agent to start the server again.",
          "In Agent OS Cloud, the Browser tab beside a chat now lists the servers the agent is running: how long each has run, how much memory it holds, and when it will stop if nobody opens it. Preview opens one in the Browser tab, and Stop ends it.",
          "A server you start yourself in the terminal is never stopped this way, and neither is a coding run that is still going.",
        ],
      },
      ja: {
        title: "使われていないサーバーは 1 時間で停止し、クラウドの「ブラウザ」タブにサーバーの一覧が出るようになりました",
        changes: [
          "エージェントがエージェントコンピューターで起動したサーバー（制作中のサイトの開発サーバーなど）は、1 時間使われないと自動で停止するようになりました。あなたのブラウザかエージェントのブラウザでページが開かれている間と、そのチャットで実行中の処理がある間は、使われているとみなします。忘れられたサーバーが、エージェントコンピューターの再起動までメモリを使い続けることはなくなります。",
          "ページが応答しなくなっていたら、エージェントにサーバーをもう一度起動するよう頼んでください。",
          "Agent OS Cloud では、チャット横の「ブラウザ」タブに、エージェントが動かしているサーバーの一覧が表示されるようになりました。それぞれの実行時間、使用メモリ、誰も開かなかった場合に停止する時刻がわかります。「プレビュー」で「ブラウザ」タブに開き、「停止」で終了できます。",
          "あなたがターミナルで起動したサーバーと、実行中のコーディングの処理は、この方法では停止しません。",
        ],
      },
      "zh-CN": {
        title: "无人使用的服务器会在一小时后停止，云端“浏览器”标签页会列出服务器",
        changes: [
          "智能体在智能体电脑上启动的服务器（例如正在制作的网站的开发服务器），现在如果一小时无人使用，就会自动停止。只要有页面开着它（在你的浏览器或智能体的浏览器中），或者它所在的聊天正在运行，就算作正在使用。被遗忘的服务器不会再一直占用内存，直到智能体电脑重启。",
          "如果回来时页面已经没有响应，请让智能体重新启动服务器。",
          "在 Agent OS Cloud 中，聊天旁的“浏览器”标签页现在会列出智能体正在运行的服务器：每个已运行多久、占用多少内存，以及无人打开时会在什么时候停止。点击“预览”可以在“浏览器”标签页中打开，点击“停止”可以结束它。",
          "你自己在终端中启动的服务器，以及仍在进行的编程任务，都不会以这种方式停止。",
        ],
      },
    },
  },
  {
    version: "0.385.0",
    date: "2026-12-11",
    copy: {
      en: {
        title: "Website sign-ins can have a name in Japanese or any other language",
        changes: [
          "A saved website sign-in can now be named in any language, such as 「スズケン電子請求書」. Before, a name with no letters A–Z or numbers couldn't be saved.",
          "Agents find the sign-in by that same name when they sign in to the site, and the list of saved sign-ins they see shows it as written.",
        ],
      },
      ja: {
        title: "サイトのサインイン情報に日本語などの名前を付けられるように",
        changes: [
          "保存するサイトのサインイン情報に、「スズケン電子請求書」のような日本語やほかの言語の名前を付けられるようになりました。これまでは英字（A〜Z）も数字も含まない名前では保存できませんでした。",
          "エージェントはサイトにサインインするとき、その名前のままでサインイン情報を見つけられます。エージェントが確認する保存済みの一覧にも、付けた名前のまま表示されます。",
        ],
      },
      "zh-CN": {
        title: "网站登录信息可以使用日文等任意语言命名",
        changes: [
          "保存的网站登录信息现在可以用任意语言命名，例如「スズケン電子請求書」。此前，名称中既没有英文字母（A–Z）也没有数字时无法保存。",
          "智能体登录网站时可以直接用这个名称找到登录信息，它看到的已保存列表也会按你写的名称显示。",
        ],
      },
    },
  },
  {
    version: "0.383.0",
    date: "2026-12-10",
    copy: {
      en: {
        title: "Agents can add scripts and reference files to a skill, and change them, from chat",
        changes: [
          "In a chat in the web app, an agent can now put a script or a reference file into a skill, change one part of it, or remove it. Until now the only way was for an owner or admin to upload the whole skill as a zip file.",
          "This works when you may edit every agent that carries the skill, because a skill's files run on each of them. A skill only your own agents carry is yours to change. For one that another member's agent carries, ask that agent's owner.",
          "Each change is saved as a new version of the skill, and an owner or admin can restore an earlier one from the skill's history. After a change the agent is asked to run the skill's own check, or to have an agent that carries the skill run it, before it tells you the work is done.",
          "Agents can also list the files of any skill on the agent computer and read them. Skills that ship with Agent OS can't be changed this way.",
        ],
      },
      ja: {
        title: "エージェントがチャットから、スキルにスクリプトや参照ファイルを追加・変更できるようになりました",
        changes: [
          "ウェブアプリのチャットで、エージェントがスキルにスクリプトや参照ファイルを追加したり、その一部を書き換えたり、削除したりできるようになりました。これまでは、オーナーまたは管理者がスキル全体を zip ファイルでアップロードするしかありませんでした。",
          "スキルのファイルは、そのスキルを持つすべてのエージェントで実行されます。そのため、それらのエージェントすべてをあなたが編集できる場合にだけ変更できます。あなたのエージェントだけが持つスキルは、あなたが変更できます。他のメンバーのエージェントも持っているスキルは、そのエージェントの所有者に依頼してください。",
          "変更のたびにスキルの新しいバージョンが保存され、オーナーまたは管理者はスキルの履歴から以前のバージョンに戻せます。変更のあと、エージェントは作業の完了を伝える前に、スキルに用意された確認を自分で実行するか、そのスキルを持つエージェントに実行を頼むよう求められます。",
          "エージェントは、エージェントコンピューターにあるどのスキルについても、ファイルの一覧を見て中身を読めるようになりました。Agent OS に最初から入っているスキルは、この方法では変更できません。",
        ],
      },
      "zh-CN": {
        title: "智能体可以在聊天中为技能添加脚本和参考文件，并修改它们",
        changes: [
          "在网页应用的聊天中，智能体现在可以把脚本或参考文件放进技能，修改其中的一部分，或将其删除。此前只能由所有者或管理员把整个技能打包成 zip 文件上传。",
          "技能的文件会在每一个带有该技能的智能体上运行，所以只有当你可以编辑所有这些智能体时才能修改。只有你自己的智能体带有的技能，你可以修改；其他成员的智能体也带有的技能，请联系那个智能体的所有者。",
          "每次修改都会保存为技能的一个新版本，所有者或管理员可以在技能的历史记录中恢复到之前的版本。修改之后，智能体会被要求先运行技能自带的检查，或请带有该技能的智能体运行，然后才告诉你已经完成。",
          "智能体还可以列出智能体电脑上任何技能的文件并读取内容。Agent OS 自带的技能不能用这种方式修改。",
        ],
      },
    },
  },
  {
    version: "0.382.0",
    date: "2026-12-10",
    copy: {
      en: {
        title: "A task's result can go back to the group or Project chat where it was asked for",
        changes: [
          "An agent on a Project can now post in that Project's chat, as itself. A task's run uses this when its instructions say the result goes there.",
          "When you ask an agent for a task in a group or in a Project's chat, it writes into the task's instructions that each result is posted back there. Asked in your own chat with the agent, the result stays with the task, and you get it in your Inbox as before.",
          "Your Project Manager now gives your agents tasks the same way every other agent manages its own. A task no longer belongs to a Project, and nothing about your existing tasks changes.",
        ],
      },
      ja: {
        title: "タスクの結果を、依頼されたグループやプロジェクトのチャットに届けられるようになりました",
        changes: [
          "プロジェクトのメンバーのエージェントは、そのプロジェクトのチャットにエージェント自身として投稿できるようになりました。タスクの指示文に結果の投稿先が書かれていれば、タスクの実行時にこれを使います。",
          "グループやプロジェクトのチャットでエージェントにタスクを頼むと、エージェントは各回の結果をそこに投稿するようタスクの指示文に書き込みます。エージェントとのご自身のチャットで頼んだ場合、結果はこれまでどおりタスクに残り、受信箱に届きます。",
          "プロジェクトマネージャーは、他のエージェントが自分のタスクを扱うのと同じ方法で、エージェントにタスクを持たせるようになりました。タスクはプロジェクトに属さなくなりました。既存のタスクは何も変わりません。",
        ],
      },
      "zh-CN": {
        title: "任务的结果可以送回发出请求的群组或项目聊天",
        changes: [
          "项目中的智能体现在可以以自己的身份在该项目的聊天中发帖。任务的指示写明结果要发到那里时，任务运行时就会用到它。",
          "在群组或项目聊天中请智能体创建任务时，它会在任务的指示中写明每次的结果都发回那里。在你与智能体的私人聊天中提出的任务，结果仍像以前一样保留在任务中，并送到你的收件箱。",
          "你的项目经理现在用与其他智能体管理自己任务相同的方式，为你的智能体安排任务。任务不再隶属于项目，你现有的任务不受任何影响。",
        ],
      },
    },
  },
  {
    version: "0.381.0",
    date: "2026-12-10",
    copy: {
      en: {
        title: "Meta Ads Milo: reports on your Facebook and Instagram ads, and the changes you agree to",
        changes: [
          "A new specialist in Talent, Meta Ads Milo, reads your Facebook and Instagram ad accounts through Meta's own ads tools: campaigns, ad sets and ads, spend, results and audiences.",
          "Milo connects with an access token from your own Meta app, pasted into its Meta Ads card. Ask it to connect Meta Ads and it walks you through the setup in chat, one step at a time.",
          "Milo makes a change only after you agree to it in chat, and what it creates starts paused. A task's run and a visitor's message never change your ads.",
          "Meta is still opening its ads tools one ad account at a time. For an ad account Meta has not opened yet, Milo tells you so, and nothing on our side can switch it on.",
        ],
      },
      ja: {
        title: "Meta 広告 Milo：Facebook と Instagram の広告をレポートし、同意した変更を行います",
        changes: [
          "タレントプールに新しいスペシャリスト「Meta 広告 Milo」が加わりました。Meta 公式の広告ツールを通じて、Facebook と Instagram の広告アカウントを読み取ります。キャンペーン、広告セット、広告、消化金額、結果、オーディエンスが対象です。",
          "Milo は、ご自身の Meta アプリのアクセストークンを Meta 広告カードに貼り付けて接続します。Meta 広告を接続したいと頼むと、チャットで設定を 1 ステップずつ案内します。",
          "Milo が変更を行うのは、チャットで同意をいただいた後だけです。作成したものは一時停止の状態で始まります。タスクの実行や訪問者のメッセージで広告が変更されることはありません。",
          "Meta は広告ツールを広告アカウントごとに順次開放している途中です。まだ開放されていない広告アカウントでは、Milo がその旨をお伝えします。こちら側で有効にすることはできません。",
        ],
      },
      "zh-CN": {
        title: "Meta 广告 Milo：汇报你的 Facebook 和 Instagram 广告，并执行你同意的更改",
        changes: [
          "人才库新增专家「Meta 广告 Milo」，通过 Meta 官方的广告工具读取你的 Facebook 和 Instagram 广告账户：广告系列、广告组和广告、花费、成效和受众。",
          "Milo 使用你自己 Meta 应用的访问令牌连接，把令牌粘贴到它的 Meta 广告卡片即可。请它连接 Meta 广告，它会在聊天中一步一步带你完成设置。",
          "只有在你于聊天中同意之后，Milo 才会执行更改，它创建的内容一开始都是暂停状态。任务运行和访客消息绝不会更改你的广告。",
          "Meta 仍在逐个广告账户开放它的广告工具。对于 Meta 尚未开放的广告账户，Milo 会如实告诉你，我们这边无法把它打开。",
        ],
      },
    },
  },
  {
    version: "0.380.0",
    date: "2026-12-10",
    copy: {
      en: {
        title: "Agents can post on Instagram and draft answers to comments and messages",
        changes: [
          "New Instagram tools let an agent post on an Instagram professional account (a photo, a carousel of up to 20 photos and videos, a reel or a story), read its posts with their likes and comments, and read the comments and direct messages that come in. They are what Instagram Isla in Talent uses.",
          "Answering a comment, hiding one or replying to a message goes out only after a person approves it in their own chat with the agent. In a task's run, the agent reports what is new with its draft answers instead.",
          "The agent connects with one token from a Meta app you own, pasted on the Instagram card. The agent computer renews the token while the agent uses Instagram; after 60 days without use it runs out and needs a fresh one.",
        ],
      },
      ja: {
        title: "エージェントが Instagram に投稿し、コメントとメッセージへの返信を下書きできるように",
        changes: [
          "新しい Instagram ツールで、エージェントが Instagram のプロアカウントに投稿（写真、写真と動画 20 個までのカルーセル、リール、ストーリーズ）し、投稿をいいね数・コメント数とともに読み、届いたコメントとダイレクトメッセージを読めます。タレントの Instagram Isla が使うツールです。",
          "コメントへの返信、コメントの非表示、メッセージへの返信は、メンバーがエージェントとの自分のチャットで承認してから送られます。タスクの実行では、エージェントは新しく届いたものを返信案付きで報告します。",
          "エージェントは、ご自身の Meta アプリで発行したトークン 1 つを Instagram カードに貼り付けて接続します。エージェントが Instagram を使っている間はエージェントコンピューターがトークンを更新し、60 日間使われないと期限が切れて新しいトークンが必要になります。",
        ],
      },
      "zh-CN": {
        title: "智能体可以在 Instagram 上发帖，并为评论和私信起草回复",
        changes: [
          "新的 Instagram 工具让智能体可以在 Instagram 专业账号上发帖（一张照片、最多 20 个照片和视频的轮播、Reels 或快拍），读取帖子及其点赞和评论数，并读取收到的评论和私信。人才中的 Instagram Isla 使用的就是这些工具。",
          "回复评论、隐藏评论或回复私信，只有在成员于自己与智能体的聊天中批准后才会发出。在任务运行中，智能体会改为汇报新内容并附上回复草稿。",
          "智能体通过粘贴在 Instagram 卡片上的一个令牌连接，该令牌来自你自己的 Meta 应用。智能体使用 Instagram 期间，智能体电脑会自动续期令牌；连续 60 天未使用则会过期，需要一个新的令牌。",
        ],
      },
    },
  },
  {
    version: "0.379.0",
    date: "2026-12-09",
    copy: {
      en: {
        title: "An agent's browser no longer loads the agent computer while nobody uses it",
        changes: [
          "When an agent's browser has gone unused for 5 minutes and nobody is watching it in the Browser tab, a blank tab now goes in front of its pages. A page that keeps moving, such as an animation or a slideshow, stops being redrawn, which leaves more of the agent computer for the work that is running.",
          "Nothing is closed: the agent's tabs, anything typed into them and its sign-ins all stay. The agent's next browser step, opening the Browser tab, taking control or starting a recording brings its page straight back.",
        ],
      },
      ja: {
        title: "使われていないエージェントのブラウザが、エージェントコンピューターに負荷をかけなくなりました",
        changes: [
          "エージェントのブラウザが 5 分間使われず、ブラウザタブで誰も見ていないときは、そのページの手前に空白のタブを置くようになりました。アニメーションやスライドショーのように動き続けるページが描き直されなくなり、実行中の作業にエージェントコンピューターをより多く使えます。",
          "何も閉じません。エージェントのタブ、入力した内容、サインインはすべてそのまま残ります。エージェントが次にブラウザを操作するとき、ブラウザタブを開いたとき、「操作する」を押したとき、録画を始めたときに、すぐ元のページに戻ります。",
        ],
      },
      "zh-CN": {
        title: "无人使用时，智能体的浏览器不再占用智能体电脑",
        changes: [
          "智能体的浏览器 5 分钟无人使用、且没有人在浏览器标签页中查看时，现在会在其页面前放一个空白标签页。动画、轮播等持续变化的页面将停止重绘，为正在运行的工作留出更多智能体电脑资源。",
          "不会关闭任何内容：智能体的标签页、已输入的内容和登录状态都会保留。智能体下一次操作浏览器、有人打开浏览器标签页、接管操作或开始录制时，页面会立即恢复。",
        ],
      },
    },
  },
  {
    version: "0.378.0",
    date: "2026-12-09",
    copy: {
      en: {
        title: "The agent computer notes when it is too busy to answer",
        changes: [
          "When the agent computer is too busy to answer for two seconds or more, for example while an agent renders a video, it now writes that down with what kept it busy. This helps us find why a computer sometimes stops answering for a minute. Nothing changes in how your agents work.",
        ],
      },
      ja: {
        title: "エージェントコンピューターが、応答できないほど忙しいときに記録するようになりました",
        changes: [
          "エージェントコンピューターが 2 秒以上応答できないほど忙しいとき（エージェントが動画を書き出している間など）、何が原因だったかを記録するようになりました。コンピューターがときどき 1 分ほど応答しなくなる原因を調べるためのもので、エージェントの動作は変わりません。",
        ],
      },
      "zh-CN": {
        title: "智能体电脑会在忙到无法响应时留下记录",
        changes: [
          "智能体电脑忙到 2 秒或更久无法响应时（例如智能体正在渲染视频），现在会记录下来，并注明是什么让它忙不过来。这有助于我们查明电脑为何有时会停止响应约一分钟。智能体的工作方式不变。",
        ],
      },
    },
  },
  {
    version: "0.377.0",
    date: "2026-12-09",
    copy: {
      en: {
        title: "Voice Kai makes background music",
        changes: [
          "Voice Kai can now compose background music for a voiceover from a description of the style: music under a short piece such as an ad or a video's narration, or an intro and an outro around a podcast or a briefing. The music is instrumental and starts before the first word and fades out after the last.",
          "It runs on the agent computer's ElevenLabs API key, which needs a paid ElevenLabs plan and the Music permission. ElevenLabs bills about $0.15 per minute of music. On self-serve plans the music may be used commercially except in film, TV, radio and games.",
          "Voices now use ElevenLabs' newest voice model by default, which reads more naturally.",
          "Kai's steps for mixing music under a voice were fixed: a mix could stall, or fade out the last words along with the music.",
          "To give Voice Kai its new instructions, press Update on it in the Talent pool after this update.",
        ],
      },
      ja: {
        title: "音声 Kai が BGM を作れるようになりました",
        changes: [
          "音声 Kai が、曲調の説明からナレーションの BGM を作れるようになりました。広告や動画のナレーションのような短い作品には全体に流す BGM を、ポッドキャストや毎日の報告にはオープニングとエンディングを作ります。音楽はインストゥルメンタルで、最初の言葉の前に始まり、最後の言葉のあとにフェードアウトします。",
          "エージェントコンピューターの ElevenLabs API キーで動きます。キーには ElevenLabs の有料プランと Music の権限が必要です。ElevenLabs は音楽1分あたり約0.15ドルを請求します。セルフサーブのプランでは、映画、テレビ、ラジオ、ゲームを除き、音楽を商用利用できます。",
          "音声は既定で ElevenLabs の最新の音声モデルを使うようになり、より自然に読み上げます。",
          "Kai が音声の下に音楽を重ねる手順を直しました。これまでは処理が止まったり、最後の言葉が音楽と一緒にフェードアウトしたりすることがありました。",
          "音声 Kai に新しい指示を反映するには、この更新のあと、タレントプールで音声 Kai を更新してください。",
        ],
      },
      "zh-CN": {
        title: "配音 Kai 可以生成背景音乐了",
        changes: [
          "配音 Kai 现在可以根据风格描述为旁白生成背景音乐：广告或视频旁白这样的短作品可以全程铺音乐，播客或简报则加上片头和片尾。音乐为纯音乐，在第一句话之前开始，在最后一句话之后淡出。",
          "它使用智能体电脑的 ElevenLabs API 密钥，该密钥需要 ElevenLabs 付费套餐和 Music 权限。ElevenLabs 按音乐时长计费，约每分钟 0.15 美元。在自助套餐下，音乐可用于商业用途，但电影、电视、广播和游戏除外。",
          "配音现在默认使用 ElevenLabs 最新的语音模型，朗读更自然。",
          "修正了 Kai 在语音下面叠加音乐的步骤：以前混音可能卡住，或者最后几句话会和音乐一起淡出。",
          "要让配音 Kai 用上新的指令，请在这次更新之后，到人才库对它点击“更新”。",
        ],
      },
    },
  },
  {
    version: "0.376.0",
    date: "2026-12-09",
    copy: {
      en: {
        title: "Agents look up who to ask instead of guessing",
        changes: [
          "When an agent hands part of a job to another agent, it now first looks up which agents you let it ask, and what each one does. Before, an agent that couldn't see that list sometimes asked an agent that doesn't exist and had to try again.",
          "The list shows only agents you can chat with yourself, by name and description. It shows no agent's instructions or settings.",
        ],
      },
      ja: {
        title: "エージェントが、依頼先を推測せずに調べるようになりました",
        changes: [
          "エージェントが仕事の一部を別のエージェントに任せるとき、まず依頼できるエージェントとそれぞれの役割を調べるようになりました。これまでは、その一覧を見られないエージェントが存在しないエージェントに依頼し、やり直すことがありました。",
          "一覧に出るのは、あなた自身がチャットできるエージェントだけで、名前と説明が表示されます。エージェントの指示や設定は表示されません。",
        ],
      },
      "zh-CN": {
        title: "智能体会先查找可委托的对象，而不是猜测",
        changes: [
          "智能体把部分工作交给另一个智能体时，现在会先查找你允许它委托的智能体以及各自的职责。以前，看不到这份名单的智能体有时会委托给不存在的智能体，然后不得不重试。",
          "名单只包含你自己可以对话的智能体，显示名称和说明，不显示任何智能体的指令或设置。",
        ],
      },
    },
  },
  {
    version: "0.375.0",
    date: "2026-12-08",
    copy: {
      en: {
        title: "Cloudflare for agents, and Landing Page Lea publishes on it",
        changes: [
          "The Cloudflare CLI can be installed on the agent computer (Settings → CLI, about 300 MB). Each agent that uses it connects its own Cloudflare API token on the \"Cloudflare\" card on its page.",
          "Landing Page Lea now uploads each change to your Cloudflare Worker as a version with its own preview link. Visitors keep seeing the live site until you approve that exact version, and Lea publishes it only after your yes. Rolling back and every address change, such as a custom domain, each need their own yes.",
        ],
      },
      ja: {
        title: "エージェントが Cloudflare を使えるようになり、ランディングページ Lea が Cloudflare で公開します",
        changes: [
          "エージェントコンピューターに Cloudflare CLI をインストールできるようになりました（設定 → CLI、約 300 MB）。使うエージェントごとに、ページの「Cloudflare」カードで専用の Cloudflare API トークンを接続します。",
          "ランディングページ Lea は、変更のたびにお客様の Cloudflare Worker へ版としてアップロードし、版ごとのプレビューリンクを渡します。その版を承認するまで訪問者には公開中のサイトが表示され、Lea はあなたの承認を得てから公開します。ロールバックや、カスタムドメインなどのアドレス変更には、それぞれ個別の承認が必要です。",
        ],
      },
      "zh-CN": {
        title: "智能体可以使用 Cloudflare，落地页 Lea 在 Cloudflare 上发布",
        changes: [
          "现在可以在智能体电脑上安装 Cloudflare CLI（设置 → CLI，约 300 MB）。每个使用它的智能体都在自己页面的「Cloudflare」卡片上连接自己的 Cloudflare API 令牌。",
          "落地页 Lea 现在会把每次修改作为一个版本上传到你的 Cloudflare Worker，每个版本都有自己的预览链接。在你批准这个版本之前，访客看到的仍是线上站点；Lea 只在你同意后才发布。回滚以及自定义域名等每一次地址变更，都需要单独同意。",
        ],
      },
    },
  },
  {
    version: "0.374.0",
    date: "2026-12-08",
    copy: {
      en: {
        title: "Clearer answers when Lark won't let an agent's bot into a document",
        changes: [
          "When Lark refuses a sheet, Base, document or Drive file to an agent's bot, the agent now tells you which of its Lark apps was refused (name and app ID) and that the fix is in the document's Share settings. Before, it often suggested asking an admin or Lark support.",
          "If another agent on the same agent computer uses a different Lark app with the same name, the agent says so. Each agent that connects to Lark gets its own app, and Lark names them after the person, so two can look identical in a share list. Give every entry with that name the access the agent needs.",
          "If you have signed in to Lark as yourself on that agent, it may offer to make the change as you instead. It asks first, and only offers this to you.",
        ],
      },
      ja: {
        title: "Lark がエージェントのボットにドキュメントを開かせないときの説明が分かりやすくなりました",
        changes: [
          "Lark がスプレッドシート、Base、ドキュメント、ドライブのファイルへのアクセスをエージェントのボットに拒否したとき、どの Lark アプリが拒否されたか（名前とアプリ ID）と、ドキュメントの共有設定で直せることを、エージェントが伝えるようになりました。これまでは、管理者や Lark サポートへの問い合わせを勧めることがよくありました。",
          "同じエージェントコンピューター上の別のエージェントが、同じ名前の別の Lark アプリを使っている場合は、そのことも伝えます。Lark に接続するエージェントはそれぞれ専用のアプリを持ち、Lark はアプリに人の名前を付けるため、共有一覧では 2 つが同じに見えることがあります。その名前のすべての項目に、エージェントに必要な権限を付けてください。",
          "そのエージェントにご自身の Lark アカウントでサインインしている場合は、代わりにあなたとして変更することを提案する場合があります。必ず先に確認し、あなた本人にだけ提案します。",
        ],
      },
      "zh-CN": {
        title: "Lark 拒绝智能体的机器人打开文档时，说明更清楚了",
        changes: [
          "当 Lark 拒绝智能体的机器人访问表格、多维表格、文档或云空间文件时，智能体现在会告诉你被拒绝的是它的哪个 Lark 应用（名称和应用 ID），并说明要在文档的分享设置里解决。以前，它常常建议去找管理员或 Lark 客服。",
          "如果同一台智能体电脑上的另一个智能体使用的是同名的另一个 Lark 应用，智能体也会说明。每个连接 Lark 的智能体都有自己的应用，而 Lark 会用人名给应用命名，所以在分享列表里两个应用可能看起来一模一样。请给所有同名的条目都加上智能体需要的权限。",
          "如果你在该智能体上用自己的 Lark 账号登录过，它可能会提议改用你的身份来修改。它会先征求同意，而且只向你本人提议。",
        ],
      },
    },
  },
  {
    version: "0.373.0",
    date: "2026-12-08",
    copy: {
      en: {
        title: "Lark replies recover from a dropped connection",
        changes: [
          "When a reply on Lark is cut off by a temporary error, such as the connection to the AI model dropping partway, the agent now tries once more by itself. The card says it is trying again, and the full answer follows. The second try uses the next AI model in the same family. Before, the card ended with an error and you had to send the message again.",
          "If the second try also fails, the card shows the error. A dropped connection now reads as a plain sentence in your language on every chat channel, instead of \"Error: terminated\".",
        ],
      },
      ja: {
        title: "Lark の返信が、接続切れのあと自動でやり直されます",
        changes: [
          "Lark での返信が一時的なエラー（AI モデルとの接続が途中で切れた場合など）で中断したとき、エージェントが自動でもう一度だけ実行するようになりました。カードには、もう一度実行していることが表示され、そのあとに回答が届きます。2 回目は、同じ系列の次の AI モデルで実行します。これまでは、カードがエラーで終わり、メッセージを送り直す必要がありました。",
          "2 回目も失敗した場合は、カードにエラーが表示されます。接続切れのエラーは、すべてのチャットチャンネルで「Error: terminated」ではなく、お使いの言語の分かりやすい文章で表示されるようになりました。",
        ],
      },
      "zh-CN": {
        title: "Lark 回复在连接中断后会自动重试",
        changes: [
          "在 Lark 上回复时，如果因临时错误（例如与 AI 模型的连接中途断开）而中断，智能体现在会自动再执行一次。卡片会显示正在重试，随后送达完整的回答。第二次会使用同一系列中的下一个 AI 模型。以前，卡片会以错误结束，需要重新发送消息。",
          "如果第二次也失败，卡片会显示错误。连接中断的错误现在在所有聊天渠道中都会以你所用语言的通俗句子显示，而不是“Error: terminated”。",
        ],
      },
    },
  },
  {
    version: "0.372.0",
    date: "2026-12-08",
    copy: {
      en: {
        title: "A clear message when a command's folder is missing",
        changes: [
          "When an agent starts a command in a folder that does not exist yet, or gives a file as the folder, the command now stops at once and tells the agent what is wrong and how to make the folder first. Before, the agent got a confusing message that looked like a fault in the agent computer.",
          "A Claude Code or Codex run that cannot start for this reason is no longer tried a second time. Agent OS does not create a missing folder for the agent, so a mistyped folder name never becomes a new folder by mistake.",
        ],
      },
      ja: {
        title: "コマンドのフォルダーがないときに、分かりやすいメッセージ",
        changes: [
          "エージェントがまだ存在しないフォルダーでコマンドを始めようとしたとき、またはフォルダーとしてファイルを指定したときは、コマンドがすぐに止まり、何が問題か、先にフォルダーをどう作ればよいかをエージェントに伝えるようになりました。これまでは、エージェントコンピューターの不具合のように見える分かりにくいメッセージが返っていました。",
          "この理由で始められない Claude Code や Codex の実行を、もう一度試すことはなくなりました。Agent OS がエージェントの代わりに、存在しないフォルダーを作ることはないため、打ち間違えたフォルダー名で新しいフォルダーが誤って作られることはありません。",
        ],
      },
      "zh-CN": {
        title: "命令的文件夹不存在时，给出清楚的提示",
        changes: [
          "当智能体要在一个尚不存在的文件夹中启动命令，或把文件指定为文件夹时，命令现在会立即停止，并告诉智能体问题所在，以及如何先创建该文件夹。以前，智能体收到的是一条令人困惑的消息，看起来像是智能体电脑出了故障。",
          "因此无法启动的 Claude Code 或 Codex 运行不会再被重试一次。Agent OS 不会替智能体创建不存在的文件夹，因此打错的文件夹名不会被误建成新文件夹。",
        ],
      },
    },
  },
  {
    version: "0.371.0",
    date: "2026-12-08",
    copy: {
      en: { title: "Landing-page review and launch", changes: ["Landing Page Lea’s new skill checks who can open the preview, which revision you reviewed and whether the existing blog addresses still work."] },
      ja: { title: "ランディングページの確認と公開", changes: ["ランディングページ Lea の新しいスキルで、プレビューを閲覧できる人、レビュー対象の版、既存ブログの URL が引き続き開くかを確認できます。"] },
      "zh-CN": { title: "落地页审核与上线", changes: ["落地页 Lea 的新技能会核对谁能查看预览、你审核的是哪个版本，以及既有博客网址是否仍可访问。"] },
    },
  },
  {
    version: "0.370.0",
    date: "2026-12-07",
    copy: {
      en: {
        title: "The agent's browser can be shown beside a chat in the cloud",
        changes: [
          "The agent computer can now show an agent's browser in the Browser tab beside a chat in Agent OS Cloud, for the people who can open that chat. You can click and type in the page while the agent works, and the agent is told when you did.",
          "Looking at the tab keeps nothing running: the agent computer still goes to sleep when it is idle. Using the page keeps it awake for ten minutes after your last click or key, so a sign-in you are in the middle of is not lost.",
          "Agents take a screenshot of their browser only when you ask for one, no longer after every step. When a step needs you, they say in their reply what to do in the Browser tab and wait for your message.",
          "The agent's browser now draws at double pixel density in the cloud too, as on the Mac, so the Browser tab is sharp on a high-resolution screen. The screenshots agents take are the same size as before.",
          "In a chat app such as Slack or Lark, an agent that browsed can put an Open the browser button under its reply. It opens the agent's browser live in Agent OS, as it is in that conversation, for members who may use the agent. Visitors on a public address never get it.",
        ],
      },
      ja: {
        title: "クラウドでも、チャットの横にエージェントのブラウザを表示",
        changes: [
          "Agent OS Cloud で、チャットの横の「ブラウザ」タブにエージェントのブラウザを表示できるようになりました。表示されるのは、そのチャットを開ける人だけです。エージェントが作業している間もページでクリックや入力ができ、あなたが操作したことはエージェントに伝わります。",
          "タブを見ているだけでは何も動き続けません。使われていないエージェントコンピューターは、これまでどおりスリープします。ページを操作すると、最後のクリックや入力から 10 分間は起動したままになるため、途中のサインインが失われることはありません。",
          "エージェントがブラウザのスクリーンショットを撮るのは、頼まれたときだけになりました。操作のたびには撮りません。あなたの手が必要な手順では、「ブラウザ」タブで何をすればよいかを返信で伝え、あなたのメッセージを待ちます。",
          "Mac と同じく、クラウドでもエージェントのブラウザが 2 倍の画素密度で描画されるようになり、高解像度の画面でも「ブラウザ」タブがくっきり表示されます。エージェントが撮るスクリーンショットのサイズは変わりません。",
          "Slack や Lark などのチャットアプリでは、ブラウザを使ったエージェントが返信の下に「ブラウザを開く」ボタンを付けられるようになりました。その会話でのエージェントのブラウザを Agent OS でライブで開きます。開けるのは、そのエージェントを使えるメンバーだけです。公開アドレスから話しかける訪問者には付きません。",
        ],
      },
      "zh-CN": {
        title: "在云端也能在对话旁显示智能体的浏览器",
        changes: [
          "在 Agent OS Cloud 中，智能体电脑现在可以在对话旁的“浏览器”标签页中显示智能体的浏览器，仅对能打开该对话的人显示。智能体工作时你也可以在页面中点击和输入，智能体会知道你操作过。",
          "只是查看标签页不会让任何东西持续运行：空闲的智能体电脑仍会照常休眠。在页面中操作后，智能体电脑会在你最后一次点击或输入后保持唤醒 10 分钟，这样进行到一半的登录不会丢失。",
          "智能体只在你要求时才为浏览器截图，不再每一步都截图。需要你动手的步骤，它会在回复中说明要在“浏览器”标签页中做什么，并等待你的消息。",
          "与 Mac 一样，云端智能体的浏览器现在也以双倍像素密度绘制，因此在高分辨率屏幕上，“浏览器”标签页也很清晰。智能体拍摄的截图尺寸不变。",
          "在 Slack 或 Lark 等聊天应用中，使用过浏览器的智能体可以在回复下方加一个“打开浏览器”按钮，在 Agent OS 中实时打开智能体在那个对话中的浏览器，仅限可以使用该智能体的成员。通过公开地址对话的访客不会收到这个按钮。",
        ],
      },
    },
  },
  {
    version: "0.369.0",
    date: "2026-12-07",
    copy: {
      en: {
        title: "One LINE reply when a customer writes again quickly",
        changes: [
          "When a customer sends another message while the agent is still answering on LINE, the agent no longer sends two answers together. It drops what it had written and sends one reply that answers both messages. In a LINE group this works for a member's own follow-up mention; another member's mention still gets its own reply.",
          "When a customer writes again a few seconds after a reply went out, the agent is told so, and adds what is new instead of repeating its last reply.",
        ],
      },
      ja: {
        title: "LINE でお客様が続けてメッセージを送っても、返信は 1 通になりました",
        changes: [
          "エージェントが LINE で回答している途中にお客様が次のメッセージを送った場合、2 つの回答をまとめて送らなくなりました。書きかけの回答を破棄し、両方のメッセージに答える返信を 1 通だけ送ります。LINE グループでは、同じメンバーが続けてメンションした場合に同じように動きます。別のメンバーのメンションには、これまでどおり個別に返信します。",
          "返信を送った数秒後にお客様が次のメッセージを送った場合、エージェントはそのことを把握し、前の返信を繰り返さずに新しい内容だけを答えます。",
        ],
      },
      "zh-CN": {
        title: "客人在 LINE 上连续发消息时，只回复一条",
        changes: [
          "智能体在 LINE 上回答时，如果客人又发来一条消息，智能体不再把两个回答一起发出。它会丢弃已写好的内容，只发一条同时回答两条消息的回复。在 LINE 群组中，同一成员连续 @ 智能体时也是如此；其他成员的 @ 仍会分别得到回复。",
          "如果客人在回复发出几秒后又发来消息，智能体会知道这一点，只补充新的内容，不再重复上一条回复。",
        ],
      },
    },
  },
  {
    version: "0.368.0",
    date: "2026-12-07",
    copy: {
      en: {
        title: "A LINE customer no longer sees an error message when the agent fails",
        changes: [
          "On a LINE account open to anyone, and in LINE groups, a reply that fails is no longer sent to the customer as an error message. The agent sends nothing, drops the unfinished answer and tries once more, this time on another AI model.",
          "If the second try fails too, the customer still gets nothing, and a note saying the message is unanswered is saved in that chat. To have your team told, give an agent a task that checks the LINE agent's chats every half hour and posts each note to your Lark group.",
          "Customers on these accounts no longer see a line saying the AI model was busy and another one took over.",
        ],
      },
      ja: {
        title: "エージェントが返信に失敗しても、LINE のお客様にエラーメッセージが届かなくなりました",
        changes: [
          "誰でもトークできる LINE アカウントと LINE グループでは、返信に失敗してもエラーメッセージをお客様に送らなくなりました。エージェントは何も送らず、途中までの回答を破棄して、別の AI モデルでもう一度試します。",
          "2 回目も失敗した場合も、お客様には何も送りません。そのトークには、このメッセージが未回答であることを示すメモが保存されます。チームに知らせるには、LINE エージェントのトークを 30 分ごとに確認し、メモを Lark グループに投稿するタスクをエージェントに設定してください。",
          "これらのアカウントでは、AI モデルが混み合っていて別のモデルに切り替えた、という一文がお客様に表示されなくなりました。",
        ],
      },
      "zh-CN": {
        title: "智能体回复失败时，LINE 客人不会再收到错误信息",
        changes: [
          "在对所有人开放的 LINE 账号和 LINE 群组中，回复失败时不再把错误信息发给客人。智能体不发送任何内容，丢弃未完成的回答，并换用另一个 AI 模型再试一次。",
          "如果第二次仍然失败，客人仍然不会收到任何内容，该对话中会保存一条备注，说明这条消息尚未回复。如需通知团队，请给一个智能体设置任务：每 30 分钟检查一次 LINE 智能体的对话，并把这些备注发到你的 Lark 群组。",
          "在这些账号中，客人不会再看到“AI 模型繁忙，已切换到其他模型”这句话。",
        ],
      },
    },
  },
  {
    version: "0.366.0",
    date: "2026-12-06",
    copy: {
      en: {
        title: "The agent computer's folder and account carry the Agent OS name",
        changes: [
          "The agent computer's user account is now called agentos, which is what you see in the terminal and in a command's output. Its files and permissions are unchanged.",
          "With the next Mac app update, the agent computer's folder on the Mac becomes /home/agentos. Chats, coding sessions and tools that named the previous folder keep working, and Claude Code chats carry on in the same session.",
        ],
      },
      ja: {
        title: "エージェントコンピューターのフォルダとアカウントに Agent OS の名前",
        changes: [
          "エージェントコンピューターのユーザーアカウント名が agentos になりました。ターミナルやコマンドの出力に表示される名前です。ファイルと権限はそのままです。",
          "次の Mac アプリのアップデートで、Mac のエージェントコンピューターのフォルダが /home/agentos になります。以前のフォルダを指していたチャット、コーディングセッション、ツールはそのまま動き、Claude Code のチャットも同じセッションで続きます。",
        ],
      },
      "zh-CN": {
        title: "智能体电脑的文件夹和账户使用 Agent OS 的名称",
        changes: [
          "智能体电脑的用户账户现在名为 agentos，也就是终端和命令输出中显示的名称。文件和权限保持不变。",
          "下一次 Mac 应用更新后，Mac 上智能体电脑的文件夹将变为 /home/agentos。引用旧文件夹的聊天、编程会话和工具仍可正常使用，Claude Code 聊天也会在同一会话中继续。",
        ],
      },
    },
  },
  {
    version: "0.365.0",
    date: "2026-12-06",
    copy: {
      en: {
        title: "Coding chats list only the repositories and pull requests they worked on",
        changes: [
          "In the chat list, a Claude Code or Codex chat could show a repository or pull request it never touched, such as an example address the coding tool came across while researching. The chips now come from your messages and the agent's replies only, not from the coding tool's own output, so they show the repository you chose and the pull requests the agent reported.",
        ],
      },
      ja: {
        title: "コーディングのチャットに、作業したリポジトリとプルリクエストだけを表示",
        changes: [
          "チャット一覧で、Claude Code や Codex のチャットに、触れていないリポジトリやプルリクエストが表示されることがありました。たとえば、コーディングツールが調べものの途中で見かけた例のアドレスです。表示はあなたのメッセージとエージェントの返信だけから読み取るようになり、コーディングツール自身の出力からは読まなくなりました。選んだリポジトリと、エージェントが報告したプルリクエストが表示されます。",
        ],
      },
      "zh-CN": {
        title: "编程聊天只显示实际处理过的仓库和拉取请求",
        changes: [
          "在聊天列表中，Claude Code 或 Codex 的聊天有时会显示从未处理过的仓库或拉取请求，例如编程工具在调研时看到的示例地址。现在这些标签只从你的消息和智能体的回复中读取，不再从编程工具自己的输出中读取，因此显示的是你选择的仓库和智能体报告的拉取请求。",
        ],
      },
    },
  },
  {
    version: "0.364.0",
    date: "2026-12-06",
    copy: {
      en: {
        title: "Google Workspace agents walk you through setting up a Google Cloud project",
        changes: [
          "Google Workspace Sam, and any other agent that uses Google Workspace, can now walk you through setting up your agent computer's own Google Cloud project in chat, one step per message: creating the project, turning on the Google Workspace APIs, setting up the sign-in screen and creating the OAuth client. You do each step in Google Cloud yourself. The agent tells you what to open and what to press, and reads a screenshot when your screen looks different. The Client ID and Client secret go into the connect card, never into a chat message.",
          "In the Mac app, where Google Workspace signs in only through your own Google Cloud project, the agent starts this walkthrough when no project is saved yet. In the cloud, where one click signs in without one, it shows the connect card as before and walks you through a project of your own only when you ask for one.",
          "When a project is already saved and you ask for another one, the agent tells you where it is added: Settings → Keychain → Google Cloud projects → Add project. Then you choose it on the agent's card.",
          "Sam's own instructions for this arrive with its version 1.7.0: update Sam in the Talent pool.",
        ],
      },
      ja: {
        title: "Google Workspace のエージェントが Google Cloud プロジェクトの設定を案内",
        changes: [
          "Google Workspace Sam をはじめ、Google Workspace を使うエージェントが、エージェントコンピューター自身の Google Cloud プロジェクトの設定を、チャットで 1 メッセージに 1 ステップずつ案内できるようになりました。プロジェクトの作成、Google Workspace の API の有効化、サインイン画面の設定、OAuth クライアントの作成までを扱います。Google Cloud での操作はご自身で行います。エージェントは開くページと押すボタンを伝え、画面が違って見えるときはスクリーンショットを見て案内します。クライアント ID とクライアントシークレットは接続カードに入力し、チャットのメッセージには書きません。",
          "Google Workspace がご自身の Google Cloud プロジェクトを通してだけサインインする Mac アプリでは、プロジェクトがまだ保存されていないときに、エージェントがこの案内を始めます。プロジェクトがなくても 1 クリックでサインインできるクラウドでは、これまでどおり接続カードを表示し、ご自身のプロジェクトの設定は頼まれたときにだけ案内します。",
          "プロジェクトが保存済みのときに別のプロジェクトを頼むと、追加する場所を案内します。「設定 → キーチェーン → Google Cloud プロジェクト → プロジェクトを追加」で追加し、エージェントのカードでそのプロジェクトを選びます。",
          "この案内のための Sam 自身の指示は、バージョン 1.7.0 で届きます。タレントプールで Sam を更新してください。",
        ],
      },
      "zh-CN": {
        title: "使用 Google Workspace 的智能体可以引导你设置 Google Cloud 项目",
        changes: [
          "Google Workspace Sam 以及其他使用 Google Workspace 的智能体，现在可以在聊天中引导你设置智能体电脑自己的 Google Cloud 项目，每条消息一个步骤：创建项目、启用 Google Workspace 的各个 API、设置登录界面、创建 OAuth 客户端。Google Cloud 里的每一步由你自己完成。智能体会告诉你打开哪里、按哪个按钮，你的画面不一样时会查看你发来的截图。客户端 ID 和客户端密钥填写在连接卡片里，不写在聊天消息中。",
          "在 Mac 应用中，Google Workspace 只能通过你自己的 Google Cloud 项目登录，因此还没有保存项目时，智能体会开始这段引导。在云端，没有项目也能一键登录，智能体会像以前一样显示连接卡片，只有在你提出要求时才引导你设置自己的项目。",
          "已经保存了项目而你想再加一个时，智能体会告诉你在哪里添加：“设置 → 钥匙串 → Google Cloud 项目 → 添加项目”。之后在智能体的卡片上选择它。",
          "Sam 自己的相应指示随版本 1.7.0 提供：请在人才库中更新 Sam。",
        ],
      },
    },
  },
  {
    version: "0.363.0",
    date: "2026-12-06",
    copy: {
      en: {
        title: "Replies no longer wait for memory the agent computer isn't really using",
        changes: [
          "While one agent was working, a message to another agent could wait until that work ended, with a line saying it was queued behind other runs, even when the agent computer had memory to spare. The memory check counted files kept in memory for quicker reading, which the agent computer gives back as soon as anything needs the room, so after a while memory looked nearly full. It now counts only what programs are using, so replies from different agents, and the commands they run, go ahead side by side again. When memory really is short, new work still waits as before.",
        ],
      },
      ja: {
        title: "エージェントコンピューターが実際には使っていないメモリーのために、返信が待たされないように",
        changes: [
          "あるエージェントが作業しているあいだ、別のエージェントへのメッセージが、他の実行を待っているという表示のまま、その作業が終わるまで待たされることがありました。エージェントコンピューターのメモリーに余裕があるときでもです。メモリーの確認が、すばやく読めるようにメモリーに置いてあるファイルまで数えていたためです。このファイルは、ほかで場所が必要になればすぐに空けられるものですが、しばらく使うとメモリーがほぼいっぱいに見えていました。今後はプログラムが実際に使っている分だけを数えるので、別々のエージェントの返信や、それぞれが実行するコマンドが、また同時に進むようになります。メモリーが本当に足りないときは、これまでどおり新しい作業を待たせます。",
        ],
      },
      "zh-CN": {
        title: "回复不再因智能体电脑实际上并未使用的内存而等待",
        changes: [
          "当一个智能体正在工作时，发给另一个智能体的消息可能会一直显示正在等待其他运行，直到那项工作结束，即使智能体电脑的内存还很充裕。原因是内存检查把为加快读取而放在内存里的文件也算了进去；这些文件在别处需要空间时会立刻让出，但用上一段时间后，内存看起来就几乎满了。现在只计算程序实际使用的内存，因此不同智能体的回复以及它们运行的命令又能同时进行。内存确实不足时，新的工作仍会像以前一样等待。",
        ],
      },
    },
  },
  {
    version: "0.362.0",
    date: "2026-12-05",
    copy: {
      en: {
        title: "Mac app: a dev server that is still there after the coding run, and pages checked from screenshots",
        changes: [
          "In a folder you selected on your Mac, Claude Code and Codex agents now have the project's dev server started on the Mac so that it keeps running after the coding run ends. It shows in the Browser tab's list of running servers like any other, and Stop ends it. Before, a server Codex started could end with its command, or come back each time it was stopped. Codex still asks for its usual approval before such a server can run, and when that is refused the agent tells you, instead of starting the server some other way.",
          "When the project already has Playwright or another headless browser installed, the coding run now also checks how a page looks from screenshots it takes and looks at, and reports that apart from its checks of the HTML. Nothing is installed or downloaded for this. The agent still shows you the page itself afterwards.",
        ],
      },
      ja: {
        title: "Mac アプリ：コーディングの実行が終わっても動き続ける開発サーバーと、スクリーンショットでのページ確認",
        changes: [
          "Mac で選択したフォルダーでは、Claude Code や Codex のエージェントが、コーディングの実行が終わった後も動き続ける形で、プロジェクトの開発サーバーを Mac 上で起動させるようになりました。ほかのサーバーと同じように、ブラウザタブの実行中のサーバー一覧に表示され、「停止」で止められます。これまでは、Codex が起動したサーバーがコマンドと一緒に終了したり、止めるたびに再び起動したりすることがありました。そうしたサーバーを動かす前に Codex がいつもの承認を求めるのは変わりません。承認されなかったときは、別の方法でサーバーを起動しようとはせず、エージェントがそのことをお伝えします。",
          "プロジェクトに Playwright などのヘッドレスブラウザがすでにインストールされているときは、コーディングの実行が、スクリーンショットを撮って実際に見ることでページの見た目も確認し、HTML の確認とは分けて報告するようになりました。このために何かをインストールしたりダウンロードしたりすることはありません。その後、エージェントがページそのものをお見せするのは、これまでどおりです。",
        ],
      },
      "zh-CN": {
        title: "Mac 应用：编码运行结束后仍在运行的开发服务器，以及通过截图检查页面",
        changes: [
          "在你于 Mac 上选择的文件夹中，Claude Code 和 Codex 智能体现在会让项目的开发服务器在 Mac 上以运行结束后仍继续运行的方式启动。它和其他服务器一样显示在浏览器标签页的运行中服务器列表里，并且可以用“停止”结束。以前，Codex 启动的服务器可能随命令一起结束，或者每次停止后又被重新启动。在这样的服务器运行之前，Codex 仍会照常请求批准；如果被拒绝，智能体会告诉你，而不会换别的方式启动服务器。",
          "当项目里已经装有 Playwright 或其他无头浏览器时，编码运行现在还会通过截图并亲自查看来检查页面的外观，并与对 HTML 的检查分开汇报。为此不会安装或下载任何东西。之后智能体仍会像以前一样把页面本身展示给你。",
        ],
      },
    },
  },
  {
    version: "0.361.0",
    date: "2026-12-05",
    copy: {
      en: {
        title: "Mac app: coding runs can start in a git worktree of your folder",
        changes: [
          "In the Mac app, Claude Code and Codex agents can now start their runs in a git worktree of a folder you selected for them, named by the worktree's folder name. Each worktree keeps its own coding sessions, and nothing starts if the Mac can't find exactly one worktree of that folder with that name. This needs the newest Agent OS app for Mac.",
        ],
      },
      ja: {
        title: "Mac アプリ：コーディングの実行を、フォルダーの Git 作業ツリーで始められるように",
        changes: [
          "Mac アプリで、Claude Code や Codex のエージェントが、あなたが選択したフォルダーの Git 作業ツリーで実行を始められるようになりました。作業ツリーはフォルダー名で指定します。作業ツリーごとにコーディングのセッションは別になり、そのフォルダーにその名前の作業ツリーがちょうど 1 つ見つからない場合は何も始まりません。最新の Mac 版 Agent OS アプリが必要です。",
        ],
      },
      "zh-CN": {
        title: "Mac 应用：编码运行可以在你文件夹的 Git 工作树中开始",
        changes: [
          "在 Mac 应用中，Claude Code 和 Codex 智能体现在可以在你为它们选择的文件夹的 Git 工作树中开始运行，工作树按其文件夹名称指定。每个工作树有各自的编码会话；如果 Mac 上找不到该文件夹下恰好一个同名工作树，则不会开始任何运行。需要最新的 Mac 版 Agent OS 应用。",
        ],
      },
    },
  },
  {
    version: "0.360.0",
    date: "2026-12-05",
    copy: {
      en: {
        title: "Agents call a Project's charts and progress views dashboards",
        changes: [
          "Agents now say \"dashboard\" for the live views they build in a Project, the name the Project's Dashboards tab uses, instead of \"widget\".",
        ],
      },
      ja: {
        title: "エージェントが、プロジェクトのチャートや進捗表示を「ダッシュボード」と呼ぶように",
        changes: [
          "エージェントは、プロジェクトに作るライブ表示を「ウィジェット」ではなく、プロジェクトの「ダッシュボード」タブと同じ「ダッシュボード」と呼ぶようになりました。",
        ],
      },
      "zh-CN": {
        title: "智能体把项目中的图表和进度视图称为“仪表盘”",
        changes: [
          "智能体现在把它们在项目中构建的实时视图称为“仪表盘”，与项目的“仪表盘”标签页一致，不再称为“小组件”。",
        ],
      },
    },
  },
  {
    version: "0.359.0",
    date: "2026-12-04",
    copy: {
      en: {
        title: "Google agents say \"Google Cloud project\", the name on the card and in Keychain",
        changes: [
          "Google Analytics & Search Console Ana and Google Ads Max now call the agent computer's saved Google sign-in its Google Cloud project, the name the connection card and Settings → Keychain use, instead of a \"Google app\". Their setup walkthroughs say the same, and Google's own screens are still quoted as they are.",
        ],
      },
      ja: {
        title: "Google のエージェントが、カードやキーチェーンと同じ「Google Cloud プロジェクト」と呼ぶように",
        changes: [
          "Google アナリティクス & Search Console Ana と Google 広告 Max は、エージェントコンピューターに保存した Google のサインイン設定を「Google アプリ」ではなく、接続カードや「設定 → キーチェーン」と同じ「Google Cloud プロジェクト」と呼ぶようになりました。設定の案内も同じ呼び方になり、Google の画面の文言はそのまま引用します。",
        ],
      },
      "zh-CN": {
        title: "Google 智能体改称“Google Cloud 项目”，与卡片和钥匙串一致",
        changes: [
          "Google Analytics 与 Search Console Ana 和 Google Ads Max 现在把智能体电脑保存的 Google 登录设置称为“Google Cloud 项目”，与连接卡片和“设置 → 钥匙串”一致，不再称为“Google 应用”。设置引导也使用同样的名称，Google 页面上的文字仍按原样引用。",
        ],
      },
    },
  },
  {
    version: "0.358.0",
    date: "2026-12-04",
    copy: {
      en: {
        title: "Claude Code Cody says at once when the Anthropic key isn't a key",
        changes: [
          "With API key turned on in Claude Code Cody's model picker, a value in Settings → Keychain that is not an Anthropic API key (those start with sk-ant-) now stops the message at once with a message saying so, instead of leaving Claude Code waiting for minutes before it fails.",
          "The Claude Code card says when that value isn't an Anthropic API key.",
        ],
      },
      ja: {
        title: "Anthropic キーが正しくないとき、Claude Code Cody がすぐに知らせるように",
        changes: [
          "Claude Code Cody のモデル選択で「API キー」をオンにしたとき、「設定 → キーチェーン」の値が Anthropic API キー（sk-ant- で始まるもの）でなければ、Claude Code が何分も待ってから失敗するのではなく、すぐにその旨を伝えて止まるようになりました。",
          "その値が Anthropic API キーでない場合は、Claude Code カードにも表示されます。",
        ],
      },
      "zh-CN": {
        title: "Anthropic 密钥不正确时，Claude Code Cody 会立即说明",
        changes: [
          "在 Claude Code Cody 的模型选择器中打开“API 密钥”时，如果“设置 → 钥匙串”中的值不是 Anthropic API 密钥（以 sk-ant- 开头），现在会立即停止并说明原因，而不是让 Claude Code 等待几分钟后才失败。",
          "如果该值不是 Anthropic API 密钥，Claude Code 卡片上也会显示。",
        ],
      },
    },
  },
  {
    version: "0.357.0",
    date: "2026-12-04",
    copy: {
      en: {
        title: "Google Analytics & Search Console Ana and Google Ads Max check the APIs before you sign in",
        changes: [
          "When several Google apps are saved, Ana and Max ask you to choose the app on the card, where the API link opens the selected project.",
          "When the agent computer already has its Google app, Ana and Max now give you the link that turns their APIs on in that app's Google Cloud project, together with the sign-in card. An app first made for another agent usually has them off, and before, the agent went straight to the sign-in.",
        ],
      },
      ja: {
        title: "Google アナリティクス & Search Console Ana と Google 広告 Max が、サインイン前に API を確認",
        changes: [
          "Google アプリが複数ある場合、Ana と Max はカードで使うアプリを選ぶように案内します。API のリンクは選んだプロジェクトを開きます。",
          "エージェントコンピューターにすでに Google アプリがある場合、Ana と Max は、そのアプリの Google Cloud プロジェクトで必要な API を有効にするリンクを、サインインのカードと一緒に案内するようになりました。別のエージェント用に作ったアプリではたいてい無効のままで、これまではすぐにサインインへ進んでいました。",
        ],
      },
      "zh-CN": {
        title: "Google Analytics 和 Search Console Ana 与 Google Ads Max 会在登录前检查 API",
        changes: [
          "保存了多个 Google 应用时，Ana 和 Max 会提示你在卡片上选择应用，API 链接会打开所选项目。",
          "当智能体电脑已有自己的 Google 应用时，Ana 和 Max 现在会在显示登录卡片的同时，给出在该应用的 Google Cloud 项目中启用所需 API 的链接。为其他智能体创建的应用通常尚未启用这些 API，以前智能体会直接进入登录。",
        ],
      },
    },
  },
  {
    version: "0.355.0",
    date: "2026-12-04",
    copy: {
      en: {
        title: "Claude Code Cody shows your Claude plan usage again",
        changes: [
          "Usage and version in Claude Code Cody's model picker beside Send now shows how much of the Claude plan's limits is used and when they reset, instead of \"Plan usage is unavailable.\" Each check reads the current figure.",
        ],
      },
      ja: {
        title: "Claude Code Cody に Claude プランの使用量が再び表示されるように",
        changes: [
          "Claude Code Cody の送信ボタン横のモデル選択にある「使用量とバージョン」に、「プランの使用量を取得できません。」ではなく、Claude プランの上限をどれだけ使ったかと、リセットされる時刻が表示されるようになりました。確認のたびに最新の値を読み込みます。",
        ],
      },
      "zh-CN": {
        title: "Claude Code Cody 重新显示 Claude 套餐用量",
        changes: [
          "Claude Code Cody 发送按钮旁模型选择器中的“用量和版本”现在会显示 Claude 套餐的额度已用多少以及何时重置，而不再显示“暂时无法获取套餐用量。”每次查看都会读取最新数值。",
        ],
      },
    },
  },
  {
    version: "0.354.0",
    date: "2026-12-04",
    copy: {
      en: {
        title: "Claude Code Cody can run a message on your Anthropic API key",
        changes: [
          "Turn on API key in Claude Code Cody's model picker beside Send, and the Claude Code runs for that message use the Anthropic API key in Settings → Keychain, billed to that key. With it off, Cody uses the Claude plan as before; the key is never used just because no plan is connected.",
          "It works in a chat that works in a folder on your Mac too: the Mac's Claude Code runs on the key for that message.",
          "The key stays on the agent computer: Cody's commands never receive it. If the key is set to By approval, only the agents you approve can use it, and a change there applies to the next request.",
        ],
      },
      ja: {
        title: "Claude Code Cody がメッセージごとに Anthropic の API キーで動けるように",
        changes: [
          "Claude Code Cody の送信ボタン横のモデル選択で「API キー」をオンにすると、そのメッセージの Claude Code は「設定 → キーチェーン」の Anthropic API キーで実行され、料金はそのキーに請求されます。オフのときはこれまでどおり Claude プランで動きます。プランが接続されていないからといって、キーが代わりに使われることはありません。",
          "Mac のフォルダで作業するチャットでも使えます。そのメッセージでは Mac の Claude Code がキーで動きます。",
          "キーはエージェントコンピューターの中にとどまり、Cody のコマンドに渡されることはありません。キーが「承認制」の場合は、承認したエージェントだけが使えます。そこでの変更は次のリクエストから反映されます。",
        ],
      },
      "zh-CN": {
        title: "Claude Code Cody 可以按消息使用你的 Anthropic API 密钥运行",
        changes: [
          "在 Claude Code Cody 发送按钮旁的模型选择器中打开“API 密钥”，这条消息的 Claude Code 运行就会使用“设置 → 钥匙串”中的 Anthropic API 密钥，费用计入该密钥。关闭时，Cody 仍和以前一样使用 Claude 套餐；不会因为没有连接套餐就改用密钥。",
          "在 Mac 上某个文件夹里工作的聊天中也可以使用：这条消息里，Mac 上的 Claude Code 会使用该密钥运行。",
          "密钥始终留在智能体电脑上，Cody 的命令永远拿不到它。如果该密钥设为“需批准”，只有你批准的智能体才能使用，那里的更改会从下一次请求起生效。",
        ],
      },
    },
  },
  {
    version: "0.353.0",
    date: "2026-12-04",
    copy: {
      en: {
        title: "A dev server on your Mac shows on the chat that started it",
        changes: [
          "In the Agent OS app on a Mac, a dev server that a coding run started in a folder on your Mac is now marked in the chat list on the chat that started it. This needs the newest Agent OS app, and counts for servers started after the update.",
        ],
      },
      ja: {
        title: "Mac 上の開発サーバーを、起動したチャットに表示",
        changes: [
          "Mac の Agent OS アプリでは、コーディングの実行が Mac 上のフォルダーで起動した開発サーバーが、チャット一覧でそれを起動したチャットに表示されるようになりました。最新の Agent OS アプリが必要で、アップデート後に起動したサーバーが対象です。",
        ],
      },
      "zh-CN": {
        title: "你 Mac 上的开发服务器显示在启动它的对话上",
        changes: [
          "在 Mac 上的 Agent OS 应用中，编码运行在你 Mac 上的文件夹里启动的开发服务器，现在会在对话列表中标在启动它的对话上。这需要最新的 Agent OS 应用，并且只适用于更新之后启动的服务器。",
        ],
      },
    },
  },
  {
    version: "0.352.0",
    date: "2026-12-04",
    copy: {
      en: {
        title: "New in the Talent pool: Google Analytics and Search Console Ana",
        changes: [
          "Google Analytics and Search Console Ana reads your website's Google Analytics and Search Console as the Google account you connect: traffic and where it comes from, what visitors do, the searches that find your site, and whether Google has indexed a page. It changes nothing in either.",
          "It signs in through your agent computer's own Google app. When there isn't one yet, Ana walks you through making it in chat, one step at a time, and then shows the card to connect.",
        ],
      },
      ja: {
        title: "タレントプールに Google アナリティクス・Search Console Ana が登場",
        changes: [
          "Google アナリティクス・Search Console Ana は、接続した Google アカウントとして、ウェブサイトの Google アナリティクスと Search Console を読み取ります。トラフィックとその流入元、訪問者の行動、サイトが見つかる検索語句、Google がページをインデックスしたかどうか。どちらも一切変更しません。",
          "エージェントコンピューター自身の Google アプリでサインインします。まだない場合は、Ana がチャットで作り方を 1 ステップずつ案内し、最後に接続カードを表示します。",
        ],
      },
      "zh-CN": {
        title: "人才库新增 Google Analytics 和 Search Console Ana",
        changes: [
          "Google Analytics 和 Search Console Ana 以你连接的 Google 账号身份读取网站的 Google Analytics 和 Search Console：流量及其来源、访问者的行为、找到你网站的搜索词，以及 Google 是否已将某个页面编入索引。不更改其中任何内容。",
          "它通过智能体电脑自己的 Google 应用登录。还没有时，Ana 会在聊天中一步步引导你创建，然后显示连接卡片。",
        ],
      },
    },
  },
  {
    version: "0.351.0",
    date: "2026-12-04",
    copy: {
      en: {
        title: "You and the agent share its browser, and running servers are listed with a Stop",
        changes: [
          "In the Agent OS app on a Mac, the Browser tab is yours to use at any time: click, scroll and type in the agent's browser while the agent goes on working. Take control and Hand back are gone there. The agent is told when you touched the page and reads it again before its next step.",
          "When an agent needs you for a step only you can do (a CAPTCHA, a code on your phone), its card now asks you to do it in the Browser tab and press Done.",
          "A server an agent leaves running has no time limit. The Browser tab shows how long each has been running and lets you preview or stop it.",
          "Quitting the app stops the servers a coding run started on your Mac. One you started yourself in a terminal keeps running. This, and Stop for a server on your Mac, need the newest Agent OS app: the update inside the app does not replace the app itself.",
          "Claude Code Cody and Codex Ada now follow your project's own instructions for how to work in it, a git worktree included. A server started in a worktree of a folder you picked opens in the agent's browser and is listed with its Stop, like one started in the folder (newest Agent OS app).",
          "Servers on your Mac open in the agent's browser only in chats you started in the Agent OS app. In a chat that came from a chat app such as Slack, the agent's browser reaches only programs the agent runs itself.",
        ],
      },
      ja: {
        title: "ブラウザをエージェントと共有、実行中のサーバーは一覧から停止",
        changes: [
          "Mac の Agent OS アプリでは、ブラウザタブをいつでも使えるようになりました。エージェントが作業を続けている間も、エージェントのブラウザでクリック、スクロール、入力ができます。「操作する」と「返す」はなくなりました。あなたがページに触れたことはエージェントに伝わり、エージェントは次の操作の前にページを読み直します。",
          "あなたにしかできない操作（CAPTCHA、スマートフォンに届くコードなど）が必要なとき、エージェントのカードは、ブラウザタブで操作して「完了」を押すよう案内します。",
          "エージェントが起動したままにしたサーバーに、時間制限はありません。ブラウザタブで各サーバーの実行時間を確認し、プレビューや停止ができます。",
          "アプリを終了すると、コーディングの実行が Mac 上で起動したサーバーは停止します。あなたが自分でターミナルから起動したサーバーは動き続けます。これと、Mac 上のサーバーの「停止」には、最新の Agent OS アプリが必要です。アプリ内のアップデートでは、アプリ自体は置き換わりません。",
          "Claude Code Cody と Codex Ada は、プロジェクト自身の作業手順（git worktree を含む）に従うようになりました。選んだフォルダーの worktree で起動したサーバーも、フォルダー内で起動したサーバーと同じように、エージェントのブラウザで開け、「停止」付きで一覧に表示されます（最新の Agent OS アプリが必要です）。",
          "Mac 上のサーバーがエージェントのブラウザで開くのは、あなたが Agent OS アプリで始めたチャットだけです。Slack などのチャットアプリから来たチャットでは、エージェントのブラウザが開けるのは、エージェント自身が動かしているプログラムだけです。",
        ],
      },
      "zh-CN": {
        title: "你和智能体共用它的浏览器，正在运行的服务器可在列表中停止",
        changes: [
          "在 Mac 上的 Agent OS 应用中，浏览器标签页随时可用：智能体继续工作的同时，你可以在它的浏览器里点击、滚动和输入。那里不再有“接管操作”和“交还”。你动过页面，智能体会得知，并在下一步之前重新读取页面。",
          "当某一步只有你能完成（验证码、发到你手机上的代码）时，智能体的卡片现在会请你在浏览器标签页里完成，然后按“完成”。",
          "智能体留着运行的服务器没有时间限制。在浏览器标签页中可以查看各服务器的运行时间，也可以预览或停止服务器。",
          "退出应用会停止编码运行在你 Mac 上启动的服务器。你自己在终端里启动的服务器会继续运行。这一点以及停止 Mac 上的服务器，都需要最新的 Agent OS 应用：应用内的更新不会替换应用本身。",
          "Claude Code Cody 和 Codex Ada 现在会按照项目自己的工作说明来做，包括使用 git worktree。在你所选文件夹的 worktree 里启动的服务器，也会像在文件夹里启动的一样，可以在智能体的浏览器中打开，并带“停止”列在列表里（需要最新的 Agent OS 应用）。",
          "Mac 上的服务器只会在你在 Agent OS 应用中发起的聊天里，于智能体的浏览器中打开。在来自 Slack 等聊天应用的聊天里，智能体的浏览器只能打开智能体自己运行的程序。",
        ],
      },
    },
  },
  {
    version: "0.350.0",
    date: "2026-12-03",
    copy: {
      en: {
        title: "The agent's browser opens your Mac's dev server",
        changes: [
          "In the Agent OS app on a Mac, Claude Code Cody and Codex Ada can now open the dev server their coding tool started in your folder: localhost in the agent's browser, and in the Browser tab, shows the same page as localhost in your own browser. It used to show a part of the agent computer that happened to use the same port. Only servers running from a folder you picked for that agent are reachable, and only from that agent's browser.",
          "Needs the newest Agent OS app on the Mac: the update inside the app does not replace the app itself.",
        ],
      },
      ja: {
        title: "エージェントのブラウザで Mac の開発サーバーが開けるように",
        changes: [
          "Mac の Agent OS アプリで、Claude Code Cody と Codex Ada が、コーディングツールがあなたのフォルダーで起動した開発サーバーを開けるようになりました。エージェントのブラウザとブラウザタブの localhost は、あなた自身のブラウザの localhost と同じページを表示します。以前は、たまたま同じポートを使うエージェントコンピューター内の別のものが表示されていました。開けるのは、そのエージェント用に選んだフォルダーから動いているサーバーだけで、そのエージェントのブラウザからだけです。",
          "Mac の Agent OS アプリを最新版にする必要があります。アプリ内のアップデートでは、アプリ自体は置き換わりません。",
        ],
      },
      "zh-CN": {
        title: "智能体的浏览器可以打开你 Mac 上的开发服务器",
        changes: [
          "在 Mac 上的 Agent OS 应用中，Claude Code Cody 和 Codex Ada 现在可以打开它们的编码工具在你的文件夹里启动的开发服务器：智能体浏览器和浏览器标签页里的 localhost，显示的页面与你自己浏览器里的 localhost 相同。以前显示的是智能体电脑里恰好使用同一端口的其他程序。只有从你为该智能体选择的文件夹运行的服务器可以打开，而且只能从该智能体的浏览器打开。",
          "需要在 Mac 上使用最新的 Agent OS 应用：应用内的更新不会替换应用本身。",
        ],
      },
    },
  },
  {
    version: "0.349.0",
    date: "2026-12-03",
    copy: {
      en: {
        title: "One coding session per chat",
        changes: [
          "A chat with Claude Code Cody or Codex Ada now has one Claude Code or Codex session, as a chat in the CLI's own app does: every message continues it, so the CLI keeps what it has read and found instead of starting from nothing. That is quicker and costs less. Ask for a fresh start and the agent opens a new session.",
          "A long command an agent runs in the background can still be read and stopped after the agent computer reloads its agents, where it used to answer that no such process was running.",
        ],
      },
      ja: {
        title: "チャットごとに 1 つのコーディングセッション",
        changes: [
          "Claude Code Cody・Codex Ada とのチャットは、CLI 自身のアプリのチャットと同じく、1 つの Claude Code・Codex セッションになりました。メッセージごとにそのセッションを続けるので、CLI はゼロから始めず、それまでに読んだ内容や分かったことを引き継ぎます。速く、コストも抑えられます。最初からやり直したいときは、そう伝えれば新しいセッションを始めます。",
          "エージェントがバックグラウンドで実行している長いコマンドは、エージェントコンピューターがエージェントを再読み込みした後も、結果を読んだり停止したりできます。以前は、そのようなプロセスは実行されていないと答えることがありました。",
        ],
      },
      "zh-CN": {
        title: "每个聊天一个编码会话",
        changes: [
          "与 Claude Code Cody 或 Codex Ada 的一个聊天，现在就是一个 Claude Code 或 Codex 会话，和 CLI 自己的应用里一样：每条消息都接着这个会话，CLI 会保留已读取的内容和已有的发现，而不是从头开始。这样更快，也更省费用。想重新开始时告诉它，智能体就会开启新会话。",
          "智能体在后台运行的长时间命令，在智能体电脑重新加载智能体之后，仍然可以读取结果或停止。以前这种情况下会提示找不到该进程。",
        ],
      },
    },
  },
  {
    version: "0.348.0",
    date: "2026-12-03",
    copy: {
      en: {
        title: "Coding runs in a chat go to the background by themselves",
        changes: [
          "A Claude Code or Codex run that Claude Code Cody or Codex Ada starts in a chat now always goes to the background: it is never cut off at a time limit, its steps show live in the chat from the start, and the agent is woken when it finishes. A run that finishes within 30 seconds still answers in the same reply. Update Cody and Ada in the Talent pool for the instructions that go with it.",
          "In the Agent OS app on a Mac, the folder you picked for a coding message is opened as the message arrives, so the agent goes straight to work with no separate step to open it.",
        ],
      },
      ja: {
        title: "チャットでのコーディング実行は自動でバックグラウンドへ",
        changes: [
          "Claude Code Cody や Codex Ada がチャットで始める Claude Code・Codex の実行は、常にバックグラウンドで動くようになりました。時間制限で打ち切られることはなく、作業の手順が最初からチャットにライブで表示され、終わるとエージェントが呼び戻されます。30 秒以内に終わる実行は、これまでどおり同じ返信の中で答えます。対応する指示は、タレントプールで Cody と Ada を更新すると届きます。",
          "Mac の Agent OS アプリでは、コーディングのメッセージに選んだフォルダーが、メッセージが届いた時点で開かれます。エージェントはフォルダーを開く手順を挟まず、すぐに作業を始めます。",
        ],
      },
      "zh-CN": {
        title: "聊天中的编码运行自动转到后台",
        changes: [
          "Claude Code Cody 或 Codex Ada 在聊天中启动的 Claude Code、Codex 运行现在总是在后台进行：不会被时间限制截断，它的步骤从一开始就实时显示在聊天中，运行结束时智能体会被唤醒。30 秒内完成的运行仍会在同一条回复中作答。在人才库中更新 Cody 和 Ada，即可获得配套的指示。",
          "在 Mac 上的 Agent OS 应用中，你为编码消息选择的文件夹会在消息到达时打开，智能体无需单独的打开步骤，直接开始工作。",
        ],
      },
    },
  },
  {
    version: "0.347.0",
    date: "2026-12-03",
    copy: {
      en: {
        title: "Claude Code's and Codex's answers reach the agent whole",
        changes: [
          "When Claude Code or Codex finished a long run, its last message (usually the answer: a report, a table) was cut at 2,000 characters, so the agent was woken with only the start of it and sometimes ran the tool again to get the rest. The agent computer now keeps up to 30,000 characters of that message, and the agent gets all of it, along with Claude Code's session and whether any step was refused. The chat shows it whole too.",
        ],
      },
      ja: {
        title: "Claude Code と Codex の回答がエージェントに全文届くように",
        changes: [
          "Claude Code や Codex が長い実行を終えたとき、最後のメッセージ（たいていは報告や表といった回答そのもの）が 2,000 文字で切れていました。そのためエージェントは冒頭だけを受け取り、残りを得るためにもう一度実行し直すことがありました。エージェントコンピューターはこのメッセージを 30,000 文字まで保ち、エージェントは全文を、Claude Code のセッションと拒否された操作の有無と一緒に受け取ります。チャットにも全文が表示されます。",
        ],
      },
      "zh-CN": {
        title: "Claude Code 和 Codex 的回答完整交给智能体",
        changes: [
          "Claude Code 或 Codex 完成一次长时间运行时，它的最后一条消息（通常就是回答本身：报告、表格）会在 2,000 个字符处被截断，智能体被唤醒时只拿到开头，有时还要再运行一次才能拿到其余部分。现在智能体电脑会保留这条消息最多 30,000 个字符，智能体会拿到全文，以及 Claude Code 的会话和是否有操作被拒绝。聊天中也会完整显示。",
        ],
      },
    },
  },
  {
    version: "0.346.0",
    date: "2026-12-03",
    copy: {
      en: { title: "Keep the answers behind a brand visibility report", changes: ["AI Visibility Ivy can sample ChatGPT Search, Google AI Mode and the Claude web-search API, save each answer and calculate mention and citation rates from the saved evidence. The dashboard compares competitors on those same answers and ranks content gaps. Ivy saves proposed copy with supporting evidence in Content drafts."] },
      ja: { title: "ブランドのAI検索分析で回答原文を保存", changes: ["AI検索分析 Ivy が ChatGPT Search、Google AI モード、Claude のウェブ検索 API の回答を保存し、言及率と引用率を集計します。同じ回答で競合との差と改善優先度を調べ、提案原稿と根拠をプロジェクトに保存します。"] },
      "zh-CN": { title: "品牌搜索分析可保留回答原文", changes: ["AI 搜索分析 Ivy 可以采集 ChatGPT Search、Google AI 模式和 Claude 网页搜索 API 的回答，保存原文并计算品牌提及率与官网引用率。仪表板对比同批回答里的竞对表现，给出内容改善优先级。Ivy 将草稿和依据保存到项目。"] },
    },
  },
  {
    version: "0.345.0",
    date: "2026-12-03",
    copy: {
      en: {
        title: "Coding in a folder on your Mac now starts",
        changes: [
          "In the Agent OS app on a Mac, a coding agent asked to work in a folder you chose answered that a required relay file was missing, and nothing ran. Agent commands could not open the folder that holds that file. They can now, so Claude Code Cody and Codex Ada run Claude Code or Codex in your folder.",
        ],
      },
      ja: {
        title: "Mac のフォルダーでのコーディングが始まるようになりました",
        changes: [
          "Mac の Agent OS アプリで、あなたが選んだフォルダーでの作業をコーディングエージェントに頼むと、必要な中継ファイルが見つからないと返され、何も実行されませんでした。エージェントのコマンドが、そのファイルの入ったフォルダーを開けなかったためです。開けるようになり、Claude Code Cody と Codex Ada があなたのフォルダーで Claude Code または Codex を動かします。",
        ],
      },
      "zh-CN": {
        title: "在 Mac 的文件夹中编码现在可以启动",
        changes: [
          "在 Mac 上的 Agent OS 应用中，让编码智能体在你选择的文件夹里工作时，它会回答缺少所需的中继文件，什么也没有运行。原因是智能体的命令无法打开存放该文件的目录。现在可以打开了，Claude Code Cody 和 Codex Ada 会在你的文件夹中运行 Claude Code 或 Codex。",
        ],
      },
    },
  },
  {
    version: "0.344.0",
    date: "2026-12-03",
    copy: {
      en: {
        title: "Agents can voice a script in a voice you choose",
        changes: [
          "A new pair of tools turns words into spoken audio with ElevenLabs voices: narration for a video, a podcast episode, a daily briefing, an announcement. The agent finds voices in your ElevenLabs account or its Voice Library, each with a sample to listen to, and voices the script a paragraph at a time so the joins sound natural.",
          "In web chat you choose the voice yourself: the picker above the welcome message box or beside Send in an ongoing chat lists the voices in your ElevenLabs account and its Voice Library, plays a sample of each, and remembers your choice for that agent. Everything the agent voices for you then uses it.",
          "Each recording is saved in the chat's files as MP3 or WAV. It can come with timed captions, ready to burn into a video.",
          "Voice Kai, a new agent in the Talent pool, does this end to end: writing the script for the ear, choosing a voice with you, adding music, evening out the sound, and making the audio again on a schedule.",
          "It runs on the agent computer's ElevenLabs API key (the one meeting transcription uses), billed to that account per character. The key needs Text to Speech, Voices, and adding voices from the Voice Library allowed.",
        ],
      },
      ja: {
        title: "選んだ声で、エージェントが原稿を音声にできるように",
        changes: [
          "言葉を ElevenLabs の声で音声にする二つのツールが加わりました。動画のナレーション、ポッドキャストの回、毎日の報告、お知らせなどに使えます。エージェントは ElevenLabs アカウントの声やボイスライブラリーから、試聴用のサンプルつきで声を探し、段落ごとに音声にしてつなぎ目を自然に仕上げます。",
          "Web チャットでは、声をご自身で選べます。最初の画面では入力欄の上、会話中は送信ボタンの横にある声の選択欄が、ElevenLabs アカウントの声とボイスライブラリーの声を一覧にし、それぞれのサンプルを再生して、選んだ声をそのエージェント用に覚えます。以後、エージェントが作る音声はその声になります。",
          "音声はチャットのファイルに MP3 または WAV で保存されます。動画に焼き込める、タイミングつきの字幕も作れます。",
          "タレントプールの新しいエージェント、音声 Kai が、これを最初から最後まで行います。耳で聞くための原稿づくり、声選び、音楽の追加、音量の調整、そして定期的な音声の作成までです。",
          "エージェントコンピューターの ElevenLabs API キー（会議の文字起こしと同じキー）で動き、文字数に応じてそのアカウントに請求されます。キーには Text to Speech、Voices、ボイスライブラリーからの声の追加の許可が必要です。",
        ],
      },
      "zh-CN": {
        title: "智能体可以用你选的声音为文稿配音",
        changes: [
          "新增两个工具，用 ElevenLabs 的声音把文字变成语音：视频旁白、一期播客、每日简报、通知等。智能体会在你的 ElevenLabs 账户或声音库中查找声音，每个都附有试听样本，并逐段配音，让衔接自然。",
          "在网页聊天里可以自己选择声音：欢迎页输入框上方或对话中发送按钮旁的声音选择器会列出你 ElevenLabs 账户里的声音和声音库，可以逐个试听，并为这个智能体记住你的选择。之后智能体为你生成的语音都会使用它。",
          "每段录音以 MP3 或 WAV 保存在聊天的文件中，还能附带带时间的字幕，可直接烧录到视频里。",
          "人才库中的新智能体配音 Kai 能完整完成这些工作：把文稿改写成适合收听的样子、和你一起选声音、加音乐、调好音量，还能按计划定期生成音频。",
          "它使用智能体电脑的 ElevenLabs API 密钥（与会议转写相同的密钥），按字符数计费到该账户。密钥需要允许 Text to Speech、Voices 以及从声音库添加声音。",
        ],
      },
    },
  },
  {
    version: "0.343.0",
    date: "2026-12-03",
    copy: {
      en: {
        title: "Coding agents work in a folder on your Mac",
        changes: [
          "In the Agent OS app on a Mac, Claude Code Cody and Codex Ada can run Claude Code or Codex on the Mac itself, in a folder you chose for the agent, and change the files there directly. The agent types its usual command and the run happens on the Mac, so long background runs, the wake-up when one finishes and the live steps in chat work as before. It needs the newest Agent OS app for Mac.",
          "The repository picker lists repositories available through the coding agent’s own GitHub sign-in. The coding thread list can read PR references from recent messages and identify the folder and branch of a thread’s worktree, and it shows the folder on the Mac a chat works in.",
        ],
      },
      ja: {
        title: "コーディングエージェントが Mac のフォルダーで作業",
        changes: [
          "Mac の Agent OS アプリで、Claude Code Cody と Codex Ada が、あなたがエージェントのために選んだフォルダーの中で、Mac 上の Claude Code または Codex を動かし、ファイルを直接変更できるようになりました。エージェントはいつものコマンドを使い、実行は Mac 上で行われます。長いバックグラウンド実行、終了時の通知、チャットに表示される途中経過はこれまで通りです。最新の Mac 版 Agent OS アプリが必要です。",
          "コーディングエージェントに接続した GitHub アカウントで利用できるリポジトリを一覧から選べます。コーディングスレッドの一覧には、最近のメッセージに登場した PR と、作業ツリーのフォルダーとブランチ、そしてチャットが作業している Mac のフォルダーも表示されます。",
        ],
      },
      "zh-CN": {
        title: "编码智能体可在 Mac 的文件夹中工作",
        changes: [
          "在 Mac 上的 Agent OS 应用中，Claude Code Cody 和 Codex Ada 可以在你为智能体选择的文件夹中，运行这台 Mac 上的 Claude Code 或 Codex，直接修改其中的文件。智能体仍使用平常的命令，而运行发生在 Mac 上，因此长时间的后台运行、结束时的唤醒以及聊天中显示的实时步骤都和以前一样。需要最新的 Mac 版 Agent OS 应用。",
          "仓库选择器会列出编码智能体所连接的 GitHub 账户可以访问的仓库。编码会话列表还可显示最近消息中提到的 PR、工作树的目录和分支，以及聊天正在使用的 Mac 文件夹。",
        ],
      },
    },
  },
  {
    version: "0.342.0",
    date: "2026-12-02",
    copy: {
      en: {
        title: "Pictures sent in the Mac app reach the agent",
        changes: [
          "In the Agent OS app on your own computer, a message with a picture failed with an error, and so did every later message in that chat. The picture was handed on as a link to Drive on your computer, which the AI model cannot open. The agent computer now reads the picture itself and sends it with the message, so a chat where this happened answers again.",
          "A very large picture, larger than the AI model accepts, is sent to the model as a smaller copy, as Agent OS Cloud already does. The file you uploaded is not changed.",
          "When a chat holds many large pictures, each message carries the newest ones, up to 16 MB in total. The agent is told where the others are saved and can still open them.",
          "A picture that can no longer be read is named in the message as unavailable instead of failing the reply.",
        ],
      },
      ja: {
        title: "Mac アプリで送った画像がエージェントに届くように",
        changes: [
          "ご自身のコンピューターで動く Agent OS アプリで、画像を添付したメッセージがエラーになり、そのチャットの以降のメッセージもすべてエラーになっていました。画像がコンピューター上のドライブへのリンクとして渡されていて、AI モデルがそのリンクを開けなかったためです。エージェントコンピューターが画像を自分で読み取り、メッセージと一緒に送るようになりました。この問題が起きたチャットも、再び返答するようになります。",
          "AI モデルが受け付けるサイズを超える非常に大きな画像は、Agent OS Cloud と同じように、縮小したコピーをモデルに送るようになりました。アップロードしたファイル自体は変更されません。",
          "チャットに大きな画像が多い場合、各メッセージと一緒に送るのは新しい画像から合計 16 MB までです。残りの画像は保存場所がエージェントに伝えられ、エージェントは引き続き開けます。",
          "読み取れなくなった画像は、返答をエラーにする代わりに、読み取れない画像としてメッセージ内に示されるようになりました。",
        ],
      },
      "zh-CN": {
        title: "在 Mac 应用中发送的图片能送达智能体",
        changes: [
          "在你自己电脑上运行的 Agent OS 应用中，带图片的消息会出错，而且该聊天中之后的每条消息也都会出错。原因是图片以指向你电脑上云盘的链接传递，而 AI 模型无法打开这个链接。现在智能体电脑会自己读取图片，并随消息一起发送，出过这个问题的聊天也会重新回复。",
          "超过 AI 模型可接受大小的超大图片，现在会像 Agent OS Cloud 一样，以缩小后的副本发送给模型。你上传的文件本身不会被更改。",
          "聊天中有很多大图片时，每条消息只附带最新的图片，合计不超过 16 MB。其余图片的保存位置会告知智能体，智能体仍然可以打开它们。",
          "已无法读取的图片，现在会在消息中标明无法读取，而不会让回复出错。",
        ],
      },
    },
  },
  {
    version: "0.341.0",
    date: "2026-12-02",
    copy: {
      en: {
        title: "Watch Codex work, step by step",
        changes: [
          "A long Codex run now shows its work in the chat that started it, as Claude Code runs already did: what Codex writes, and each command, file change and web search as it happens.",
          "For both Codex and Claude Code, a step now says what it is about: the command that ran, the file that was read or changed, what was searched for. Before, it said only \"Running a command\" or \"Reading files\". What a command printed and what a file contains are not shown.",
        ],
      },
      ja: {
        title: "Codex の作業をステップごとに確認",
        changes: [
          "時間のかかる Codex の実行が、開始したチャットに作業内容を表示するようになりました。Claude Code の実行と同じように、Codex が書いた文章と、コマンド、ファイルの変更、Web 検索がその場で表示されます。",
          "Codex と Claude Code のどちらでも、各ステップに内容が表示されます。実行したコマンド、読み取りや変更をしたファイル、検索した内容です。これまでは「コマンドを実行中」「ファイルを読み込み中」とだけ表示していました。コマンドの出力やファイルの中身は表示されません。",
        ],
      },
      "zh-CN": {
        title: "逐步查看 Codex 的工作过程",
        changes: [
          "耗时较长的 Codex 运行现在会在发起它的聊天中显示工作过程，和 Claude Code 的运行一样：Codex 写下的文字，以及每条命令、每次文件改动和网络搜索，都会实时显示。",
          "对 Codex 和 Claude Code 来说，每个步骤现在都会说明具体内容：运行了哪条命令、读取或修改了哪个文件、搜索了什么。此前只显示“正在运行命令”或“正在读取文件”。命令的输出和文件的内容不会显示。",
        ],
      },
    },
  },
  {
    version: "0.340.0",
    date: "2026-12-01",
    copy: {
      en: {
        title: "Claude Code background work can run for up to 3 hours",
        changes: [
          "When an agent runs Claude Code, work that Claude Code continues in the background (such as a deep research) is no longer stopped 10 minutes after its reply. It can run for up to 3 hours.",
        ],
      },
      ja: {
        title: "Claude Code のバックグラウンド作業が最長 3 時間に",
        changes: [
          "エージェントが Claude Code を実行したとき、Claude Code がバックグラウンドで続ける作業（ディープリサーチなど）が、返答から 10 分で止まらなくなりました。最長 3 時間続けられます。",
        ],
      },
      "zh-CN": {
        title: "Claude Code 的后台工作最长可运行 3 小时",
        changes: [
          "智能体运行 Claude Code 时，Claude Code 在后台继续的工作（例如深度调研）不再在回复后 10 分钟被停止，最长可运行 3 小时。",
        ],
      },
    },
  },
  {
    version: "0.339.0",
    date: "2026-12-01",
    copy: {
      en: {
        title: "Clicks land where you point after a browser clip",
        changes: [
          "After an agent recorded a clip of its browser, the page was left slightly larger than before, so a click made through Take control could land above where you pointed. The page now goes back to its own size when the clip ends.",
        ],
      },
      ja: {
        title: "ブラウザのクリップ録画後も、クリックが狙った位置に届きます",
        changes: [
          "エージェントがブラウザのクリップを録画したあと、ページが少し大きいままになり、「操作する」でのクリックが狙った位置より上にずれることがありました。クリップが終わると、ページは元のサイズに戻るようになりました。",
        ],
      },
      "zh-CN": {
        title: "录制浏览器片段后，点击仍会落在你指向的位置",
        changes: [
          "智能体录制浏览器片段后，页面会保持略大的尺寸，通过“接管操作”进行的点击可能落在你指向位置的上方。现在片段结束后，页面会恢复原来的大小。",
        ],
      },
    },
  },
  {
    version: "0.338.0",
    date: "2026-12-01",
    copy: {
      en: {
        title: "A sharper live view of the agent's browser in the Mac app",
        changes: [
          "In the Mac app, the live view of an agent's browser is as sharp as your screen, and you can watch it without taking control.",
          "In the Mac app, taking control of an agent's browser no longer ends after 15 minutes.",
          "In the Mac app, an agent that browses no longer posts a screenshot after every step, since you can watch its browser.",
        ],
      },
      ja: {
        title: "Mac アプリで、エージェントのブラウザのライブ表示が鮮明に",
        changes: [
          "Mac アプリでは、エージェントのブラウザのライブ表示が画面と同じ精細さになり、操作を引き継がなくても見られます。",
          "Mac アプリでは、エージェントのブラウザの操作が 15 分で終了しなくなりました。",
          "Mac アプリでは、ブラウザを見られるようになったため、ブラウザを使うエージェントが操作のたびにスクリーンショットを投稿しなくなりました。",
        ],
      },
      "zh-CN": {
        title: "Mac 应用中智能体浏览器的实时画面更清晰",
        changes: [
          "在 Mac 应用中，智能体浏览器的实时画面与你的屏幕一样清晰，不接管也可以观看。",
          "在 Mac 应用中，接管智能体的浏览器不再在 15 分钟后结束。",
          "在 Mac 应用中，因为你可以直接观看浏览器，使用浏览器的智能体不再每一步都发送截图。",
        ],
      },
    },
  },
  {
    version: "0.337.0",
    date: "2026-12-01",
    copy: {
      en: { title: "Live Claude Code activity", changes: ["Your agent computer can stream a background Claude Code session’s text and tool steps to its chat while it runs."] },
      ja: { title: "Claude Code の作業状況をライブ表示", changes: ["バックグラウンドで動く Claude Code のメッセージとツールの実行状況をチャットに配信できます。"] },
      "zh-CN": { title: "实时查看 Claude Code 工作进度", changes: ["Claude Code 在后台工作时，智能体电脑可以将它的消息和工具执行步骤实时发送到对应的聊天。"] },
    },
  },
  {
    version: "0.336.0",
    date: "2026-12-01",
    copy: {
      en: { title: "Coding session status", changes: ["Conversation and agent lists show which chats are waiting for a coding session to finish."] },
      ja: { title: "コーディングセッションの状態", changes: ["会話一覧とエージェント一覧で、コーディングセッションの完了待ちを確認できます。"] },
      "zh-CN": { title: "编程会话状态", changes: ["会话列表和智能体列表会显示哪些聊天正在等待编程会话完成。"] },
    },
  },
  {
    version: "0.335.0",
    date: "2026-11-30",
    copy: {
      en: {
        title: "A browser and a terminal in the Mac app",
        changes: [
          "In the Mac app, a web server an agent starts can be opened on your Mac at the same localhost address.",
          "In the Mac app, you can open a terminal in an agent's own part of the agent computer.",
        ],
      },
      ja: {
        title: "Mac アプリにブラウザとターミナルを追加",
        changes: [
          "Mac アプリでは、エージェントが起動した Web サーバーを、Mac 上の同じ localhost アドレスで開けます。",
          "Mac アプリでは、エージェントコンピューター内のそのエージェント専用の領域でターミナルを開けます。",
        ],
      },
      "zh-CN": {
        title: "Mac 应用新增浏览器和终端",
        changes: [
          "在 Mac 应用中，智能体启动的 Web 服务器可以在你的 Mac 上用相同的 localhost 地址打开。",
          "在 Mac 应用中，可以在智能体电脑里该智能体自己的区域打开终端。",
        ],
      },
    },
  },
  {
    version: "0.334.0",
    date: "2026-11-30",
    copy: {
      en: {
        title: "Claude Code usage in chat",
        changes: [
          "Claude Code can report plan limits and reset times to the model picker. For a pasted token that cannot show plan limits, it can report this agent’s request counts for the past day and week.",
        ],
      },
      ja: {
        title: "チャットで Claude Code の使用量を確認",
        changes: [
          "モデル選択画面で Claude Code のプランの使用率とリセット時刻を確認できます。貼り付けたトークンでプランの使用量を取得できない場合は、このエージェントの過去 24 時間と 7 日間のリクエスト数を表示できます。",
        ],
      },
      "zh-CN": {
        title: "在聊天中查看 Claude Code 用量",
        changes: [
          "模型选择器可以显示 Claude Code 的套餐用量和重置时间。如果粘贴的令牌无法读取套餐用量，可以查看此智能体过去 24 小时和 7 天的请求数。",
        ],
      },
    },
  },
  {
    version: "0.333.0",
    date: "2026-11-30",
    copy: {
      en: {
        title: "Claude Code commands in the command menu of Claude Code Cody",
        changes: [
          "In a chat with Claude Code Cody, the / menu also lists Claude Code's own commands: the agent's Claude Code skills, plugin and custom commands, and built-ins such as /deep-research, /code-review and /security-review. Pick one, add what it is about, and Cody runs it with Claude Code.",
        ],
      },
      ja: {
        title: "Claude Code Cody のコマンドメニューに Claude Code のコマンドを表示",
        changes: [
          "Claude Code Cody とのチャットでは、/ メニューに Claude Code 自身のコマンドも並びます。エージェントの Claude Code にあるスキル、プラグインやカスタムのコマンド、そして /deep-research、/code-review、/security-review などの組み込みコマンドです。選んで内容を書き添えると、Cody が Claude Code で実行します。",
        ],
      },
      "zh-CN": {
        title: "Claude Code Cody 的命令菜单中可以使用 Claude Code 命令",
        changes: [
          "在与 Claude Code Cody 的聊天中，/ 菜单也会列出 Claude Code 自带的命令：该智能体 Claude Code 中的技能、插件命令和自定义命令，以及 /deep-research、/code-review、/security-review 等内置命令。选择一个并补充具体内容，Cody 就会用 Claude Code 运行它。",
        ],
      },
    },
  },
  {
    version: "0.332.0",
    date: "2026-11-29",
    copy: {
      en: {
        title: "A smaller download for the Mac edition",
        changes: ["A fresh installation downloads fewer bytes and still includes the browser, office tools and coding tools."],
      },
      ja: {
        title: "Mac 版のダウンロード容量を削減",
        changes: ["初回インストールのダウンロード容量を削減しました。ブラウザー、オフィスツール、コーディングツールはすべて含まれています。"],
      },
      "zh-CN": {
        title: "Mac 版下载体积更小",
        changes: ["首次安装需要下载的数据更少，仍然包含浏览器、办公工具和编程工具。"],
      },
    },
  },
  {
    version: "0.331.0",
    date: "2026-11-28",
    copy: {
      en: {
        title: "Your Agent Manager reviews the chats of an agent by period, once or on a schedule",
        changes: [
          "Ask your Agent Manager to go over an agent's chats from a period, such as the past hour or today, in chat or as a task that repeats. It reads all the chats of that period in one step: what was said, which tool steps failed, and which replies failed outright.",
          "A review reads the chats that the person who asked can read: their own chats with the agent, its channel conversations, and other people's chats only when they own the agent and Share chat history is on. A task reads as the person who created it.",
          "A review reads only the period's messages, and leaves out what tools were sent and what they returned unless asked. A long review uses far fewer tokens.",
          "Your Agent Manager can read the same chats before it writes a skill, to find the request that keeps coming up. It writes the skill from the pattern and does not copy other people's words into it.",
          "Fixed: a tool step that failed in a past chat was read back as still running, so a review could not find failures. A failed step now comes back as failed, with the reason.",
        ],
      },
      ja: {
        title: "エージェントマネージャーがエージェントのチャットを期間で振り返り。1 回でも、定期実行でも",
        changes: [
          "「この 1 時間」や「今日」など期間を指定して、エージェントのチャットの振り返りをエージェントマネージャーに頼めます。チャットで頼むことも、繰り返すタスクにすることもできます。その期間のチャットをまとめて読み取り、発言内容、失敗したツールのステップ、返信そのものが失敗した箇所を確認します。",
          "振り返りが読むのは、依頼した人が読めるチャットです。その人自身とエージェントのチャット、エージェントのチャンネルでの会話に加え、他の人のチャットは、その人がエージェントのオーナーで「チャット履歴を共有」がオンの場合に限ります。タスクは作成した人として読み取ります。",
          "振り返りはその期間のメッセージだけを読み、ツールに渡した内容と返ってきた結果は、求められない限り省きます。長い振り返りでも使うトークンが大幅に減ります。",
          "エージェントマネージャーは、スキルを書く前に同じチャットを読み、繰り返し頼まれている内容を見つけられます。スキルはその傾向をもとに書き、他の人の発言をそのまま写しません。",
          "修正：過去のチャットで失敗したツールのステップが「実行中」として読み取られ、振り返っても失敗が見つからない問題を直しました。失敗したステップは理由とともに失敗として返ります。",
        ],
      },
      "zh-CN": {
        title: "智能体经理按时间段回顾智能体的聊天，可单次进行，也可定时进行",
        changes: [
          "可以让你的智能体经理回顾某个智能体在某个时间段（例如过去一小时或今天）内的聊天，既可以在聊天中提出，也可以设为重复执行的任务。它一次读取该时间段内的全部聊天：对话内容、失败的工具步骤，以及整条回复失败的地方。",
          "回顾读取的是提出请求的人有权阅读的聊天：此人自己与该智能体的聊天、该智能体在各渠道中的会话；其他人的聊天仅在此人是该智能体的所有者且已开启“共享聊天记录”时才包含。任务以创建者的身份读取。",
          "回顾只读取该时间段内的消息，除非另有要求，否则省略工具收到的内容和返回的结果。范围较大的回顾所用的 token 大幅减少。",
          "智能体经理在编写技能之前可以读取同样的聊天，找出反复出现的请求。它根据这些规律编写技能，不会照搬其他人的原话。",
          "修复：过去聊天中失败的工具步骤曾被读取为“仍在运行”，导致回顾时找不到失败。现在失败的步骤会连同原因一起显示为失败。",
        ],
      },
    },
  },
  {
    version: "0.330.0",
    date: "2026-11-27",
    copy: {
      en: {
        title: "Clearer comparison widgets",
        changes: ["Agents creating Project widgets now check that each value lines up with its heading on wide screens and keeps its label on narrow screens. They also check the spacing around filters and notes."],
      },
      ja: {
        title: "比較ウィジェットの表を見やすく",
        changes: ["エージェントがプロジェクトのウィジェットを作成するとき、広い画面では数値と列見出しの位置を、狭い画面では各数値のラベルを確認します。フィルターや注記の余白も確認します。"],
      },
      "zh-CN": {
        title: "对比小组件的表格更易读",
        changes: ["智能体创建项目小组件时，会检查宽屏上每个数值是否与列标题对齐、窄屏上是否保留对应标签，也会检查筛选器和注释周围的留白。"],
      },
    },
  },
  {
    version: "0.329.0",
    date: "2026-11-27",
    copy: {
      en: {
        title: "Slack messages reach agents on your Mac",
        changes: ["Your Mac can receive Slack messages, mentions and button presses while Agent OS is running and the Mac is awake."],
      },
      ja: {
        title: "Mac 上のエージェントが Slack のメッセージを受信",
        changes: ["Mac がスリープしておらず、Agent OS が起動している間、エージェントが Slack のメッセージ、メンション、ボタン操作を受け取ります。"],
      },
      "zh-CN": {
        title: "Mac 上的智能体可以接收 Slack 消息",
        changes: ["Mac 处于唤醒状态且 Agent OS 正在运行时，智能体可以接收 Slack 消息、提及和按钮操作。"],
      },
    },
  },
  {
    version: "0.328.0",
    date: "2026-11-27",
    copy: {
      en: {
        title: "A rewritten spreadsheet skill, with a clearer formula check",
        changes: [
          "The spreadsheet skill is rewritten. An agent that builds or changes an Excel workbook calculates every formula and saves the results into the file, so the totals show in a phone preview, a chat app and Excel's Protected View.",
          "The check lists every cell whose formula failed, with the formula, and an agent does not hand a workbook over until none is left.",
          "Before changing a workbook you gave it, an agent looks for charts, pictures, pivot tables and macros it cannot carry over. If it finds any, it writes its result to a new file and leaves yours as it was.",
          "Exporting a Word document or a deck to PDF no longer waits for another export or a file preview to finish.",
        ],
      },
      ja: {
        title: "スプレッドシートのスキルを書き直し、数式チェックをわかりやすく",
        changes: [
          "スプレッドシートのスキルを書き直しました。Excel ブックを作成・変更したエージェントは、すべての数式を計算して結果をファイルに保存します。合計がスマートフォンのプレビュー、チャットアプリ、Excel の保護ビューでも表示されます。",
          "チェックでは、数式がエラーになったセルを数式とともにすべて一覧にします。エラーがなくなるまで、エージェントはブックを渡しません。",
          "あなたから受け取ったブックを変更する前に、引き継げないグラフ、画像、ピボットテーブル、マクロがないか確認します。見つかった場合は結果を新しいファイルに書き、元のファイルはそのまま残します。",
          "Word 文書やスライドの PDF への書き出しが、ほかの書き出しやファイルプレビューの完了を待たなくなりました。",
        ],
      },
      "zh-CN": {
        title: "重写了电子表格技能，公式检查更清楚",
        changes: [
          "电子表格技能已重写。智能体创建或修改 Excel 工作簿后，会计算所有公式并把结果保存到文件中，因此合计在手机预览、聊天应用和 Excel 的受保护视图中也能显示。",
          "检查会列出每一个公式出错的单元格及其公式。在全部修正之前，智能体不会交付工作簿。",
          "在修改你提供的工作簿之前，智能体会先检查其中是否有它无法保留的图表、图片、数据透视表和宏。如果有，它会把结果写入新文件，并保持你的文件不变。",
          "把 Word 文档或演示文稿导出为 PDF 时，不再需要等待其他导出或文件预览完成。",
        ],
      },
    },
  },
  {
    version: "0.327.0",
    date: "2026-11-27",
    copy: {
      en: {
        title: "Agents run more of a Google Business Profile",
        changes: [
          "An agent with the Google Business Profile tools can now read how people find the business: daily views on Google Search and Maps, calls, website clicks, direction requests, bookings and menu clicks, and the search terms people used.",
          "It can also publish posts (updates, events and offers, with a photo and a button), add and remove photos, and change the description, phone number, website, opening hours and holiday hours. For the details it first shows what changes, before and after, and saves only when you agree. It can also remove a reply it posted to a review.",
          "Everything it publishes is public under the business name, so it shows you the post, photo or edit before acting unless you told it exactly what to publish.",
          "Only your team can make it publish. For a visitor on a public email, LINE or iMessage line, or someone writing through another app, it still reads the profile but does not reply to reviews, post, change the details or remove anything.",
        ],
      },
      ja: {
        title: "Google ビジネスプロフィールでエージェントができることが増えました",
        changes: [
          "Google ビジネスプロフィールのツールを持つエージェントが、事業がどう見つけられているかを読めるようになりました。Google 検索とマップでの毎日の表示回数、電話、ウェブサイトのクリック、ルート検索、予約、メニューのクリック、そして使われた検索語句です。",
          "投稿（最新情報、イベント、特典。写真とボタン付き）の公開、写真の追加と削除、説明・電話番号・ウェブサイト・営業時間・祝日の営業時間の変更もできます。店舗情報の変更は、まず変更前と変更後を見せ、あなたが同意したときだけ保存します。クチコミに投稿した返信の削除もできます。",
          "公開する内容はすべて事業の名義で公開されるため、何を公開するかを正確に指示されていない限り、実行前に投稿、写真、変更内容をあなたに見せます。",
          "公開を指示できるのはチームだけです。公開のメール・LINE・iMessage の訪問者や、他のアプリ経由で書き込む人に対しては、プロフィールを読むことはできますが、クチコミへの返信、投稿、店舗情報の変更、削除は行いません。",
        ],
      },
      "zh-CN": {
        title: "智能体能为 Google 商家资料做更多事",
        changes: [
          "拥有 Google 商家资料工具的智能体，现在可以查看人们如何找到这家商家：在 Google 搜索和地图中的每日浏览次数、电话、网站点击、路线请求、预订和菜单点击，以及人们使用的搜索词。",
          "它还可以发布帖子（动态、活动和优惠，可带照片和按钮）、添加和删除照片，以及修改简介、电话号码、网站、营业时间和节假日营业时间。修改商家信息时，它会先展示修改前和修改后，只有在你同意后才保存。它也可以删除自己发布的评价回复。",
          "它发布的一切都会以商家名义公开，所以除非你已明确告诉它要发布什么，它都会在行动前先给你看帖子、照片或修改内容。",
          "只有你的团队能让它发布内容。对于通过公开的邮箱、LINE 或 iMessage 来访的访客，或通过其他应用发消息的人，它仍可读取商家资料，但不会回复评价、发布帖子、修改商家信息或删除任何内容。",
        ],
      },
    },
  },
  {
    version: "0.326.0",
    date: "2026-11-26",
    copy: {
      en: {
        title: "Agents walk you through setting up Google Ads",
        changes: [
          "When your agent computer has no Google app yet, an agent with the Google Ads tools now guides you through making one in chat, one step per message: a Google Cloud project, the Google Ads API, the sign-in screen and the client. Send a screenshot whenever your screen looks different, and it tells you where to press.",
          "The Google Ads card appears at the client step, for the Client ID and Client secret, which never go into a chat message. When an app is already saved, connecting is one Google sign-in and the agent shows the card straight away. After you connect, it also walks you through asking Google for Explorer access, so it reaches your real ad accounts.",
          "Facebook: when a Page connection that worked stops working, such as after a password change, the agent now asks only for a fresh token and no longer walks you through making a Meta app again. The Facebook card is on screen while you generate the token, so it goes straight from Meta's page into the card.",
        ],
      },
      ja: {
        title: "Google 広告の設定をエージェントが案内",
        changes: [
          "エージェントコンピューターにまだ Google アプリがない場合、Google 広告ツールを持つエージェントが、その作り方をチャットで 1 ステップずつ案内します。Google Cloud プロジェクト、Google Ads API、サインイン画面、クライアントまで進めます。画面が違って見えるときはスクリーンショットを送ると、どこを押せばよいかを教えてくれます。",
          "クライアントのステップで Google 広告カードが表示され、クライアント ID とクライアントシークレットを入力します。これらをチャットのメッセージに書くことはありません。アプリがすでに保存されていれば、接続は Google のサインイン 1 回で、エージェントはすぐにカードを表示します。接続の後は、実際の広告アカウントに届くよう、Google への Explorer アクセスの申請も案内します。",
          "Facebook: 動いていたページの接続が切れたとき（パスワードの変更後など）、エージェントは新しいトークンだけを求め、Meta アプリの作り直しは案内しません。トークンを生成するときには Facebook カードがすでに表示されているので、Meta のページからそのままカードに貼り付けられます。",
        ],
      },
      "zh-CN": {
        title: "智能体一步步带你设置 Google Ads",
        changes: [
          "当智能体电脑还没有 Google 应用时，拥有 Google Ads 工具的智能体会在聊天中一步一步引导你创建：Google Cloud 项目、Google Ads API、登录界面和客户端，每条消息一个步骤。屏幕看起来不一样时，发一张截图，它会告诉你该点哪里。",
          "到客户端这一步时会出现 Google Ads 卡片，用来填写客户端 ID 和客户端密钥，这些都不会出现在聊天消息里。如果应用已经保存，连接只需登录一次 Google，智能体会直接显示卡片。连接之后，它还会引导你向 Google 申请 Explorer 访问权限，让它能访问你真实的广告账号。",
          "Facebook：原本正常的主页连接失效时（例如修改密码之后），智能体现在只需要一个新的令牌，不会再带你重新创建 Meta 应用。生成令牌时 Facebook 卡片已经显示在聊天中，令牌可以从 Meta 的页面直接粘贴进卡片。",
        ],
      },
    },
  },
  {
    version: "0.325.0",
    date: "2026-11-26",
    copy: {
      en: {
        title: "Agents in Slack read what the channel said before a mention",
        changes: [
          "When someone mentions an agent in a Slack channel, the agent now also gets that channel's last 30 messages from the past day, with the newest pictures. So \"register the receipt I posted above\" works without posting it again. Until now it saw only the message that mentioned it.",
          "The agent can also read further back in that channel when asked: older messages, the replies of a thread, or the files of one message. It reads only the channel the message came from.",
          "This is on for agents connected to Slack. To turn it off, open the agent's Channels tab, then Slack, and switch off Read recent channel messages. Off, the agent sees only messages that mention it and the threads it is in.",
        ],
      },
      ja: {
        title: "Slack のエージェントが、メンション前のチャンネルの会話を読めるように",
        changes: [
          "Slack のチャンネルでエージェントがメンションされると、そのチャンネルの直近 30 件（過去 1 日以内）のメッセージと新しい画像も一緒に届くようになりました。「上に投稿した領収書を登録して」と頼めば、投稿し直さなくても伝わります。これまではメンションされたメッセージしか見えませんでした。",
          "頼まれたときは、そのチャンネルをさらにさかのぼって読むこともできます。より前のメッセージ、スレッドの返信、特定のメッセージのファイルが対象です。読むのはメッセージが届いたチャンネルだけです。",
          "Slack に接続しているエージェントでは最初からオンです。オフにするには、エージェントの「チャネル」タブで Slack を開き、「チャンネルの最近のメッセージを読む」をオフにします。オフのときは、メンションされたメッセージと参加しているスレッドだけを見ます。",
        ],
      },
      "zh-CN": {
        title: "Slack 中的智能体可以读取被提及之前频道里的对话",
        changes: [
          "有人在 Slack 频道中提及智能体时，它现在还会收到该频道最近 30 条消息（过去一天内）以及其中最新的图片。所以说“把我上面发的收据登记一下”就行，不用重新发送。此前它只能看到提及它的那条消息。",
          "需要时，智能体还可以继续往前读取该频道：更早的消息、消息串的回复，或某条消息的文件。它只读取消息所在的频道。",
          "已连接 Slack 的智能体默认开启。要关闭，请打开智能体的“渠道”标签页，进入 Slack，关闭“读取频道的近期消息”。关闭后，智能体只能看到提及它的消息和它所在的消息串。",
        ],
      },
    },
  },
  {
    version: "0.324.0",
    date: "2026-11-26",
    copy: {
      en: {
        title: "Slack confirmations lay their details out two per row",
        changes: [
          "When an agent confirms a draft in Slack, the details now sit two per row, like a form, using the side-by-side layout Slack added recently. Until now Slack drew them one under another, which made a short confirmation long.",
          "After you press a button, the details and what you picked stay in the same two-per-row layout. On a phone, and where the thread panel is narrow, Slack still shows one per row.",
        ],
      },
      ja: {
        title: "Slack の確認メッセージで、内容を 1 行に 2 項目ずつ表示",
        changes: [
          "エージェントが Slack で下書きを確認するとき、内容がフォームのように 1 行に 2 項目ずつ並ぶようになりました。Slack に最近追加された横並びレイアウトを使っています。これまでは 1 項目ずつ縦に並び、短い確認でも長くなっていました。",
          "ボタンを押したあとも、内容と選んだ項目は同じ 2 項目ずつの並びで残ります。スマートフォンや、スレッドのパネルが狭い場合は、Slack が 1 行に 1 項目ずつ表示します。",
        ],
      },
      "zh-CN": {
        title: "Slack 中的确认消息每行显示两项内容",
        changes: [
          "智能体在 Slack 中确认草稿时，内容现在像表单一样每行排两项，使用的是 Slack 最近新增的并排布局。此前 Slack 把它们逐项竖排，简短的确认也会变得很长。",
          "按下按钮之后，内容和你选择的项目仍保持每行两项的排列。在手机上，或消息串面板较窄时，Slack 仍会每行显示一项。",
        ],
      },
    },
  },
  {
    version: "0.323.0",
    date: "2026-11-26",
    copy: {
      en: {
        title: "Agents can write in Slack as their own bot",
        changes: [
          "An agent connected to Slack can now post as its own bot without waiting for someone to write first, for example a reminder from a task in the thread where the work started. Until now its bot could only reply, and the other Slack tools post under the name of the person who connected their Slack.",
          "It posts only in Slack conversations where someone has already written to the agent, and at most once every few minutes per conversation. Nothing is added to the agent: it comes with the Slack connection.",
        ],
      },
      ja: {
        title: "エージェントが自分のボットとして Slack に投稿できるように",
        changes: [
          "Slack に接続したエージェントが、誰かのメッセージを待たずに、自分のボットとして投稿できるようになりました。たとえば、作業が始まったスレッドにタスクからリマインドを送れます。これまでボットは返信しかできず、ほかの Slack ツールは Slack を接続した人の名前で投稿していました。",
          "投稿できるのは、すでに誰かがエージェントに書き込んだ Slack の会話だけで、1 つの会話につき数分に 1 回までです。エージェントに追加するものはありません。Slack の接続に含まれます。",
        ],
      },
      "zh-CN": {
        title: "智能体可以用自己的机器人身份在 Slack 中发消息",
        changes: [
          "已连接 Slack 的智能体现在可以用自己的机器人身份主动发消息，无需等别人先发言，例如由任务在最初的消息串里发出提醒。此前它的机器人只能回复，而其他 Slack 工具是以连接 Slack 的那个人的名义发送。",
          "它只能在已有人给它发过消息的 Slack 会话中发送，并且每个会话每隔几分钟最多一次。无需给智能体添加任何东西：这随 Slack 连接一起提供。",
        ],
      },
    },
  },
  {
    version: "0.322.0",
    date: "2026-11-26",
    copy: {
      en: {
        title: "Confirm a whole draft in Slack with one press",
        changes: [
          "In Slack, an agent can now ask for confirmation in a single message: the facts it read, pickers for what is still undecided, and the buttons. You adjust the pickers if needed and press once, where before it asked one question per message.",
          "A picker can take several answers, for example a receipt that belongs to two projects. After the press, the message shows what was chosen and by whom.",
          "Fixed: in a Slack channel, pressing a confirmation button could make the agent show the same card again instead of carrying on. In a channel an agent now also remembers the cards and questions it posted earlier in the thread.",
        ],
      },
      ja: {
        title: "Slack で下書きをまとめて 1 回で確認",
        changes: [
          "Slack で、エージェントが 1 つのメッセージで確認を求められるようになりました。読み取った内容、まだ決まっていない項目の選択欄、ボタンがまとめて表示されます。必要なら選択を変えて、1 回押すだけです。これまでは 1 メッセージに 1 つずつ質問していました。",
          "選択欄は複数選択にもできます。たとえば、1 枚の領収書が 2 つのプロジェクトにまたがる場合です。押したあとは、選んだ内容と押した人が表示されます。",
          "修正：Slack のチャンネルで確認ボタンを押すと、エージェントが先に進まず同じカードをもう一度表示することがありました。チャンネルでも、エージェントはスレッドで自分が投稿したカードや質問を覚えているようになりました。",
        ],
      },
      "zh-CN": {
        title: "在 Slack 中一次确认整份草稿",
        changes: [
          "在 Slack 中，智能体现在可以用一条消息请求确认：它读取到的内容、尚未确定事项的选择框，以及按钮。需要时调整选择，然后点一次即可。此前它每条消息只问一个问题。",
          "选择框可以多选，例如一张收据属于两个项目的情况。点击后，消息会显示所选内容和点击的人。",
          "修复：在 Slack 频道中点击确认按钮后，智能体有时不会继续，而是再次显示同一张卡片。现在在频道中，智能体也会记得自己此前在该会话里发过的卡片和问题。",
        ],
      },
    },
  },
  {
    version: "0.321.0",
    date: "2026-11-26",
    copy: {
      en: {
        title: "Agents on your own computer know where they are",
        changes: [
          "In the Agent OS app on your own computer, agents are now told that they are there and not in Agent OS Cloud. They describe the app you have: one person, Drive kept on your computer, a shorter Settings, and the chat apps that connect there. When you ask for something only Agent OS Cloud has, such as inviting a teammate, sharing, or Slack and LINE, they say so.",
          "An agent that saves a file to Drive or hands one to another agent calls it Drive. On your own computer the file stays there and is not sent to the cloud. Nothing changes in Agent OS Cloud.",
        ],
      },
      ja: {
        title: "自分のコンピューターで動くエージェントが、自分のいる場所を把握",
        changes: [
          "自分のコンピューターで使う Agent OS アプリでは、エージェントに、そこが Agent OS Cloud ではないことが伝えられるようになりました。エージェントは実際のアプリに合わせて説明します。利用者は 1 人、ドライブはそのコンピューターの中、設定は短く、接続できるチャットアプリも決まっています。チームメンバーの招待、共有、Slack や LINE など、Agent OS Cloud にしかないものを頼むと、そのことを伝えます。",
          "ドライブにファイルを保存したり、ほかのエージェントにファイルを渡したりするとき、エージェントは「ドライブ」と呼びます。自分のコンピューターでは、ファイルはそこに残り、クラウドには送られません。Agent OS Cloud では変わりません。",
        ],
      },
      "zh-CN": {
        title: "在你自己电脑上的智能体知道自己在哪里",
        changes: [
          "在你自己电脑上的 Agent OS 应用中，智能体现在会被告知它在这里，而不是在 Agent OS Cloud。它会按你实际使用的应用来说明：只有一个人，云盘保存在你的电脑里，设置更少，以及哪些聊天应用可以连接。当你提出只有 Agent OS Cloud 才有的功能，例如邀请同事、共享、Slack 或 LINE 时，它会直接说明。",
          "智能体把文件保存到云盘或交给其他智能体时，称它为云盘。在你自己的电脑上，文件就留在这台电脑里，不会发送到云端。Agent OS Cloud 中没有变化。",
        ],
      },
    },
  },
  {
    version: "0.320.0",
    date: "2026-11-26",
    copy: {
      en: {
        title: "Confirm with a button in Slack",
        changes: [
          "In Slack, when an agent asks you to confirm or to choose, it now shows buttons under the question. Press one and the agent carries on. You no longer type a set phrase back.",
          "Only the person the agent was answering can press. After a press, the buttons are replaced by the choice and who made it. You can still answer in your own words instead.",
          "Agents that already ask before an important step do this in Slack with no change to them. Other chat apps still ask in text.",
          "In Slack, an agent no longer posts a line for every step it takes. While it works, Slack shows that it is working, and then the reply.",
          "The 👀 on your message now goes away as soon as the agent finishes, even when it has nothing to say. It used to stay for 15 minutes, which looked like the agent was stuck.",
        ],
      },
      ja: {
        title: "Slack でボタンを押して確認",
        changes: [
          "Slack で、エージェントが確認や選択を求めるとき、質問の下にボタンが表示されるようになりました。ボタンを押すとエージェントが続きを進めます。決まった文言を返信する必要はありません。",
          "ボタンを押せるのは、エージェントが回答していた相手だけです。押したあとは、ボタンの代わりに選んだ内容と押した人が表示されます。これまでどおり、自分の言葉で返信しても構いません。",
          "重要な操作の前に確認していたエージェントは、設定を変えなくても Slack でボタンを使います。ほかのチャットアプリでは、これまでどおりテキストで確認します。",
          "Slack で、エージェントが作業の各ステップを 1 行ずつ投稿することはなくなりました。作業中は「作業中」とだけ表示され、そのあと返信が届きます。",
          "メッセージに付く 👀 は、エージェントの処理が終わるとすぐに消えるようになりました。返信がない場合も同じです。これまでは 15 分間残り、止まっているように見えていました。",
        ],
      },
      "zh-CN": {
        title: "在 Slack 中点按钮确认",
        changes: [
          "在 Slack 中，当智能体请你确认或做选择时，问题下方现在会显示按钮。点一下，智能体就会继续，无需再回复固定的语句。",
          "只有智能体正在回答的那个人可以点。点击后，按钮会换成所选内容和点击的人。你仍然可以用自己的话回复。",
          "原本就会在重要操作前先询问的智能体，无需任何改动即可在 Slack 中使用按钮。其他聊天应用仍以文字询问。",
          "在 Slack 中，智能体不再为每一步操作单独发一行消息。工作期间 Slack 只显示它正在处理，随后是回复。",
          "消息上的 👀 现在会在智能体处理结束后立即消失，即使它没有回复。以前它会停留 15 分钟，看起来像是卡住了。",
        ],
      },
    },
  },
  {
    version: "0.319.0",
    date: "2026-11-26",
    copy: {
      en: {
        title: "Ask your Agent Manager for Slack cards",
        changes: [
          "The built-in guide every agent reads now covers Slack cards. Ask your Agent Manager to have an agent answer in Slack with a card, for example the details of a receipt to check before it is saved, and it knows how to set that up.",
          "Nothing is added to the agent: an agent connected to Slack already has cards. The buttons on a card still only open links, so the agent asks for a reply to confirm.",
        ],
      },
      ja: {
        title: "Slack カードをエージェントマネージャーに頼めるように",
        changes: [
          "すべてのエージェントが読む組み込みガイドに、Slack カードの説明を追加しました。エージェントマネージャーに「Slack ではカードで回答するように」と頼むと、設定してくれます。たとえば、保存前に確認する領収書の内容をカードで表示できます。",
          "エージェントに追加するものはありません。Slack に接続したエージェントは、すでにカードを使えます。カードのボタンはこれまでどおりリンクを開くだけなので、確認は返信で受け取ります。",
        ],
      },
      "zh-CN": {
        title: "可以让智能体经理设置 Slack 卡片",
        changes: [
          "每个智能体都会阅读的内置指南现在包含 Slack 卡片的说明。你可以让智能体经理把某个智能体设置为在 Slack 中用卡片回答，例如在保存前用卡片展示收据内容供你确认。",
          "无需给智能体添加任何东西：已连接 Slack 的智能体本来就可以使用卡片。卡片上的按钮仍然只用于打开链接，因此确认仍通过回复完成。",
        ],
      },
    },
  },
  {
    version: "0.318.0",
    date: "2026-11-26",
    copy: {
      en: {
        title: "Agents can answer in Slack with a card",
        changes: [
          "In Slack, an agent can now answer with a card: a title, a few key facts, a table, one or two charts, pictures and link buttons. It picks a card when the answer is short and structured, such as a status or a comparison, and adds a sentence of text under it.",
          "Ordinary replies stay plain text, and long answers are handled as before. Cards are for Slack only for now, and the buttons on a card open links: they don't start actions.",
        ],
      },
      ja: {
        title: "Slack でエージェントがカードで回答できるように",
        changes: [
          "Slack で、エージェントがカードで回答できるようになりました。カードには、タイトル、主要な項目、表、1〜2 個のグラフ、画像、リンクボタンを載せられます。状況報告や比較など、短く整理された回答のときにカードを選び、その下に一文を添えます。",
          "通常の返信はこれまでどおりテキストで、長い回答の扱いも変わりません。カードは現在 Slack のみです。カードのボタンはリンクを開くためのもので、操作は実行しません。",
        ],
      },
      "zh-CN": {
        title: "智能体可以在 Slack 中用卡片回答",
        changes: [
          "在 Slack 中，智能体现在可以用卡片回答：标题、几项关键信息、一张表格、一到两个图表、图片和链接按钮。当回答简短且有结构（例如状态汇报或对比）时，它会选择卡片，并在卡片下方附上一句文字。",
          "普通回复仍是纯文本，长回答的处理方式不变。卡片目前仅支持 Slack。卡片上的按钮只用于打开链接，不会执行操作。",
        ],
      },
    },
  },
  {
    version: "0.317.0",
    date: "2026-11-26",
    copy: {
      en: {
        title: "Maintenance",
        changes: ["An update to the software your agents run on. This version adds no new features."],
      },
      ja: {
        title: "メンテナンス",
        changes: ["エージェントを動かすソフトウェアを更新しました。このバージョンに新機能はありません。"],
      },
      "zh-CN": {
        title: "维护",
        changes: ["更新了智能体运行所依赖的软件。此版本不包含新功能。"],
      },
    },
  },
  {
    version: "0.316.0",
    date: "2026-11-26",
    copy: {
      en: {
        title: "Agents walk you through connecting Facebook",
        changes: [
          "An agent with the Facebook tools now guides you through connecting your Page in chat, one step per message: making your Meta app, adding the permissions, publishing the app and generating the token. Send a screenshot whenever your screen looks different, and it tells you where to press.",
          "The Facebook card then appears at the last step, for the App ID, App Secret and token. Those never go into a chat message.",
        ],
      },
      ja: {
        title: "Facebook の接続をエージェントが案内",
        changes: [
          "Facebook ツールを持つエージェントが、ページの接続をチャットで 1 ステップずつ案内します。Meta アプリの作成、権限の追加、アプリの公開、トークンの生成まで進めます。画面が違って見えるときはスクリーンショットを送ると、どこを押せばよいかを教えてくれます。",
          "最後のステップで Facebook カードが表示され、App ID・App Secret・トークンを入力します。これらをチャットのメッセージに書くことはありません。",
        ],
      },
      "zh-CN": {
        title: "智能体一步步带你连接 Facebook",
        changes: [
          "拥有 Facebook 工具的智能体现在会在聊天中一步一步引导你连接主页，每条消息一个步骤：创建 Meta 应用、添加权限、发布应用、生成令牌。屏幕看起来不一样时，发一张截图，它会告诉你该点哪里。",
          "最后一步会出现 Facebook 卡片，用来填写 App ID、App Secret 和令牌。这些都不会出现在聊天消息里。",
        ],
      },
    },
  },
  {
    version: "0.315.0",
    date: "2026-11-25",
    copy: {
      en: {
        title: "Google Ads Max can make the changes you confirm in chat",
        changes: [
          "Google Ads Max can now pause or enable a campaign, ad group, ad or keyword, change a budget or a manual CPC bid, add keywords and negative keywords, and apply or dismiss Google's recommendations. It first checks the whole set against your account without changing anything, shows you each change as before → after, and makes it only after you say yes in the chat.",
          "Limits it can't go past: up to 25 changes at a time, a budget or bid goes up at most 50% in one change, new keywords start paused, and shared budgets and bids under automated bidding are left alone. It never creates campaigns or ads, removes anything, or touches billing or conversion tracking.",
          "Changes are made only in a conversation a member started. In a task, Max writes up the changes for you to approve by replying in a chat with it. If the account changed after Max showed you a change, it checks again before doing anything.",
        ],
      },
      ja: {
        title: "Google 広告 Max が、チャットで確認した変更を行えるように",
        changes: [
          "Google 広告 Max は、キャンペーン・広告グループ・広告・キーワードの一時停止と再開、予算や手動 CPC の入札単価の変更、キーワードと除外キーワードの追加、Google の最適化案の適用と却下を行えるようになりました。まず何も変えずに変更全体をアカウントと照らして確認し、各変更を「変更前 → 変更後」で示し、チャットであなたが同意してから実行します。",
          "超えられない上限: 一度に 25 件まで、予算や入札単価の引き上げは 1 回の変更で 50% まで、新しいキーワードは一時停止の状態で追加、共有予算と自動入札の入札単価は変更しません。キャンペーンや広告の作成、削除、請求やコンバージョン設定の変更は行いません。",
          "変更は、メンバーが始めた会話の中でだけ行います。タスクでは、Max が変更案をまとめ、あなたが Max とのチャットで返信して承認します。Max が変更を示した後にアカウントが変わっていた場合は、何かする前に確認し直します。",
        ],
      },
      "zh-CN": {
        title: "Google Ads Max 可以执行你在聊天中确认的更改",
        changes: [
          "Google Ads Max 现在可以暂停或启用广告系列、广告组、广告和关键字，修改预算或手动每次点击费用出价，添加关键字和否定关键字，以及应用或忽略 Google 的优化建议。它会先在不做任何更改的情况下对照你的账号检查整组更改，逐条以“更改前 → 更改后”展示，在你于聊天中同意后才执行。",
          "不可超越的限制：一次最多 25 项更改，预算或出价单次最多上调 50%，新关键字以暂停状态添加，共享预算和自动出价下的出价不做更改。它不会创建广告系列或广告，不会删除任何内容，也不会改动结算或转化跟踪。",
          "更改只会在成员发起的对话中执行。在任务中，Max 会整理出更改方案，由你在与它的聊天中回复确认。如果 Max 展示更改后账号发生了变化，它会在执行任何操作前重新检查。",
        ],
      },
    },
  },
  {
    version: "0.314.0",
    date: "2026-11-25",
    copy: {
      en: {
        title: "Agents can post on a Facebook Page",
        changes: [
          "New Facebook tools let an agent post on a Facebook Page (text, a link with its preview, up to 10 photos or one video), read the Page's posts with their reactions, comments and shares, read and answer comments on the Page's posts, delete its posts, and change the Page's description, contact details, opening hours, cover photo and profile picture. They are what Facebook Fiona in Talent uses.",
          "The agent connects through a Meta app you own, with the Facebook card on its page, and posts as the Page. Facebook gives apps no way to post to a personal profile or a group.",
        ],
      },
      ja: {
        title: "エージェントが Facebook ページに投稿できるように",
        changes: [
          "新しい Facebook ツールで、エージェントが Facebook ページに投稿（テキスト、プレビュー付きのリンク、写真 10 枚まで、または動画 1 本）し、ページの投稿をリアクション・コメント・シェア数とともに読み、ページの投稿へのコメントを読んで返信し、投稿を削除し、ページの説明・連絡先・営業時間・カバー写真・プロフィール写真を変更できます。タレントの Facebook Fiona が使うツールです。",
          "エージェントは、エージェントのページにある Facebook カードから、ご自身の Meta アプリを通して接続し、ページとして投稿します。Facebook はアプリから個人のプロフィールやグループに投稿する方法を用意していません。",
        ],
      },
      "zh-CN": {
        title: "智能体可以在 Facebook 主页上发帖",
        changes: [
          "新的 Facebook 工具让智能体可以在 Facebook 主页上发帖（文字、带预览的链接、最多 10 张照片或 1 个视频），读取主页的帖子及其心情、评论和分享数据，读取并回复主页帖子下的评论，删除帖子，以及更改主页的简介、联系方式、营业时间、封面照片和头像。人才中的 Facebook Fiona 使用的就是这些工具。",
          "智能体通过你自己的 Meta 应用、在其页面上的 Facebook 卡片中连接，并以主页身份发帖。Facebook 不提供让应用发布到个人主页或小组的方式。",
        ],
      },
    },
  },
  {
    version: "0.313.0",
    date: "2026-11-24",
    copy: {
      en: {
        title: "Codex Ada uses the Codex on your Mac even when your agents run on an API key",
        changes: [
          "In the Mac app, Codex Ada now codes on the ChatGPT plan that Codex is signed in to on your Mac, whether “Run agents on this plan” in Settings → Providers is on or off. Before, Ada could use that plan only while the switch was on, and turning it on moves every agent onto the plan, so someone running their agents on an API key could not use Ada.",
          "When Codex on your Mac is not installed, is signed out, or is signed in with an API key, Ada now says which it is and what to do.",
          "Nothing changes in the cloud.",
        ],
      },
      ja: {
        title: "エージェントが API キーで動いていても、Codex Ada は Mac の Codex を使います",
        changes: [
          "Mac アプリで、Codex Ada は、Mac の Codex がサインインしている ChatGPT プランでコーディングするようになりました。「設定 → プロバイダー」の「このプランでエージェントを実行」がオンでもオフでも同じです。これまではオンのときだけ使え、オンにするとすべてのエージェントがプランに切り替わるため、エージェントを API キーで動かしている場合は Ada を使えませんでした。",
          "Mac の Codex がインストールされていない、サインアウトしている、または API キーでサインインしている場合は、Ada がどの状態かと、必要な操作を伝えます。",
          "クラウドでは変更はありません。",
        ],
      },
      "zh-CN": {
        title: "即使智能体用 API 密钥运行，Codex Ada 也会使用 Mac 上的 Codex",
        changes: [
          "在 Mac 应用中，Codex Ada 现在使用 Mac 上的 Codex 已登录的 ChatGPT 套餐来写代码，无论「设置 → 提供商」中的「用此套餐运行智能体」是否开启。此前只有开启时才能使用，而开启会把所有智能体都切换到该套餐，因此用 API 密钥运行智能体的人无法使用 Ada。",
          "如果 Mac 上的 Codex 未安装、已退出登录，或是用 API 密钥登录的，Ada 会说明是哪种情况以及该怎么做。",
          "云端没有变化。",
        ],
      },
    },
  },
  {
    version: "0.312.0",
    date: "2026-11-24",
    copy: {
      en: {
        title: "Long runs no longer show as errors in Audit",
        changes: [
          "In Audit → Traces, a run that takes longer than an hour no longer shows as Error, with the reason “abandoned”, while it is still working or after it has finished. Only a run that was cut short, because the agent computer restarted or stopped in the middle of it, shows that now, and it shows it as soon as the computer is running again instead of an hour later.",
          "Runs already shown that way that did finish are corrected after the update: every run still kept live (Settings → Data retention). Archived runs keep what they showed.",
        ],
      },
      ja: {
        title: "長時間の実行が監査でエラーと表示されなくなりました",
        changes: [
          "監査 → トレースで、1 時間を超える実行が、作業中や終わった後に、理由「abandoned」のエラーとして表示されることがなくなりました。この表示になるのは、エージェントコンピューターが途中で再起動・停止して中断された実行だけで、1 時間後ではなく、コンピューターが再び動き出した時点で表示されます。",
          "すでにこの表示になっていて、実際には終わっていた実行も、更新後に正しく表示されます。対象はライブで保持している実行（設定 → データの保持期間）で、アーカイブ済みの実行は表示が変わりません。",
        ],
      },
      "zh-CN": {
        title: "长时间运行不再在审计中显示为错误",
        changes: [
          "在 审计 → 追踪 中，超过一小时的运行，无论仍在工作还是已经结束，都不会再显示为原因为“abandoned”的错误。现在只有因智能体电脑中途重启或停止而被中断的运行才会这样显示，而且在电脑重新运行时就会显示，不用再等一小时。",
          "已经这样显示、但其实已经结束的运行，会在更新后改为正确显示：范围是仍在实时保留中的运行（设置 → 数据保留）。已归档的运行保持原样。",
        ],
      },
    },
  },
  {
    version: "0.311.0",
    date: "2026-11-24",
    copy: {
      en: {
        title: "Agents fill a Project Table in one step, and a long hand-off shows its progress",
        changes: [
          "An agent can now add many rows to a Project Table in one step: up to 2,000 at a time, written out in that step or read from a file it saved. Filling a table of 1,000 rows used to take an agent more than an hour, one row per step; it now takes seconds. If any row names a column the Table does not have, nothing is added and the agent is told which column, so trying again never adds rows twice.",
          "When an agent in a Project discussion or a group hands work to another agent, its reply now shows what that agent is doing and how many steps it, and any agents it asked in turn, have taken so far, updated while they work. Before, the reply showed the same line until the whole hand-off finished, which could take an hour.",
          "An agent waiting on a long hand-off is no longer stopped as unresponsive after 20 minutes while the agents it asked are still working.",
          "An agent keeping a to-do list for a long piece of work can now save it in Project discussions, groups and chat apps such as Lark. Before, saving it failed there, and the reply showed that step with a warning.",
        ],
      },
      ja: {
        title: "エージェントがプロジェクトのテーブルを一度に埋められるように。長い依頼の進み具合も表示",
        changes: [
          "エージェントが、プロジェクトのテーブルに複数の行を一度に追加できるようになりました。1 回で最大 2,000 行まで、その場で書いた行でも、保存したファイルからでも追加できます。これまでは 1 行ずつ追加していたため、1,000 行のテーブルを埋めるのに 1 時間以上かかることがありましたが、数秒で終わります。どれか 1 行でもテーブルにない列名を使っていると 1 行も追加せず、どの列名かをエージェントに伝えるので、やり直しても行が二重に追加されることはありません。",
          "プロジェクトのディスカッションやグループで、エージェントが別のエージェントに作業を依頼している間、その返信に、依頼先がいま何をしているかと、依頼先（とその先の依頼先）がこれまでに進めたステップ数が表示され、作業中に更新されるようになりました。これまでは依頼がすべて終わるまで、1 時間かかっても同じ表示のままでした。",
          "長い依頼を待っているエージェントが、依頼先がまだ作業中なのに、20 分たつと応答なしとして止められてしまうことがなくなりました。",
          "エージェントが長い作業のために付ける ToDo リストを、プロジェクトのディスカッション、グループ、Lark などのチャットアプリでも保存できるようになりました。これまではそこで保存に失敗し、返信にそのステップが警告付きで表示されていました。",
        ],
      },
      "zh-CN": {
        title: "智能体可以一次填好项目表格，长时间的委托也会显示进度",
        changes: [
          "智能体现在可以一次向项目表格添加多行：每次最多 2,000 行，可以直接写在这一步里，也可以从它保存的文件读取。以前只能一行一行地添加，填满 1,000 行的表格可能要一个多小时，现在只需几秒。只要有一行用了表格里没有的列名，就一行也不添加，并告诉智能体是哪个列名，所以重试时不会重复添加。",
          "在项目讨论或群组中，智能体把工作交给另一个智能体时，它的回复现在会显示对方正在做什么，以及对方（和对方再委托的智能体）到目前为止完成了多少个步骤，并在工作过程中更新。以前在整个委托完成之前，即使要一个小时，回复也一直显示同一行。",
          "等待长时间委托的智能体，不会再在被委托的智能体仍在工作时，因为 20 分钟没有动静而被当作无响应停止。",
          "智能体为长时间工作记下的待办清单，现在在项目讨论、群组以及 Lark 等聊天应用中也能保存。以前在这些地方保存会失败，回复里会显示这一步并带有警告。",
        ],
      },
    },
  },
  {
    version: "0.310.0",
    date: "2026-11-23",
    copy: {
      en: {
        title: "Another app can now pick the model for a reply, and see what the reply used",
        changes: [
          "An app that sends messages to your agents through the Agent OS API can now say which model answers a message. The agent runs that one reply as if it were set to that model, and goes back to its own model afterwards. The agent computer needs a key for that model provider in its Keychain.",
          "When an agent answers in another app through the Agent OS API, the agent computer now reports the tokens of that reply: input, output, and how much of the input came from the model provider cache. That app can read the totals and an estimated cost for each reply, each day, each agent and each person who asked, and charge its own users by what they used.",
        ],
      },
      ja: {
        title: "他のアプリが返信ごとにモデルを選び、使った量を確認できるように",
        changes: [
          "Agent OS API を通じてエージェントにメッセージを送るアプリが、そのメッセージに答えるモデルを指定できるようになりました。エージェントはその返信だけを指定されたモデルで実行し、その後は自分のモデルに戻ります。エージェントコンピューターのキーチェーンに、そのモデルの提供元のキーが必要です。",
          "エージェントが Agent OS API を通じて他のアプリで応答するとき、エージェントコンピューターがその返信で使ったトークン数（入力、出力、入力のうちモデル提供元のキャッシュから読まれた分）を報告するようになりました。そのアプリは、返信ごと・日ごと・エージェントごと・質問した人ごとの合計と概算費用を取得でき、利用量に応じて自社のユーザーに請求できます。",
        ],
      },
      "zh-CN": {
        title: "其他应用现在可以为每条回复选择模型，并查看用量",
        changes: [
          "通过 Agent OS API 向你的智能体发消息的应用，现在可以指定由哪个模型来回答这条消息。智能体只在这一条回复中使用指定的模型，之后回到自己的模型。智能体电脑的钥匙串里需要有该模型提供方的密钥。",
          "智能体通过 Agent OS API 在其他应用里回复时，智能体电脑现在会报告这条回复用掉的 token：输入、输出，以及输入中有多少来自模型提供方的缓存。该应用可以按回复、按天、按智能体、按提问的人读取合计和估算费用，并据此向自己的用户收费。",
        ],
      },
    },
  },
  {
    version: "0.309.0",
    date: "2026-11-21",
    copy: {
      en: {
        title: "A LINE agent answers again once a hand-over to your staff has ended",
        changes: [
          "Each message from a LINE customer now tells the agent whether that chat is with your staff. Once a hand-over has ended, after 3 hours with no message from the customer or when you switch the agent back on, the agent answers them as usual. Before, it could keep acting as if your staff still had the chat, stay silent, or tell the customer it would not answer.",
        ],
      },
      ja: {
        title: "LINE のエージェントが、スタッフへの引き継ぎが終わった後に再び返信するように",
        changes: [
          "LINE のお客さまからメッセージが届くたびに、その会話をスタッフが対応中かどうかがエージェントに伝わるようになりました。引き継ぎが終わった後（お客さまからメッセージがないまま 3 時間たったとき、またはエージェントを再開させたとき）は、通常どおり返信します。これまでは、スタッフが対応中のつもりで黙ったままになったり、お客さまに「回答を控えます」と伝えたりすることがありました。",
        ],
      },
      "zh-CN": {
        title: "转交员工结束后，LINE 智能体会再次回复",
        changes: [
          "现在 LINE 客户每发来一条消息，智能体都会得知这段对话是否正由员工处理。转交结束后（客户 3 小时没有发消息，或你让智能体恢复回复），智能体会照常回复。以前它可能仍以为员工在处理这段对话，于是保持沉默，或告诉客户它不会回答。",
        ],
      },
    },
  },
  {
    version: "0.308.0",
    date: "2026-11-20",
    copy: {
      en: {
        title: "Connect cards in another app no longer name who can finish them",
        changes: [
          "An agent answering in another app through the Agent OS API no longer says that only someone who manages it can complete a connect card. That app tells whoever presses the card how to finish, so the agent leaves it to the app.",
        ],
      },
      ja: {
        title: "他のアプリでの接続カードで、完了できる人を案内しなくなりました",
        changes: [
          "Agent OS API を通じて他のアプリで応答するエージェントが、接続カードについて「エージェントを管理する人だけが完了できる」と案内しなくなりました。カードを押した人への完了方法の案内はそのアプリが行うため、エージェントはアプリに任せます。",
        ],
      },
      "zh-CN": {
        title: "在其他应用里的连接卡片不再说明谁可以完成",
        changes: [
          "通过 Agent OS API 在其他应用里回答的智能体，不再说“只有管理它的人才能完成连接卡片”。点击卡片后如何完成由那个应用来说明，所以智能体把这件事交给应用。",
        ],
      },
    },
  },
  {
    version: "0.307.0",
    date: "2026-11-20",
    copy: {
      en: {
        title: "Files in conversations that happen in another app",
        changes: [
          "An agent answering in another app through the Agent OS API can now read the files sent with a message. Pictures are shown to it, every file is saved in its folder for it to open, and it can transcribe a voice note.",
          "It can send files back there too: a picture, an Excel, CSV, Word, PowerPoint or PDF file, or a long answer as a page. Each arrives as a file attached to its reply.",
        ],
      },
      ja: {
        title: "他のアプリでの会話でファイルを扱えるようになりました",
        changes: [
          "Agent OS API を通じて他のアプリで応答するエージェントが、メッセージと一緒に送られたファイルを読めるようになりました。画像はエージェントに表示され、すべてのファイルはエージェントが開けるようにフォルダに保存されます。音声メモの文字起こしもできます。",
          "エージェントからファイルを送ることもできます。画像、Excel、CSV、Word、PowerPoint、PDF、またはページにまとめた長い回答が、返信に添付されたファイルとして届きます。",
        ],
      },
      "zh-CN": {
        title: "在其他应用里的会话现在可以收发文件",
        changes: [
          "通过 Agent OS API 在其他应用里回答的智能体，现在可以读取随消息发来的文件：图片会直接给它看，所有文件都保存到它的文件夹里供它打开，语音消息可以转成文字。",
          "它也可以把文件发回去：图片、Excel、CSV、Word、PowerPoint、PDF，或者做成页面的长回答，都会作为回复的附件送达。",
        ],
      },
    },
  },
  {
    version: "0.306.0",
    date: "2026-11-19",
    copy: {
      en: {
        title: "Fork a chat from any reply",
        changes: [
          "Chats on this agent computer can be forked. Fork from this reply, under an agent's reply in a chat, starts a new chat with the same agent that holds the conversation up to that reply. The original chat stays as it was.",
          "The copy is made inside the agent computer. Files the agent made earlier are not copied: they stay in the original chat's folder, where the agent can still open them from the fork.",
        ],
      },
      ja: {
        title: "どの返信からでもチャットを分岐できます",
        changes: [
          "このエージェントコンピューターのチャットを分岐できるようになりました。チャットでエージェントの返信の下にある「この返信から新しいチャットに分岐」を押すと、その返信までの会話が入った、同じエージェントとの新しいチャットが始まります。元のチャットはそのまま残ります。",
          "会話のコピーはエージェントコンピューターの中で行われます。エージェントがそれまでに作ったファイルはコピーされません。元のチャットのフォルダに残り、分岐したチャットからもエージェントが開けます。",
        ],
      },
      "zh-CN": {
        title: "可以从任意一条回复分出新聊天",
        changes: [
          "这台智能体电脑上的聊天现在可以分出新聊天。在聊天里点击智能体回复下方的「从这条回复分出新聊天」，会开始一个与同一智能体的新聊天，其中包含到这条回复为止的对话。原来的聊天保持不变。",
          "对话在智能体电脑内部复制。智能体之前生成的文件不会被复制：它们留在原聊天的文件夹里，在分出的聊天中智能体仍然可以打开。",
        ],
      },
    },
  },
  {
    version: "0.305.0",
    date: "2026-11-19",
    copy: {
      en: {
        title: "Security fix: agents use only accounts that are theirs to use",
        changes: [
          "Fixed a security problem: when someone sent a message in another person's shared chat, an agent with no account of its own could act with an older Google, freee, GitHub or MCP connection of the person who started the chat. It now uses the sender's own, or the agent's.",
          "Fixed: an old Google Business Profile sign-in kept on the agent computer could be used by every agent there. Agents no longer read it, so each one uses only the Google Business Profile account connected to it.",
          "If a Google Business Profile agent says it is not connected after this update, connect the account on that agent's Connections tab.",
        ],
      },
      ja: {
        title: "セキュリティ修正：エージェントは使ってよいアカウントだけを使います",
        changes: [
          "セキュリティ上の問題を修正しました。他の人が共有したチャットでメッセージを送ると、自分のアカウントが接続されていないエージェントが、チャットを始めた人の以前の Google・freee・GitHub・MCP の接続で動くことがありました。今後は送った人自身の接続か、エージェントの接続を使います。",
          "修正：エージェントコンピューターに残っていた古い Google ビジネスプロフィールのサインインを、そこにいるどのエージェントも使えました。エージェントはこれを読まなくなり、それぞれ自分に接続された Google ビジネスプロフィールのアカウントだけを使います。",
          "この更新の後、Google ビジネスプロフィールのエージェントが未接続だと言う場合は、そのエージェントの「接続」タブでアカウントを接続してください。",
        ],
      },
      "zh-CN": {
        title: "安全修复：智能体只使用它可以使用的账号",
        changes: [
          "修复了一个安全问题：在别人共享的聊天里发消息时，没有连接自己账号的智能体，可能会用发起这段聊天的人以前的 Google、freee、GitHub 或 MCP 连接来工作。现在它使用发消息的人自己的连接，或智能体自己的连接。",
          "修复：智能体电脑上保留的旧 Google 商家资料登录，这台电脑上的每个智能体都能使用。智能体不再读取它，每个智能体只使用连接到它自己的 Google 商家资料账号。",
          "如果更新后 Google 商家资料智能体说尚未连接，请在该智能体的「连接」标签页里连接账号。",
        ],
      },
    },
  },
  {
    version: "0.304.0",
    date: "2026-11-19",
    copy: {
      en: {
        title: "Agents can listen to videos and m4a voice notes again",
        changes: [
          "Fixed: transcribing an .m4a, .mp4 or .mov file failed every time, so an agent could not read what is said in a video you attach, or in a voice note saved as m4a. The file was sent to the speech-to-text service under the wrong file type. It now transcribes, including a video's sound track.",
          "When the speech-to-text service does not accept a recording's format, such as a raw .aac file, the agent is now told so and converts the file or asks you for another one. Before, it was told the API key might be invalid.",
        ],
      },
      ja: {
        title: "動画と m4a のボイスメッセージを再び聞き取れるように",
        changes: [
          "修正：.m4a・.mp4・.mov ファイルの文字起こしが毎回失敗していたため、添付した動画や m4a で保存されたボイスメッセージの内容をエージェントが読み取れませんでした。ファイルが誤ったファイル形式として音声認識サービスに送られていたことが原因です。動画の音声も含めて、文字起こしできるようになりました。",
          "生の .aac ファイルなど、音声認識サービスが受け付けない形式の録音では、エージェントにその旨が伝わるようになり、ファイルを変換するか、別のファイルをお願いします。これまでは「API キーが無効かもしれない」と伝えられていました。",
        ],
      },
      "zh-CN": {
        title: "智能体又能听懂视频和 m4a 语音了",
        changes: [
          "修复：.m4a、.mp4、.mov 文件的转写每次都会失败，智能体因此无法读取你附上的视频或以 m4a 保存的语音消息里说了什么。原因是文件被以错误的文件类型发送给语音识别服务。现在可以转写了，包括视频的音轨。",
          "当语音识别服务不接受某种录音格式（例如原始 .aac 文件）时，智能体现在会被如实告知，并转换文件或请你换一个文件。此前它被告知的是 API 密钥可能无效。",
        ],
      },
    },
  },
  {
    version: "0.303.0",
    date: "2026-11-19",
    copy: {
      en: {
        title: "Connect accounts from a group",
        changes: [
          "When an agent in a group needs an account that is not connected yet, or you ask it to connect one, the connect card now appears under its reply in the group. Someone who manages that agent connects right there, and the agent carries on with the request. The same goes for putting an agent in Slack or Lark, or giving it a phone number.",
        ],
      },
      ja: {
        title: "グループからアカウントを接続",
        changes: [
          "グループ内のエージェントが未接続のアカウントを必要としたとき、または接続を頼まれたときに、接続カードがグループの返信の下に表示されるようになりました。そのエージェントを管理できる人がその場で接続すると、エージェントは依頼の続きを進めます。エージェントを Slack や Lark に追加する場合や、電話番号を設定する場合も同じです。",
        ],
      },
      "zh-CN": {
        title: "在群组里连接账号",
        changes: [
          "群组里的智能体需要尚未连接的账号，或者有人让它连接账号时，连接卡片现在会显示在它在群组里的回复下方。能管理该智能体的人在卡片上完成连接后，智能体会接着处理原来的请求。把智能体接入 Slack 或 Lark、为它设置电话号码也是一样。",
        ],
      },
    },
  },
  {
    version: "0.302.0",
    date: "2026-11-19",
    copy: {
      en: { title: "Post chat videos to TikTok", changes: ["Preview a video from your conversation and send the reviewed clip to TikTok as a direct post or an inbox draft."] },
      ja: { title: "チャットの動画を TikTok に投稿", changes: ["会話の動画をプレビューして、確認した動画を TikTok に投稿したり、受信トレイに下書きとして送ったりできます。"] },
      "zh-CN": { title: "将聊天视频发到 TikTok", changes: ["可以预览对话中的视频，再将确认过的视频发布到 TikTok 或作为草稿发送到收件箱。"] },
    },
  },
  {
    version: "0.301.0",
    date: "2026-11-18",
    copy: {
      en: {
        title: "Agents show the LINE card in chat",
        changes: [
          "An agent that runs a LINE Official Account shows the LINE connect card in chat when LINE isn't connected yet or you ask it to connect, so you paste the two values without leaving the conversation. Connecting there also connects its LINE channel.",
        ],
      },
      ja: {
        title: "LINE のカードをチャットに表示",
        changes: [
          "LINE 公式アカウントを運用するエージェントが、LINE が未接続のときや接続を頼まれたときに、チャット内に LINE の接続カードを表示するようになりました。会話から離れずに 2 つの値を貼り付けられ、そこで接続すると LINE チャネルもつながります。",
        ],
      },
      "zh-CN": {
        title: "在聊天中显示 LINE 卡片",
        changes: [
          "运营 LINE 官方账号的智能体，在 LINE 尚未连接或有人请它连接时，会在聊天中显示 LINE 连接卡片，不必离开对话即可粘贴两个值；在那里连接也会接通它的 LINE 渠道。",
        ],
      },
    },
  },
  {
    version: "0.300.0",
    date: "2026-11-18",
    copy: {
      en: {
        title: "A busy model can hand over to GPT-6.2",
        changes: [
          "When an agent's model is too busy to answer, the reply now tries GPT-6.2 Astra and GPT-6.2 Sol first, on the same API key or ChatGPT subscription, before the older models. An agent set to GPT-6.2 gets this hand-over too.",
        ],
      },
      ja: {
        title: "混み合ったモデルの代わりに GPT-6.2 も使うように",
        changes: [
          "エージェントのモデルが混み合っていて応答できないとき、同じ API キーまたは ChatGPT サブスクリプションで、まず GPT-6.2 Astra と GPT-6.2 Sol を試し、それから以前のモデルを試すようになりました。GPT-6.2 に設定したエージェントでも、この切り替えが働きます。",
        ],
      },
      "zh-CN": {
        title: "模型繁忙时也会改用 GPT-6.2",
        changes: [
          "当智能体使用的模型繁忙无法回复时，现在会在同一个 API 密钥或 ChatGPT 订阅上先尝试 GPT-6.2 Astra 和 GPT-6.2 Sol，再尝试较早的模型。设置为 GPT-6.2 的智能体也会这样切换。",
        ],
      },
    },
  },
  {
    version: "0.299.0",
    date: "2026-11-17",
    copy: {
      en: {
        title: "Your Project Manager can rename a Project",
        changes: [
          "Ask your Project Manager to rename a Project, or to change its description or icon, and it changes the Project itself instead of sending you to the Project's settings. Every agent that could create Projects can now do this too.",
          "It works only on a Project you own, the same rule as the Project's settings. Archiving and deleting a Project stay in the Project's settings.",
        ],
      },
      ja: {
        title: "プロジェクトマネージャーがプロジェクト名を変更できるように",
        changes: [
          "プロジェクトマネージャーに、プロジェクトの名前、説明、アイコンの変更を頼むと、プロジェクトの設定画面に案内するのではなく、自分で変更します。プロジェクトを作成できるエージェントはすべて、同じように変更できるようになりました。",
          "変更できるのは、あなたがオーナーのプロジェクトだけです（プロジェクトの設定画面と同じルールです）。プロジェクトのアーカイブと削除は、これまでどおりプロジェクトの設定画面から行います。",
        ],
      },
      "zh-CN": {
        title: "项目经理可以重命名项目",
        changes: [
          "让项目经理修改项目的名称、描述或图标，它会直接修改，而不是让你去项目设置里改。所有能创建项目的智能体现在也都能这样做。",
          "只能修改你是所有者的项目，与项目设置的规则相同。归档和删除项目仍在项目设置中操作。",
        ],
      },
    },
  },
  {
    version: "0.298.0",
    date: "2026-11-17",
    copy: {
      en: {
        title: "Agent computers stay fast after many agent edits",
        changes: [
          "Saving an agent no longer leaves the previous copy of every agent in memory. On an agent computer with many agents, a day of edits could fill its memory: replies were then answered one at a time, and the computer could restart in the middle of a reply.",
          "A message that waited for a busy agent computer now starts as soon as there is room. Before, a message that had waited more than two minutes failed at the moment it could have started.",
          "Agent computers with 8 GB or 16 GB of memory can now use up to half of it for the service that runs your agents, up from 2 GB and 4 GB. Smaller computers are unchanged.",
        ],
      },
      ja: {
        title: "エージェントを何度編集しても、エージェントコンピューターが遅くならないように",
        changes: [
          "エージェントを保存するたびに、すべてのエージェントの以前のコピーがメモリに残る問題を修正しました。エージェントの多いエージェントコンピューターでは、1 日編集を続けるとメモリがいっぱいになり、返信が一つずつしか処理されなくなったり、返信の途中でコンピューターが再起動したりすることがありました。",
          "混み合ったエージェントコンピューターで待っていたメッセージは、空きができしだい始まります。これまでは、2 分以上待ったメッセージが、始められるようになったその瞬間に失敗していました。",
          "メモリが 8 GB または 16 GB のエージェントコンピューターは、エージェントを動かすサービスにメモリの半分まで使えるようになりました（これまでは 2 GB と 4 GB まで）。それより小さいコンピューターは変わりません。",
        ],
      },
      "zh-CN": {
        title: "多次编辑智能体后，智能体电脑不再变慢",
        changes: [
          "修复了每次保存智能体后，所有智能体的旧副本都留在内存里的问题。在智能体较多的智能体电脑上，编辑一天就可能把内存占满：回复只能一个一个处理，电脑还可能在回复途中重启。",
          "在繁忙的智能体电脑上排队的消息，现在一有空位就会开始。此前，等待超过 2 分钟的消息会在本可以开始的那一刻失败。",
          "内存为 8 GB 或 16 GB 的智能体电脑，现在最多可以把一半内存用于运行智能体的服务（此前上限为 2 GB 和 4 GB）。更小的电脑不变。",
        ],
      },
    },
  },
  {
    version: "0.297.0",
    date: "2026-11-17",
    copy: {
      en: {
        title: "A LINE agent can hand one customer to your staff",
        changes: [
          "When a customer on LINE asks for a person, or the agent hands them to your team, the agent tells them staff will answer and then stops sending replies to that one customer, so your staff can answer from LINE Official Account Manager without the agent answering at the same time. Everyone else on the account is answered as usual.",
          "The agent still reads each message from that customer. It replies again only when it takes the chat back, which it does when the customer asks for the agent again or says your staff are done and asks something new. Nothing is shown as typing in the meantime.",
          "The hand-over ends 3 hours after the customer's last message, so the agent doesn't come back in the middle of a conversation with your staff. To end it sooner, ask the agent in its chat in Agent OS, which can also list who is with your staff.",
          "The agent knows what the customer wrote, but not what your staff replied: LINE doesn't share those messages with it. A reply it wrote but didn't send is marked as not sent in the conversation.",
        ],
      },
      ja: {
        title: "LINE のエージェントが、お客さま一人をスタッフに引き継げるように",
        changes: [
          "LINE のお客さまが担当者との会話を希望したときや、エージェントがチームに引き継いだとき、エージェントはスタッフが対応すると伝えたうえで、そのお客さま一人への返信を送らなくなります。スタッフが LINE Official Account Manager から返信しても、エージェントが同時に答えることはありません。ほかのお客さまには通常どおり返信します。",
          "エージェントはそのお客さまのメッセージを引き続き読みます。再び返信するのは会話を引き取ったときだけで、お客さまがエージェントとの会話を希望したときや、スタッフとのやり取りが終わって新しい質問をしたときに引き取ります。その間、入力中の表示も出ません。",
          "引き継ぎは、お客さまの最後のメッセージから 3 時間で終わります。スタッフとの会話の途中でエージェントが戻ってくることはありません。早めに終えたいときは、Agent OS でエージェントとのチャットからお願いしてください。スタッフが対応中のお客さまの一覧も確認できます。",
          "エージェントはお客さまが書いた内容はわかりますが、スタッフの返信は見られません。LINE はそのメッセージをエージェントに共有しないためです。エージェントが書いても送らなかった返信は、会話の中で「送信されていない」と示されます。",
        ],
      },
      "zh-CN": {
        title: "LINE 智能体可以把某位客户转交给员工",
        changes: [
          "当 LINE 上的客户要求人工服务，或智能体把客户转交给团队时，智能体会告诉对方由员工来回复，然后不再向这位客户发送回复，这样员工可以在 LINE Official Account Manager 中回复，而不会和智能体同时回答。该账号上的其他客户照常得到回复。",
          "智能体仍会读取这位客户的每条消息，只有在收回对话后才会再次回复：当客户要求和智能体对话，或表示员工已处理完并提出新问题时，它会收回对话。在此期间也不会显示“正在输入”。",
          "转交在客户最后一条消息 3 小时后结束，所以智能体不会在员工对话进行中插话。如需提前结束，请在 Agent OS 中通过与智能体的聊天提出，它也可以列出哪些客户正由员工处理。",
          "智能体知道客户写了什么，但看不到员工的回复：LINE 不会把这些消息提供给它。智能体写了但没有发送的回复，会在对话中标注为未发送。",
        ],
      },
    },
  },
  {
    version: "0.296.0",
    date: "2026-11-17",
    copy: {
      en: {
        title: "A LINE agent can answer in LINE groups",
        changes: [
          "An agent connected to LINE can now answer in the LINE groups its account is in. It answers only when someone @-mentions it, and anyone in the group can. It stays off until the agent's owner switches on Answer in groups in the agent's Channels tab, and the LINE channel's Allow bot to join group chats setting must be on as well.",
          "Each mention comes with what the group said since the agent last answered there. LINE can't be asked for earlier messages, so the agent computer keeps them itself: the text only, for at most a day and 200 messages, and removed once the agent has answered. An unsent message is removed too, and removing the bot from a group or switching group replies off deletes what was kept.",
          "In a group the agent has the same limited tools as with strangers in a 1-on-1 chat. It runs commands there only if its owner let it run commands for people outside the team.",
          "Every message posted in such a group wakes a sleeping agent computer, even when nobody mentions the agent. An answer goes out as a free reply; if a turn runs long, the rest is sent as messages that count once per group member against the account's monthly allowance.",
        ],
      },
      ja: {
        title: "LINE のエージェントが LINE グループで回答できるように",
        changes: [
          "LINE に接続したエージェントが、アカウントが参加している LINE グループで回答できるようになりました。回答するのは @メンションされたときだけで、グループの誰でもメンションできます。エージェントの所有者がエージェントの「チャネル」タブで「グループで回答」をオンにするまではオフのままです。LINE Developers コンソールで、チャネルがグループトークに参加できる設定（Allow bot to join group chats）もオンにする必要があります。",
          "メンションには、エージェントが前回そのグループで回答してから後のグループの発言が添えられます。LINE からは過去のメッセージを取得できないため、エージェントコンピューターが自分で保持します。保持するのはテキストだけで、最長 1 日・200 件まで、エージェントが回答したら削除します。送信取り消しされたメッセージも削除し、ボットがグループから退出させられたときやグループでの回答をオフにしたときは、保持していた内容を削除します。",
          "グループでは、1 対 1 のチャットで外部の人に応対するときと同じ限られたツールだけを使います。コマンドを実行するのは、所有者がチーム外の人のためのコマンド実行を許可している場合だけです。",
          "そのグループに投稿されたメッセージは、エージェントがメンションされていなくても、スリープ中のエージェントコンピューターを起こします。回答は無料の応答メッセージで送ります。ターンが長引いた場合、残りはアカウントの月間の送信数を、グループのメンバー 1 人につき 1 通として消費します。",
        ],
      },
      "zh-CN": {
        title: "LINE 智能体可以在 LINE 群组中回答",
        changes: [
          "连接到 LINE 的智能体现在可以在其账号所在的 LINE 群组中回答。只有被 @提及时才会回答，群组中的任何人都可以提及它。在智能体的所有者于智能体的“渠道”标签页中开启“在群组中回答”之前，它保持关闭；还需要在 LINE Developers 控制台中开启允许该渠道加入群聊的设置（Allow bot to join group chats）。",
          "每次提及都会附上自智能体上次在该群组回答以来群组里的发言。LINE 无法再次获取之前的消息，所以由智能体电脑自己保存：只保存文字，最多一天、200 条，智能体回答后即删除。撤回的消息也会删除；机器人被移出群组或关闭群组回答时，会删除已保存的内容。",
          "在群组中，智能体只能使用与在一对一聊天中接待外部人员时相同的有限工具。只有当所有者允许它为团队外的人运行命令时，它才会在群组中运行命令。",
          "在这样的群组中发布的每条消息，即使没有人提及智能体，也会唤醒休眠中的智能体电脑。回答以免费的回复消息发送；如果一轮耗时较长，其余部分会按群组成员人数，每人计一条，计入账号的每月发送额度。",
        ],
      },
    },
  },
  {
    version: "0.295.0",
    date: "2026-11-17",
    copy: {
      en: {
        title: "A public LINE or iMessage agent can look answers up in Lark",
        changes: [
          "On a LINE or iMessage account open to anyone, the agent's owner can now let the agent run commands for the people who write there. A support agent can then read the team's Lark docs as its Lark bot and answer from them. It stays off until the owner switches it on in the agent's Channels tab.",
          "Each person's commands run in a sandbox that holds their own folder and the Lark bot's sign-in, and nothing else of the agent: not its other files and sign-ins, not its Projects, not what other people sent. A command stops after three minutes, and nothing keeps running in the background.",
          "Anyone on that account can ask for whatever the bot can reach in Lark, so limit the bot's permissions in Lark before switching this on.",
          "Security: someone outside the team can no longer start a Lark sign-in on an agent from a public LINE, iMessage or email conversation.",
        ],
      },
      ja: {
        title: "公開の LINE・iMessage エージェントが Lark で調べて回答できるように",
        changes: [
          "誰でも連絡できる LINE や iMessage のアカウントで、エージェントの所有者は、連絡してきた人のためにエージェントがコマンドを実行することを許可できるようになりました。サポート用のエージェントは、Lark ボットとしてチームの Lark ドキュメントを読み、その内容から回答できます。所有者がエージェントの「チャネル」タブでオンにするまではオフのままです。",
          "コマンドは相手ごとのサンドボックスで動きます。そこにあるのは相手自身のフォルダーと Lark ボットのサインインだけで、エージェントのほかのファイルやサインイン、プロジェクト、ほかの人が送ったファイルはありません。コマンドは 3 分で止まり、バックグラウンドで動き続けるものはありません。",
          "そのアカウントに連絡できる人は、ボットが Lark で見られるものを何でも尋ねられます。オンにする前に、Lark 側でボットの権限を絞ってください。",
          "セキュリティ: チーム外の人が、公開の LINE・iMessage・メールの会話からエージェントに Lark のサインインを始めさせることはできなくなりました。",
        ],
      },
      "zh-CN": {
        title: "公开的 LINE 或 iMessage 智能体可以在 Lark 中查找答案",
        changes: [
          "在任何人都能联系的 LINE 或 iMessage 账号上，智能体的所有者现在可以允许智能体为来联系的人运行命令。客服智能体就能以 Lark 机器人的身份读取团队的 Lark 文档，并据此回答。在所有者于智能体的“渠道”标签页中开启之前，它保持关闭。",
          "每个人的命令都在各自的沙盒中运行，其中只有对方自己的文件夹和 Lark 机器人的登录，没有智能体的其他文件和登录、它的项目，也没有其他人发来的文件。命令运行三分钟后会停止，也不会有任何东西在后台继续运行。",
          "能联系该账号的人，可以询问机器人在 Lark 中能访问的任何内容，所以开启前请先在 Lark 中限制机器人的权限。",
          "安全：团队外的人无法再通过公开的 LINE、iMessage 或邮件对话，让智能体发起 Lark 登录。",
        ],
      },
    },
  },
  {
    version: "0.294.0",
    date: "2026-11-16",
    copy: {
      en: {
        title: "Meeting minutes come with the full transcript",
        changes: [
          "Meeting Minutes Emma now hands over two Markdown files in your Drive after every meeting: the minutes, and the full transcript with timestamps and the names she is sure of in place of the speaker numbers.",
          "Her reply still lists the decisions and action items. Emma moves to version 1.1.0 by herself; if someone edited her instructions, update her from the Talent pool.",
        ],
      },
      ja: {
        title: "議事録に全文の文字起こしが付くように",
        changes: [
          "議事録 Emma は会議ごとに、二つの Markdown ファイルをドライブにお渡しするようになりました。議事録と、タイムスタンプ付きの全文の文字起こしです。文字起こしでは、確かな人の話者番号を名前に置き換えます。",
          "返信には引き続き決定事項と ToDo を載せます。Emma は自動でバージョン 1.1.0 に更新されます。指示を編集している場合は、タレントプールから更新してください。",
        ],
      },
      "zh-CN": {
        title: "会议纪要附带完整转写稿",
        changes: [
          "会议纪要 Emma 现在每次会议后都会在你的云盘里交付两个 Markdown 文件：会议纪要，以及带时间戳的完整转写稿；能确定的人，转写稿里会用名字代替说话人编号。",
          "回复里仍会列出决议事项和待办事项。Emma 会自动更新到 1.1.0 版本；如果有人修改过她的指令，请在人才库中手动更新。",
        ],
      },
    },
  },
  {
    version: "0.293.0",
    date: "2026-11-16",
    copy: {
      en: {
        title: "Support for more WeChat voice recordings",
        changes: [
          "WeChat voice messages in Tencent's raw Opus format can now be opened for transcription when WeChat supplies no text. These recordings previously prompted the agent to ask you to type instead.",
          "Transcription still requires an OpenAI API key in Settings → Keychain that the agent is allowed to use.",
        ],
      },
      ja: {
        title: "WeChat 音声メッセージの対応形式を追加",
        changes: [
          "WeChat がテキストを付けない場合、Tencent 独自の Opus 形式の音声メッセージも文字起こし用に開けるようになりました。これまでは、この形式の録音を受け取ると、エージェントは文字で送り直すよう頼んでいました。",
          "文字起こしには引き続き「設定 → キーチェーン」に、エージェントが利用できる OpenAI API キーが必要です。",
        ],
      },
      "zh-CN": {
        title: "支持更多微信语音格式",
        changes: [
          "微信没有附带文字时，腾讯原始 Opus 格式的语音消息现在也能打开并转写。此前，收到这种格式的录音时，智能体会请你改用文字发送。",
          "转写仍需要在「设置 → 钥匙串」中配置智能体有权使用的 OpenAI API 密钥。",
        ],
      },
    },
  },
  {
    version: "0.292.0",
    date: "2026-11-16",
    copy: {
      en: {
        title: "Sign-in on the agent computer is for Claude Code and GitHub only",
        changes: [
          "The agent computer no longer carries the ChatGPT one-time-code sign-in that was added in 0.289.0 and never offered on any screen. ChatGPT connects as before: from Settings in the cloud, and from the Codex already signed in on your Mac in the Mac app.",
          "Nothing changes in how Claude Code Cody, Codex Ada or the finished-run notice work.",
        ],
      },
      ja: {
        title: "エージェントコンピューター上でのサインインは Claude Code と GitHub のみに",
        changes: [
          "0.289.0 で追加され、どの画面からも提供されていなかった ChatGPT のワンタイムコードによるサインインを、エージェントコンピューターから削除しました。ChatGPT の接続方法はこれまでどおりです。クラウドでは設定から、Mac アプリでは Mac でサインイン済みの Codex から接続します。",
          "Claude Code Cody、Codex Ada、実行完了の通知の動作に変更はありません。",
        ],
      },
      "zh-CN": {
        title: "智能体电脑上的登录仅用于 Claude Code 和 GitHub",
        changes: [
          "0.289.0 加入但从未在任何页面提供的 ChatGPT 一次性代码登录，已从智能体电脑中移除。ChatGPT 的连接方式不变：云端在设置中连接，Mac 应用使用你 Mac 上已登录的 Codex。",
          "Claude Code Cody、Codex Ada 和运行结束通知的工作方式没有变化。",
        ],
      },
    },
  },
  {
    version: "0.291.0",
    date: "2026-11-16",
    copy: {
      en: {
        title: "WeChat voice messages are understood even when WeChat sends no text",
        changes: [
          "When WeChat delivers a voice message without its own text, the agent computer now downloads the recording and the agent transcribes it, then answers as if you had typed it. Before, the agent asked you to type instead.",
          "Transcription uses the OpenAI API key in Settings → Keychain and is billed by OpenAI per minute of audio. Without a key, the agent says it could not hear the message.",
          "Voice messages that arrive with WeChat's own text work as before, with no transcription cost.",
        ],
      },
      ja: {
        title: "WeChat がテキストを付けない音声メッセージも理解できるように",
        changes: [
          "WeChat が音声メッセージを独自のテキストなしで届けた場合、エージェントコンピューターが録音をダウンロードし、エージェントが文字起こしして、入力された文章と同じように答えるようになりました。これまでは、文字で送り直すよう頼んでいました。",
          "文字起こしには「設定 → キーチェーン」の OpenAI API キーを使い、音声 1 分ごとに OpenAI から課金されます。キーがない場合、エージェントは聞き取れなかったと伝えます。",
          "WeChat 自身のテキストが付いた音声メッセージはこれまでどおりで、文字起こしの費用はかかりません。",
        ],
      },
      "zh-CN": {
        title: "微信没有附带文字的语音消息，智能体也能听懂",
        changes: [
          "微信送来的语音消息没有附带它自己的文字时，智能体电脑现在会下载录音，由智能体转写成文字，再像你打字发送一样回答。以前，智能体会请你改用文字发送。",
          "转写使用「设置 → 钥匙串」中的 OpenAI API 密钥，由 OpenAI 按音频分钟计费。没有密钥时，智能体会说它没能听到这条消息。",
          "附带微信自己文字的语音消息照常使用，不产生转写费用。",
        ],
      },
    },
  },
  {
    version: "0.290.0",
    date: "2026-11-16",
    copy: {
      en: {
        title: "WeChat agents send files and screenshots into the chat",
        changes: [
          "In WeChat, an agent now sends the file you ask for into the chat itself: an Excel workbook, PDF, Word or PowerPoint file arrives as a WeChat file, a picture as a photo and an MP4 as a video, up to 20 MB each. Before, it sent a download link that needed signing in to Agent OS. It still sends a link when a file is larger or WeChat does not take it.",
          "Ask an agent in WeChat for a screenshot of the page it has open, and it sends the picture into the chat.",
          "This works for every agent connected to WeChat, with nothing to set up.",
        ],
      },
      ja: {
        title: "WeChat のエージェントがファイルとスクリーンショットをチャットに送信",
        changes: [
          "WeChat では、頼んだファイルをエージェントがチャットに直接送るようになりました。Excel ブック、PDF、Word、PowerPoint は WeChat のファイルとして、画像は写真として、MP4 は動画として届きます（1 つ 20 MB まで）。これまでは、Agent OS へのサインインが必要なダウンロードリンクを送っていました。ファイルがそれより大きいときや、WeChat が受け付けないときは、引き続きリンクを送ります。",
          "WeChat でエージェントに、開いているページのスクリーンショットを頼むと、その画像をチャットに送ります。",
          "WeChat に接続したすべてのエージェントで使えます。設定は不要です。",
        ],
      },
      "zh-CN": {
        title: "微信里的智能体可以把文件和截图直接发到聊天中",
        changes: [
          "在微信中，你要的文件现在由智能体直接发到聊天里：Excel 工作簿、PDF、Word 和 PowerPoint 以微信文件发送，图片以照片发送，MP4 以视频发送，每个最大 20 MB。以前它发送的是需要登录 Agent OS 的下载链接。文件更大或微信不接收时，仍会发送链接。",
          "在微信里请智能体截取它正在打开的网页，它会把截图发到聊天中。",
          "所有接入微信的智能体都可以这样做，无需任何设置。",
        ],
      },
    },
  },
  {
    version: "0.289.0",
    date: "2026-11-16",
    copy: {
      en: {
        title: "Claude Code and GitHub sign in on the agent computer in the Mac app, and a notice when a long run finishes",
        changes: [
          "In the Mac app, Claude Code and GitHub are signed in on the agent computer itself. The tool prints a link, or a link and a one-time code; you approve on the vendor's own page; the tool keeps the sign-in in its own files on the agent computer and renews it itself. Agent OS stores no token for it. The sign-in runs in a sandbox of its own that holds nothing but that tool's settings folder.",
          "Claude Code Cody runs on whichever the agent has: the token pasted on its Claude Code card, as before, or Claude Code's own sign-in made from that card in the Mac app.",
          "Claude Code Cody and Codex Ada can ask to be woken when a long background run finishes. They end their turn instead of checking every 30 seconds, and when the run ends they get one new turn in the same chat with its exit code and the end of its output. The agent computer stays awake while such a run is going. A run you stopped, or the agent killed, starts no follow-up. In chats in the Agent OS app only.",
        ],
      },
      ja: {
        title: "Mac アプリで Claude Code と GitHub がエージェントコンピューター上でサインインし、長い実行の完了が通知されるように",
        changes: [
          "Mac アプリでは、Claude Code と GitHub にエージェントコンピューター上でサインインします。ツールがリンク、またはリンクとワンタイムコードを表示し、提供元のページで承認すると、サインイン情報はエージェントコンピューター上のそのツール自身のファイルに保持され、更新もツール自身が行います。Agent OS はそのトークンを保存しません。サインインは、そのツールの設定フォルダーだけが入った専用のサンドボックスで実行されます。",
          "Claude Code Cody は、エージェントが持っている方で動きます。これまでどおり Claude Code カードに貼り付けたトークン、または Mac アプリでそのカードから行った Claude Code 自身のサインインです。",
          "Claude Code Cody と Codex Ada は、長いバックグラウンド実行が終わったら起こしてもらうよう頼めるようになりました。30 秒ごとに確認する代わりにターンを終え、実行が終わると、終了コードと出力の末尾が付いた新しいターンが同じチャットで 1 回始まります。その実行中、エージェントコンピューターはスリープしません。ユーザーが停止した実行や、エージェントが終了させた実行では、フォローアップは始まりません。Agent OS アプリ内のチャットでのみ使えます。",
        ],
      },
      "zh-CN": {
        title: "在 Mac 应用中，Claude Code 和 GitHub 在智能体电脑上登录；长时间运行结束时会收到通知",
        changes: [
          "在 Mac 应用中，Claude Code 和 GitHub 直接在智能体电脑上登录。工具会显示一个链接，或一个链接加一次性代码；你在提供方自己的页面上完成授权；登录信息由该工具保存在智能体电脑上它自己的文件中，并由它自己续期。Agent OS 不为此存储任何令牌。登录过程在专用的沙箱中运行，沙箱里只有该工具的设置文件夹。",
          "Claude Code Cody 使用智能体拥有的那一种：像以前一样粘贴在 Claude Code 卡片上的令牌，或在 Mac 应用中通过该卡片完成的 Claude Code 自己的登录。",
          "Claude Code Cody 和 Codex Ada 现在可以要求在长时间的后台运行结束时被唤醒。它们会结束本轮，而不是每 30 秒查看一次；运行结束后，它们会在同一个聊天中得到新的一轮，其中带有退出码和输出的末尾。这样的运行进行期间，智能体电脑保持唤醒。你停止的运行，或智能体终止的运行，不会触发后续跟进。仅适用于 Agent OS 应用内的聊天。",
        ],
      },
    },
  },
  {
    version: "0.288.0",
    date: "2026-11-16",
    copy: {
      en: {
        title: "Agents can use 47 figure types in chat and Pages",
        changes: [
          "Agents receive guidance for all 47 figure types, including charts, diagrams, boards, calendars, and clocks. A complete reference with examples is available to every agent and to scheduled or delegated work that writes Project Pages.",
          "Figures are used when they clarify an answer, with context and a stated basis for subjective ratings. Replies in connected messaging services continue to use those services' own formatting.",
        ],
      },
      ja: {
        title: "エージェントがチャットとページで47種類の図表を使えるように",
        changes: [
          "グラフ、図、ボード、カレンダー、時計など、47種類の図表の使い方を案内します。すべてのエージェントが例付きのリファレンスを読めるほか、定期タスクや委任された作業でプロジェクトのページを書く場合にも利用できます。",
          "回答が分かりやすくなる場合に説明文を添えて図表を使い、主観的な評価には根拠を示します。接続したメッセージサービスへの返答では、引き続き各サービスに合った書式を使います。",
        ],
      },
      "zh-CN": {
        title: "智能体可以在聊天和页面中使用47种图表",
        changes: [
          "智能体可获得全部47种图表的使用指引，包括图形、流程图、看板、日历和时钟。所有智能体均可读取带有示例的完整参考，定时任务和受委派的工作在编写项目页面时也可使用。",
          "智能体会在有助于理解回答时使用图表，附上说明，并交代主观评分的依据。通过已连接的消息服务回复时，仍使用各服务自己的格式。",
        ],
      },
    },
  },
  {
    version: "0.287.0",
    date: "2026-11-15",
    copy: {
      en: {
        title: "Run logs are kept for 5 days, then deleted",
        changes: [
          "Each run writes a log that the app reads to show the reply while it is being written. The agent computer now deletes a log 5 days after its run and no longer backs logs up to cloud storage. Nothing in the app could open those backups, and on a busy agent computer the logs had grown to tens of GB of local storage. The first start on this version deletes the logs older than 5 days.",
          "A run that is still going, or waiting for your approval, keeps its log however long it takes. Replies and their steps stay in the chat as before.",
        ],
      },
      ja: {
        title: "実行ログは 5 日間保持した後に削除されるように",
        changes: [
          "実行ごとに書き込まれるログは、返答の作成中にアプリが表示に使うものです。エージェントコンピューターは実行から 5 日後にログを削除するようになり、クラウドストレージへのバックアップも行わなくなりました。これらのバックアップはアプリから開く手段がなく、利用の多いエージェントコンピューターではログがローカルストレージの数十 GB を占めていました。このバージョンでの最初の起動時に、5 日より古いログが削除されます。",
          "実行中の実行や承認待ちの実行は、どれだけ時間がかかってもログが保持されます。返答とそのステップはこれまでどおりチャットに残ります。",
        ],
      },
      "zh-CN": {
        title: "运行日志保留 5 天后删除",
        changes: [
          "每次运行都会写入日志，应用在回复生成过程中读取它来显示回复。智能体电脑现在会在运行 5 天后删除日志，也不再把日志备份到云存储。应用无法打开这些备份，而在一台使用频繁的智能体电脑上，日志已占用数十 GB 本地存储。以此版本首次启动时，会删除超过 5 天的日志。",
          "仍在进行或等待你批准的运行，无论持续多久都会保留其日志。回复及其步骤会像以前一样保留在聊天中。",
        ],
      },
    },
  },
  {
    version: "0.286.0",
    date: "2026-11-15",
    copy: {
      en: {
        title: "Chats stay small when an agent reads pictures",
        changes: [
          "When an agent opens a picture or a PDF from its files, the chat now keeps a pointer to the file instead of two copies of the file inside the message. On one busy agent computer, half a percent of the messages held two thirds of the chat database this way, so new messages are now much smaller.",
          "Older messages are converted the same way once, when the agent computer first starts on this version, wherever the same file is still in the agent's files. The space they free goes back to local storage. That first start can take a little longer than usual.",
          "Nothing changes in what you see. When you ask a follow-up question, the agent still sees a picture from the last exchange: it is loaded back from the file. If the file was changed or removed in the meantime, the agent is told to open it again.",
        ],
      },
      ja: {
        title: "エージェントが画像を読んでもチャットが大きくならないように",
        changes: [
          "エージェントが自分のファイルから画像や PDF を開いたとき、チャットにはファイルの中身を 2 回分保存する代わりに、ファイルの場所だけを保存するようになりました。利用の多いあるエージェントコンピューターでは、メッセージの 0.5% がチャットのデータベースの 3 分の 2 を占めていたため、新しいメッセージは大幅に小さくなります。",
          "以前のメッセージも、エージェントコンピューターがこのバージョンで初めて起動したときに一度だけ同じように変換されます（同じファイルがエージェントのファイルに残っている場合）。空いた容量はローカルストレージに戻ります。この最初の起動はいつもより少し時間がかかることがあります。",
          "画面に表示される内容は変わりません。続けて質問したときも、エージェントは直前のやり取りの画像を見ることができます。画像はファイルから読み直されます。その間にファイルが変更または削除されていた場合は、ファイルを開き直すようエージェントに伝えられます。",
        ],
      },
      "zh-CN": {
        title: "智能体读取图片时聊天记录不再变大",
        changes: [
          "智能体从自己的文件中打开图片或 PDF 时，聊天记录现在只保存文件的位置，而不是在消息里保存两份文件内容。在一台使用频繁的智能体电脑上，0.5% 的消息占了聊天数据库的三分之二，因此新消息会小很多。",
          "之前的消息会在智能体电脑首次以此版本启动时按同样方式转换一次（前提是同一文件仍在智能体的文件中），释放的空间会还给本地存储。这次首次启动可能比平时稍慢。",
          "你看到的内容没有变化。继续追问时，智能体仍然能看到上一轮的图片：图片会从文件重新读取。如果文件在此期间被修改或删除，智能体会被告知重新打开该文件。",
        ],
      },
    },
  },
  {
    version: "0.285.0",
    date: "2026-11-14",
    copy: {
      en: {
        title: "See when an agent updates its memory",
        changes: [
          "When an agent writes something to its memory while replying in a group, a Project discussion or a Lark chat, the steps of the reply now show “Updating memory”. Before, memory writes never showed there, so you could not tell from a reply whether the agent had noted anything.",
          "The step shows only that the agent updated its memory, never what it wrote. A reply in which the agent only updates its memory and does not answer still posts nothing.",
        ],
      },
      ja: {
        title: "エージェントのメモリ更新が見えるように",
        changes: [
          "グループ、プロジェクトのディスカッション、Lark のチャットで、エージェントが返答中にメモリへ書き込むと、返答のステップに「メモリを更新」と表示されるようになりました。これまではそこにメモリへの書き込みが表示されず、エージェントが何かを記録したかどうかを返答から見分けられませんでした。",
          "表示されるのはメモリを更新したことだけで、書き込んだ内容は表示されません。エージェントがメモリを更新しただけで返答しなかった場合は、これまでどおり何も投稿されません。",
        ],
      },
      "zh-CN": {
        title: "可以看到智能体何时更新记忆",
        changes: [
          "在群组、项目讨论或 Lark 聊天中，智能体在回复过程中写入记忆时，回复的步骤中现在会显示“更新记忆”。此前，这些地方从不显示记忆写入，无法从回复看出智能体是否记下了什么。",
          "步骤只显示智能体更新了记忆，不会显示写入的内容。如果智能体只更新了记忆而没有回答，仍然不会发布任何内容。",
        ],
      },
    },
  },
  {
    version: "0.284.0",
    date: "2026-11-14",
    copy: {
      en: {
        title: "Steer a reply while the agent is still working",
        changes: [
          "A message sent in the web app while an agent is replying can now join that reply. The agent reads it at its next step, after the action it is in the middle of, and carries on with it in mind. Before, the message always waited until the reply ended.",
          "If the reply ends, or you press Stop, before the agent has read the message, the message is not lost: it is sent as your next message.",
        ],
      },
      ja: {
        title: "返答中のエージェントにメッセージを伝えられるように",
        changes: [
          "エージェントの返答中に Web アプリから送ったメッセージを、その返答に加えられるようになりました。エージェントは実行中の操作が終わった次のステップでメッセージを読み、それを踏まえて続けます。これまでは、返答が終わるまで必ず待機していました。",
          "エージェントが読む前に返答が終わった場合や停止を押した場合も、メッセージは失われません。次のメッセージとして送信されます。",
        ],
      },
      "zh-CN": {
        title: "在智能体仍在工作时引导它的回复",
        changes: [
          "在智能体回复期间从 Web 应用发送的消息，现在可以加入这次回复。智能体会在当前操作完成后的下一步读取它，并据此继续。此前，消息总是要等到回复结束。",
          "如果在智能体读取之前回复已结束，或者你按了停止，消息不会丢失：它会作为你的下一条消息发送。",
        ],
      },
    },
  },
  {
    version: "0.283.0",
    date: "2026-11-14",
    copy: {
      en: {
        title: "Security: no commands without the sandbox",
        changes: [
          "Security fix: if an agent computer's command sandbox cannot start, agents now run no commands and open no files until it works again, instead of running them with no sandbox. The agent says so in chat. Restarting the agent computer from Settings → Overview normally fixes it.",
        ],
      },
      ja: {
        title: "セキュリティ: サンドボックスなしではコマンドを実行しない",
        changes: [
          "セキュリティ修正: エージェントコンピューターのコマンドサンドボックスが起動できない場合、エージェントはサンドボックスなしで実行する代わりに、復旧するまでコマンドの実行とファイルの操作を行わなくなりました。エージェントはチャットでその旨を伝えます。通常は「設定 → 概要」からエージェントコンピューターを再起動すると解消します。",
        ],
      },
      "zh-CN": {
        title: "安全：没有沙盒就不运行命令",
        changes: [
          "安全修复：如果智能体电脑的命令沙盒无法启动，智能体在其恢复之前不再运行命令或打开文件，而不是在没有沙盒的情况下运行。智能体会在对话中说明这一点。通常在「设置 → 概览」中重启智能体电脑即可解决。",
        ],
      },
    },
  },
  {
    version: "0.282.0",
    date: "2026-11-14",
    copy: {
      en: {
        title: "Security: two agents can no longer share one set of keys",
        changes: [
          "Security fix: a new agent can no longer take a slug with two hyphens in a row (for example `browser--1a2b`). Such a slug shared its saved keys and website sign-ins with the agent `browser-1a2b`. Existing agents are not affected.",
          "Security fix: saving an agent always applies to the agent being edited, never to another agent named inside the request.",
        ],
      },
      ja: {
        title: "セキュリティ: 2 つのエージェントが同じキーを共有しないように",
        changes: [
          "セキュリティ修正: 新しいエージェントは、ハイフンが 2 つ続くスラッグ（例: `browser--1a2b`）を使えなくなりました。こうしたスラッグは、保存済みのキーやウェブサイトのサインイン情報をエージェント `browser-1a2b` と共有していました。既存のエージェントには影響しません。",
          "セキュリティ修正: エージェントの保存は、常に編集中のエージェントに適用されます。リクエスト内で名指しされた別のエージェントには適用されません。",
        ],
      },
      "zh-CN": {
        title: "安全：两个智能体不再共用同一套密钥",
        changes: [
          "安全修复：新建的智能体不能再使用含有两个连续连字符的标识（例如 `browser--1a2b`）。这样的标识会与智能体 `browser-1a2b` 共用已保存的密钥和网站登录信息。现有智能体不受影响。",
          "安全修复：保存智能体时，始终只应用到正在编辑的智能体，不会应用到请求中指明的其他智能体。",
        ],
      },
    },
  },
  {
    version: "0.281.0",
    date: "2026-11-14",
    copy: {
      en: {
        title: "Security: a limit on wrong pairing codes",
        changes: [
          "Security fix: when someone links a LINE or iMessage account with a pairing code, the agent stops checking codes for ten minutes after 5 wrong ones from the same sender, or 20 across everyone messaging that agent. Before, a stranger could keep guessing codes.",
          "If the command sandbox fails its check when an agent computer starts, the check is tried again twice, and a failure is reported as an error instead of only being logged.",
        ],
      },
      ja: {
        title: "セキュリティ: ペアリングコードの入力ミス回数に上限",
        changes: [
          "セキュリティ修正: LINE や iMessage のアカウントをペアリングコードで連携するとき、同じ送信者から 5 回、またはそのエージェントにメッセージを送る全員の合計で 20 回間違えると、エージェントは 10 分間コードの確認を停止します。これまでは、第三者がコードを推測し続けることができました。",
          "エージェントコンピューターの起動時にコマンドサンドボックスの確認が失敗した場合、あと 2 回再試行し、それでも失敗したときはログに残すだけでなくエラーとして報告するようになりました。",
        ],
      },
      "zh-CN": {
        title: "安全：限制配对码的错误次数",
        changes: [
          "安全修复：通过配对码关联 LINE 或 iMessage 账号时，同一发送者输错 5 次，或向该智能体发消息的所有人合计输错 20 次后，智能体会在 10 分钟内停止校验配对码。此前，陌生人可以不断猜测配对码。",
          "智能体电脑启动时，如果命令沙盒的检查失败，会再重试两次；仍然失败时会作为错误上报，而不只是写入日志。",
        ],
      },
    },
  },
  {
    version: "0.280.0",
    date: "2026-11-14",
    copy: {
      en: {
        title: "Security: reserved key names, and fewer tools on visitor turns",
        changes: [
          "Security fix: Keychain no longer saves a key under a name the agent computer uses for its own settings, such as `PATH`, `APP_URL` or `OPENAI_BASE_URL`. Before, a key with such a name could change how the agent computer itself runs or where it sends its requests. A key saved earlier under one of these names stays listed and can be removed, and no longer has any effect.",
          "Security fix: the AgentMail region setting (`AGENTMAIL_API_URL`) accepts AgentMail's own two addresses only.",
          "Security fix: when an agent answers a visitor (email, or LINE and iMessage open to anyone), it can no longer read the team's groups, create a group or create an agent. It can still post a hand-off to a group.",
        ],
      },
      ja: {
        title: "セキュリティ: 予約済みのキー名と、訪問者への応答で使えるツールの削減",
        changes: [
          "セキュリティ修正: キーチェーンは、`PATH`、`APP_URL`、`OPENAI_BASE_URL` など、エージェントコンピューターが自身の設定に使う名前ではキーを保存しなくなりました。これまでは、こうした名前のキーによって、エージェントコンピューター自体の動作やリクエストの送信先を変えられる可能性がありました。以前にこれらの名前で保存されたキーは一覧に残り、削除できますが、効果はなくなります。",
          "セキュリティ修正: AgentMail のリージョン設定（`AGENTMAIL_API_URL`）は、AgentMail 自身の 2 つのアドレスだけを受け付けます。",
          "セキュリティ修正: エージェントが訪問者（メール、または誰でも利用できる LINE・iMessage）に応答するとき、チームのグループの閲覧、グループの作成、エージェントの作成はできなくなりました。グループへの引き継ぎの投稿は引き続きできます。",
        ],
      },
      "zh-CN": {
        title: "安全：保留的密钥名称，以及访客对话中更少的工具",
        changes: [
          "安全修复：钥匙串不再以智能体电脑自身设置所用的名称保存密钥，例如 `PATH`、`APP_URL` 或 `OPENAI_BASE_URL`。此前，使用这类名称的密钥可能改变智能体电脑自身的运行方式或请求的发送地址。之前以这些名称保存的密钥仍会列出并可删除，但不再生效。",
          "安全修复：AgentMail 区域设置（`AGENTMAIL_API_URL`）只接受 AgentMail 自己的两个地址。",
          "安全修复：智能体回复访客（电子邮件，或对所有人开放的 LINE 和 iMessage）时，不能再读取团队的群组、创建群组或创建智能体。它仍然可以向群组发布交接信息。",
        ],
      },
    },
  },
  {
    version: "0.279.0",
    date: "2026-11-14",
    copy: {
      en: {
        title: "Security: an agent's files stay inside its own folder",
        changes: [
          "Security fix: opening or listing an agent's files in the Files panel, and reading or writing a Project's Pages and files, no longer follows a link that leads out of that agent's folder or that Project. Before, a link created by an agent's command could make these show or change files elsewhere on the agent computer.",
          "Security fix: an MCP server that runs as a local command (stdio) now runs in the same sandbox as the agent's own commands. It sees that agent's folder and nothing else on the agent computer, and nobody's personal folder.",
          "Security fix: the browser tools open web addresses only. They no longer open local file addresses.",
        ],
      },
      ja: {
        title: "セキュリティ: エージェントのファイルは自分のフォルダー内に限定",
        changes: [
          "セキュリティ修正: ファイルパネルでエージェントのファイルを開く・一覧する操作と、プロジェクトのページやファイルの読み書きは、そのエージェントのフォルダーやプロジェクトの外へ向かうリンクをたどらなくなりました。これまでは、エージェントのコマンドが作成したリンクを通じて、エージェントコンピューター上の別の場所のファイルが表示・変更される可能性がありました。",
          "セキュリティ修正: ローカルコマンドとして動く MCP サーバー（stdio）は、エージェント自身のコマンドと同じサンドボックス内で動作します。見えるのはそのエージェントのフォルダーだけで、エージェントコンピューター上のほかの場所や、誰かの個人フォルダーは見えません。",
          "セキュリティ修正: ブラウザーツールが開けるのはウェブのアドレスだけになりました。ローカルファイルのアドレスは開きません。",
        ],
      },
      "zh-CN": {
        title: "安全：智能体的文件仅限于自己的文件夹",
        changes: [
          "安全修复：在文件面板中打开或列出智能体的文件，以及读写项目的页面和文件时，不再跟随指向该智能体文件夹或该项目之外的链接。此前，智能体命令创建的链接可能让这些操作显示或修改智能体电脑上其他位置的文件。",
          "安全修复：以本地命令方式运行的 MCP 服务器（stdio）现在与智能体自己的命令在同一个沙盒中运行。它只能看到该智能体的文件夹，看不到智能体电脑上的其他位置，也看不到任何人的个人文件夹。",
          "安全修复：浏览器工具现在只能打开网页地址，不再打开本地文件地址。",
        ],
      },
    },
  },
  {
    version: "0.278.0",
    date: "2026-11-14",
    copy: {
      en: {
        title: "Security: phone audio only from a real call",
        changes: [
          "Security fix: an agent's phone line now accepts only the audio of a call it answered or placed. Before, the address that call audio travels on could be opened directly, which started a voice session with the agent without any phone call. Calls themselves work as before, and nothing changes in the phone provider's settings.",
        ],
      },
      ja: {
        title: "セキュリティ: 電話の音声は実際の通話からのみ受け付け",
        changes: [
          "セキュリティ修正: エージェントの電話回線は、エージェントが応答または発信した通話の音声だけを受け付けます。これまでは通話音声の接続先を直接開くことができ、電話をかけずにエージェントとの音声セッションを始められました。通話の動作は変わらず、電話サービス側の設定変更も不要です。",
        ],
      },
      "zh-CN": {
        title: "安全：电话语音只接受来自真实通话的连接",
        changes: [
          "安全修复：智能体的电话线路现在只接受它已接听或拨出的通话的语音。此前，通话语音的连接地址可以被直接打开，无需拨打电话即可与智能体开始语音会话。通话本身的使用方式不变，也无需修改电话服务商的设置。",
        ],
      },
    },
  },
  {
    version: "0.277.0",
    date: "2026-11-14",
    copy: {
      en: {
        title: "Security: the status check says less",
        changes: [
          "Security fix: the status check an agent computer answers from the internet now only says that the computer is running. It used to include the computer's internal ID and the short names of its agents.",
        ],
      },
      ja: {
        title: "セキュリティ: 稼働確認で返す情報を最小限に",
        changes: [
          "セキュリティ修正: エージェントコンピューターがインターネットからの稼働確認に返す内容を、稼働中であることだけにしました。これまではコンピューターの内部 ID とエージェントの識別名が含まれていました。",
        ],
      },
      "zh-CN": {
        title: "安全：运行状态检查只返回最少信息",
        changes: [
          "安全修复：智能体电脑对来自互联网的运行状态检查，现在只返回电脑正在运行。此前还会包含电脑的内部 ID 和智能体的标识名称。",
        ],
      },
    },
  },
  {
    "version": "0.276.0",
    "date": "2026-11-13",
    "copy": {
      "en": {
        "title": "Confirm in chat and revisit agent activity",
        "changes": [
          "Agents act within your request or saved task instructions. If permission is missing, they ask in conversation and finish the turn. Tools no longer suspend for an approval card in chats, Projects, groups, channels or tasks.",
          "Completed discussion replies retain their recent tool activity, with bounded details and sensitive tools omitted.",
          "TikTok posts use a separate form tied to the original video and account. Phone caller hand-offs have a restricted tool list; a team member starts any follow-up that needs broader access."
        ]
      },
      "ja": {
        "title": "チャットで確認し、作業履歴を振り返る",
        "changes": [
          "エージェントは依頼や保存されたタスクの指示の範囲で実行します。許可が足りなければ会話で尋ね、ターンを終了します。チャット・プロジェクト・グループ・外部チャット・タスクで、承認カードによる一時停止はなくなりました。",
          "完了した会話にも最近のツール操作が残ります。詳細の量を制限し、機密性の高いツールの内容は含めません。",
          "TikTok の投稿フォームは元の動画とアカウントに結び付きます。電話の相手からの引き継ぎは限定されたツールで行い、追加の権限が必要な作業はメンバーが新しい会話で依頼します。"
        ]
      },
      "zh-CN": {
        "title": "在聊天中确认并回顾操作记录",
        "changes": [
          "智能体在你的请求或已保存的任务指示范围内执行。缺少授权时，会在会话中询问并结束回合。聊天、项目、群组、外部聊天和任务均不再为批准卡片暂停。",
          "完成后的讨论回复保留最近的工具操作，限制详情长度，并省略敏感工具的内容。",
          "TikTok 发布表单绑定原视频和账号。电话来电者发起的交接只能使用限定工具，需要更广访问权限的后续工作由团队成员发起新回合。"
        ]
      }
    }
  },
  {
    version: "0.275.0",
    date: "2026-11-13",
    copy: {
      en: {
        title: "Video generation now runs on BytePlus",
        changes: [
          "Agents that make video, such as Video Vera, now generate with Seedance 2.5 on BytePlus directly instead of through OpenRouter. They need a BytePlus API key: activate Dreamina Seedance 2.5 in the BytePlus ModelArk console first, then add the key under Settings → Keychain → BytePlus. An OpenRouter key no longer makes video; agents that run on an OpenRouter model still use it.",
          "New: 1080p clips, and changing something in an existing clip (add, remove, replace or restyle) while keeping its length and shape.",
          "A shot that starts from a picture takes that picture's shape. If a different shape is asked for, the agent now says to crop the picture first instead of rendering a shape you didn't ask for.",
          "After a clip is made, the agent can say about what it cost at BytePlus's list price.",
        ],
      },
      ja: {
        title: "動画生成が BytePlus で動くようになりました",
        changes: [
          "動画 Vera など動画を作るエージェントは、OpenRouter 経由ではなく BytePlus で直接 Seedance 2.5 を使うようになりました。BytePlus の API キーが必要です。先に BytePlus ModelArk コンソールで Dreamina Seedance 2.5 を有効化し、設定 → キーチェーン → BytePlus にキーを追加してください。OpenRouter のキーでは動画を作れなくなりました。OpenRouter のモデルで動くエージェントは、引き続きそのキーを使います。",
          "新機能：1080p のクリップと、既存クリップの一部を変える編集（追加・削除・置き換え・作り変え）。編集しても長さと形は元のままです。",
          "画像から始まるショットは、その画像の形になります。別の形を指定した場合、エージェントは指定と違う形でレンダリングする代わりに、先に画像を切り抜くよう伝えます。",
          "クリップを作ったあと、エージェントは BytePlus の定価でのおおよその費用を伝えられます。",
        ],
      },
      "zh-CN": {
        title: "视频生成改为在 BytePlus 上运行",
        changes: [
          "视频 Vera 等制作视频的智能体，现在直接通过 BytePlus 使用 Seedance 2.5，不再经由 OpenRouter。需要 BytePlus API 密钥：请先在 BytePlus ModelArk 控制台开通 Dreamina Seedance 2.5，然后在「设置 → 钥匙串 → BytePlus」中添加密钥。OpenRouter 密钥不再能用于制作视频；使用 OpenRouter 模型运行的智能体仍会使用它。",
          "新增：1080p 视频，以及修改已有片段中的内容（添加、移除、替换或改变风格），时长和画幅保持不变。",
          "从一张图片开始的镜头会沿用这张图片的画幅。如果指定了不同的画幅，智能体会提醒先裁剪图片，而不是渲染出与要求不符的画幅。",
          "视频做好后，智能体可以按 BytePlus 的标价告诉你大致花费。",
        ],
      },
    },
  },
  {
    version: "0.274.0",
    date: "2026-11-13",
    copy: {
      en: {
        title: "Agents can work with Money Forward クラウド経費",
        changes: [
          "An agent connected to Money Forward クラウド経費 can read the signed-in person's expense lines and reports, the reports waiting for their approval, and — for an administrator — the whole office's lines, reports, expense items and journals.",
          "It can add, change and delete that person's own expense lines, attach a receipt you sent in chat, upload receipts for Cloud Expense to read by OCR, and approve or send back a report. Each of these waits for your approval first.",
          "It uses Cloud Expense's official API with an app you register in your own Cloud Expense account; the connect card shows the steps. Creating or submitting a report still happens in Cloud Expense, because the API doesn't offer it.",
        ],
      },
      ja: {
        title: "エージェントがマネーフォワード クラウド経費を操作できるようになりました",
        changes: [
          "マネーフォワード クラウド経費に接続したエージェントは、サインインした人の経費明細と申請、その人の承認待ちの申請を読めます。管理者の場合は、事業者全体の明細・申請・経費科目・仕訳も読めます。",
          "その人自身の経費明細の登録・変更・削除、チャットで送った領収書の添付、クラウド経費に OCR で読み取らせる領収書のアップロード、申請の承認・差戻しができます。いずれも必ず先にあなたの承認を待ちます。",
          "クラウド経費の公式 API を、お客様のクラウド経費アカウントに登録したアプリで使います。手順は接続カードに表示されます。申請の作成・提出は API にないため、これまでどおりクラウド経費で行います。",
        ],
      },
      "zh-CN": {
        title: "智能体可以操作 Money Forward クラウド経費（云报销）了",
        changes: [
          "连接了 Money Forward クラウド経費的智能体，可以读取登录者的报销明细和申请、等待其审批的申请；如果登录者是管理员，还可以读取整个事业者的明细、申请、经费科目和分录。",
          "它可以登记、修改和删除登录者自己的报销明细，附上你在聊天中发送的收据，上传收据让 Cloud Expense 通过 OCR 识别，以及审批或退回申请。这些操作都会先等待你的批准。",
          "它通过 Cloud Expense 的官方 API，使用你在自己的 Cloud Expense 账户中登记的应用；连接卡片上有步骤说明。创建或提交申请仍需在 Cloud Expense 中进行，因为 API 不提供这项功能。",
        ],
      },
    },
  },
  {
    version: "0.273.0",
    date: "2026-11-13",
    copy: {
      en: {
        title: "Agents can put a video on a Project Page",
        changes: [
          "Ask an agent to add a video to a Page and it now plays there. The agent names the video's file in Drive on a line of its own, and can choose the picture shown before it plays. Before, an agent could only link to the video, which opened in another tab.",
          "When an agent writes a video line that would not play, such as a file path where the Drive file belongs, it is told at once and corrects the Page in the same turn.",
          "Agents know that publishing a Page makes the videos on it public, and check before putting a video on a Page that is public.",
        ],
      },
      ja: {
        title: "エージェントがプロジェクトのページに動画を置けるようになりました",
        changes: [
          "エージェントにページへの動画の追加を頼むと、ページ内で再生できるようになりました。エージェントはドライブ上の動画ファイルを 1 行で指定し、再生前に表示する画像も選べます。これまでは別のタブで開くリンクしか置けませんでした。",
          "ドライブのファイルを指定すべきところにファイルのパスを書くなど、再生できない書き方をした場合は、その場でエージェントに伝わり、同じやり取りの中でページを直します。",
          "エージェントは、ページを公開するとページ内の動画も公開されることを理解しており、公開中のページに動画を置く前に確認します。",
        ],
      },
      "zh-CN": {
        title: "智能体可以在项目页面中放入视频",
        changes: [
          "请智能体向页面添加视频后，视频现在可以在页面中直接播放。智能体用单独一行指定云盘中的视频文件，还可以选择播放前显示的图片。此前智能体只能放一个在新标签页打开的链接。",
          "如果智能体写出的视频行无法播放（例如在应填云盘文件的位置写了文件路径），它会立即得到提示，并在同一轮中修正页面。",
          "智能体知道发布页面会让其中的视频一并公开，在向已公开的页面放入视频之前会先确认。",
        ],
      },
    },
  },
  {
    version: "0.272.0",
    date: "2026-11-13",
    copy: {
      en: {
        title: "X Xavi can post a video, and answer a DM with one",
        changes: [
          "A post can now carry one video instead of up to 4 images, and a DM answer can carry one video instead of an image. Attach the clip in chat and ask Xavi to post it. The approval card plays the video before you approve.",
          "A clip X can't play is converted on the agent computer first, for example an iPhone video in HEVC, a WebM screen recording, 4K, or more than 60 frames a second. Xavi tells you what changed. An MP4 that already fits goes as it is.",
          "Limits: 1 GB; 20 minutes in a post (125 with X Premium); 2 minutes 20 seconds in a DM (10 minutes with Premium). Converting and X's processing can take a few minutes.",
          "When you attach a video in chat, agents are now told to hand it straight to the tool that posts or sends it, instead of looking for a way to transcribe it first.",
        ],
      },
      ja: {
        title: "X Xavi が動画を投稿し、DM の返信にも動画を付けられるようになりました",
        changes: [
          "投稿には最大 4 枚の画像の代わりに動画を 1 本、DM の返信には画像の代わりに動画を 1 本付けられます。チャットで動画を添付し、Xavi に投稿を頼んでください。承認カードで動画を再生してから承認できます。",
          "X が再生できない動画は、先にエージェントコンピューター上で変換します。たとえば HEVC の iPhone 動画、WebM の画面録画、4K、毎秒 60 フレームを超える動画です。何を変えたかは Xavi が伝えます。条件を満たした MP4 はそのまま送ります。",
          "上限: 1 GB。投稿は 20 分まで（X Premium なら 125 分）、DM は 2 分 20 秒まで（Premium なら 10 分）。変換と X 側の処理に数分かかることがあります。",
          "チャットで動画を添付すると、エージェントは文字起こしの方法を探すのではなく、投稿や送信をするツールにそのまま渡すようになりました。",
        ],
      },
      "zh-CN": {
        title: "X Xavi 可以发布视频，回复私信时也能附带视频",
        changes: [
          "帖子现在可以附带 1 个视频（代替最多 4 张图片），私信回复可以附带 1 个视频（代替图片）。在聊天中添加视频，然后让 Xavi 发布即可。批准卡片会先播放视频，您看过后再批准。",
          "X 无法播放的视频会先在智能体电脑上转换，例如 HEVC 格式的 iPhone 视频、WebM 屏幕录像、4K 视频或每秒超过 60 帧的视频。Xavi 会告诉您改了什么。已符合要求的 MP4 按原样发送。",
          "限制：1 GB；帖子最长 20 分钟（X Premium 为 125 分钟）；私信最长 2 分 20 秒（Premium 为 10 分钟）。转换和 X 的处理可能需要几分钟。",
          "在聊天中添加视频后，智能体现在会直接把它交给发布或发送的工具，而不是先找办法转写它。",
        ],
      },
    },
  },
  {
    version: "0.271.0",
    date: "2026-11-13",
    copy: {
      en: {
        title: "Pictures an agent has read are left out when a chat is opened or replayed",
        changes: [
          "Opening a chat where an agent had read many pictures or scanned pages loaded every one of them again, though the chat only ever showed them as a long block of encoded text. They are now left out when the chat loads: for one such chat, 81 MB became less than 0.1 MB. Pictures you attach yourself are not affected.",
          "The same pictures are left out of the record a chat replays when you reopen it while the agent is still working. That record is now read in limited pieces, no faster than your browser takes it. In a tool's result you will see \"[file contents not shown: 2.8 MB]\" where the encoded text used to be.",
          "When an agent reads many files in one step, at most 16 MB of them are sent to the model. The agent is told which ones were not sent and reads them again a few at a time. Before, the newest step was exempt and could send all of them at once.",
          "Not changed: the pictures stay in the chat's stored history on the agent computer, and each turn on that chat still reads them from there. Nothing is resized or deleted.",
        ],
      },
      ja: {
        title: "エージェントが読んだ画像を、チャットを開くときや再生するときに読み込まなくなりました",
        changes: [
          "エージェントが多くの画像やスキャンしたページを読んだチャットを開くと、それらをすべて読み込み直していました。チャット上では長い符号化テキストとして表示されるだけのものです。今後はチャットを読み込むときに省きます。あるチャットでは 81 MB が 0.1 MB 未満になりました。ご自身で添付した画像には影響しません。",
          "エージェントの作業中にチャットを開き直したときに再生される記録からも、同じ画像を省きます。この記録は一定の大きさごとに、ブラウザーが受け取れる速さで読み込むようになりました。ツールの結果では、符号化テキストがあった場所に「[file contents not shown: 2.8 MB]」と表示されます。",
          "エージェントが 1 つのステップで多くのファイルを読んだ場合、モデルに送るのは 16 MB までです。送られなかったファイルはエージェントに伝わり、数個ずつ読み直します。これまでは、最新のステップだけは制限の対象外で、すべてを一度に送ることがありました。",
          "変わらない点: 画像はエージェントコンピューター上のチャット履歴に保存されたままで、そのチャットでの作業のたびにそこから読み込まれます。画像の縮小や削除は行いません。",
        ],
      },
      "zh-CN": {
        title: "打开或重放聊天时，不再加载智能体读取过的图片",
        changes: [
          "打开智能体读取过大量图片或扫描页面的聊天时，会把这些图片全部重新加载，而聊天中只把它们显示为一长段编码文本。现在加载聊天时会略去它们：某个聊天的加载量从 81 MB 降到不足 0.1 MB。您自己添加的图片不受影响。",
          "智能体仍在工作时重新打开聊天，所重放的记录中也会略去这些图片。该记录现在按限定的大小分段读取，速度不超过浏览器接收的速度。在工具结果中，原来显示编码文本的位置会显示“[file contents not shown: 2.8 MB]”。",
          "智能体在一个步骤中读取多个文件时，发送给模型的内容最多为 16 MB。未发送的文件会告知智能体，由它分批重新读取。此前，最新一步不受此限制，可能一次发送全部文件。",
          "未改变的部分：图片仍保存在智能体电脑上的聊天历史记录中，在该聊天中每次工作时仍会从中读取。图片不会被缩小或删除。",
        ],
      },
    },
  },
  {
    version: "0.270.0",
    date: "2026-11-13",
    copy: {
      en: {
        title: "Pictures an agent has read are no longer sent again on every step",
        changes: [
          "After an agent had read many pictures or scanned pages in a chat, a later long turn could stop partway. Every later step sent all of those pictures to the model again, and the agent computer ran out of memory and restarted. Now only the most recent ones are sent again: the ones the agent has just read, earlier ones while the total stays under 16 MB, and 4 MB once that turn is over.",
          "The agent is told when a picture is no longer in view, and opens the file again if it needs it. Nothing is resized or deleted, and the chat still shows everything.",
          "Opening a chat that already holds many pictures still loads all of them, as before. This release changes what is sent to the model, not what the chat keeps.",
        ],
      },
      ja: {
        title: "エージェントが読んだ画像を、ステップごとに送り直さなくなりました",
        changes: [
          "チャットの中でエージェントが多くの画像やスキャンしたページを読んだあと、その後の長い作業が途中で止まることがありました。以降のすべてのステップでそれらの画像をモデルに送り直していたため、エージェントコンピューターのメモリが足りなくなり、再起動していました。今後は新しいものだけを送り直します。エージェントが読んだばかりのものと、合計が 16 MB に収まる範囲でそれ以前のもの、その作業が終わったあとは 4 MB までです。",
          "見えなくなった画像があるときはエージェントにそのことが伝わり、必要であればファイルを開き直します。画像の縮小や削除は行わず、チャットにはこれまでどおりすべて表示されます。",
          "すでに多くの画像を含むチャットを開くときは、これまでどおりすべての画像を読み込みます。今回変わったのはモデルに送る内容で、チャットが保持する内容は変わりません。",
        ],
      },
      "zh-CN": {
        title: "智能体读取过的图片不再在每一步重新发送",
        changes: [
          "智能体在聊天中读取了大量图片或扫描页面之后，后续较长的工作可能会中途停止。此后的每一步都会把这些图片重新发送给模型，智能体电脑因内存不足而重启。现在只重新发送最近的图片：智能体刚刚读取的图片，以及总量不超过 16 MB 的较早图片；该次工作结束后最多 4 MB。",
          "有图片不再显示时，智能体会收到提示，并在需要时重新打开文件。图片不会被缩小或删除，聊天中仍会显示全部内容。",
          "打开已包含大量图片的聊天时，仍会像以前一样加载全部图片。本次更新改变的是发送给模型的内容，聊天保留的内容不变。",
        ],
      },
    },
  },
  {
    version: "0.269.0",
    date: "2026-11-13",
    copy: {
      en: {
        title: "Meeting minutes from a recording, with speakers told apart",
        changes: [
          "Agents can now transcribe a meeting recording of up to 15 hours in one go, with each speaker labelled and every line timestamped, so minutes can say who decided what and who owns each action item.",
          "It runs on an ElevenLabs API key the agent computer's owner adds under Settings → Keychain, and is billed to that ElevenLabs account, about $0.20 per audio hour. Voice messages are still transcribed with the OpenAI key, as before.",
          "Meeting Minutes Emma, a new specialist, uses it: she asks about the meeting first, then writes minutes in your team's format and files them in a Project or as a file.",
        ],
      },
      ja: {
        title: "録音から議事録へ。話者を区別して文字起こしします",
        changes: [
          "エージェントが、最長15時間の会議の録音を一度に文字起こしできるようになりました。話者ごとにラベルを付け、各行にタイムスタンプを付けるので、議事録に誰が何を決め、誰がどの ToDo を担当するかを書けます。",
          "エージェントコンピューターのオーナーが設定 → キーチェーンで追加する ElevenLabs API キーで動き、その ElevenLabs アカウントに音声1時間あたり約0.20ドルで請求されます。ボイスメッセージはこれまでどおり OpenAI のキーで文字起こしします。",
          "新しいスペシャリスト「議事録 Emma」がこれを使います。最初に会議について確認し、チームの書式で議事録を書いて、プロジェクトやファイルに保存します。",
        ],
      },
      "zh-CN": {
        title: "从录音生成会议纪要，并区分说话人",
        changes: [
          "智能体现在可以一次转写最长 15 小时的会议录音，为每位说话人加上标签，每一行都带时间戳，纪要因此能写清谁决定了什么、每项待办由谁负责。",
          "它使用智能体电脑所有者在设置 → 钥匙串中添加的 ElevenLabs API 密钥，费用计入该 ElevenLabs 账户，每音频小时约 0.20 美元。语音消息仍和以前一样用 OpenAI 密钥转写。",
          "新专家“会议纪要 Emma”会用到它：她先询问会议情况，再按团队的格式写出纪要，并保存到项目或文件中。",
        ],
      },
    },
  },
  {
    version: "0.268.0",
    date: "2026-11-12",
    copy: {
      en: {
        title: "WeChat chats get every tool the agent has",
        changes: [
          "A WeChat chat now acts as the member who connected that agent's WeChat. The agent can hand work to other agents, look up and change agents, manage tasks and Projects, and read the chats that member can read, just as in the web app.",
          "It also works in that member's own files, so a file made in the web app can be found from WeChat and the other way round. Files saved in earlier WeChat chats stay on the agent computer, in their old folder.",
          "Scan the QR code with your own WeChat: whoever is in that WeChat chat gets your access. If the member who connected it leaves the agent computer or can no longer use the agent, WeChat goes back to pointing to the web app for this work.",
        ],
      },
      ja: {
        title: "WeChat のチャットでエージェントのすべてのツールが使えるようになりました",
        changes: [
          "WeChat のチャットは、そのエージェントの WeChat を接続したメンバーとして動作するようになりました。Web アプリと同じように、ほかのエージェントへの作業の依頼、エージェントの確認や変更、タスクやプロジェクトの管理、そのメンバーが閲覧できるチャットの閲覧ができます。",
          "ファイルもそのメンバー自身のフォルダーを使うため、Web アプリで作ったファイルを WeChat から、WeChat で作ったファイルを Web アプリから利用できます。これまでの WeChat のチャットで保存されたファイルは、エージェントコンピューター上の以前のフォルダーに残ります。",
          "QR コードはご自身の WeChat でスキャンしてください。その WeChat のチャットにいる人には、あなたの権限が与えられます。接続したメンバーがエージェントコンピューターを離れたり、そのエージェントを使えなくなったりした場合、WeChat ではこれらの操作を再び Web アプリに案内します。",
        ],
      },
      "zh-CN": {
        title: "微信聊天可以使用智能体的全部工具",
        changes: [
          "微信聊天现在以连接该智能体微信的成员身份运行。和网页版一样，智能体可以把工作交给其他智能体、查看和修改智能体、管理任务和项目，并查看该成员有权查看的聊天。",
          "文件也使用该成员自己的文件夹，因此网页版中创建的文件可以在微信中找到，反之亦然。之前在微信聊天中保存的文件仍保留在智能体电脑上原来的文件夹中。",
          "请用你自己的微信扫描二维码：在这个微信聊天中的人会获得你的权限。如果连接的成员离开了智能体电脑，或不能再使用该智能体，微信会恢复为把这些操作引导到网页版。",
        ],
      },
    },
  },
  {
    version: "0.267.0",
    date: "2026-11-12",
    copy: {
      en: {
        title: "Pick the model and effort Claude Code Cody and Codex Ada work with",
        changes: [
          "In a chat with Claude Code Cody or Codex Ada, the model and reasoning effort picked in the message box now reach the coding tool itself: the agent runs `claude` or `codex` with that model and effort for your message.",
          "Leave a field on Default and the coding tool uses its own default, as before. The choice is yours for your own messages and can change from one message to the next.",
        ],
      },
      ja: {
        title: "Claude Code Cody と Codex Ada が使うモデルと推論の深さを選べます",
        changes: [
          "Claude Code Cody や Codex Ada とのチャットで、メッセージ入力欄で選んだモデルと推論の深さが、コーディングツール自体に届くようになりました。エージェントは、あなたのメッセージのために `claude` や `codex` をそのモデルと推論の深さで実行します。",
          "「既定」のままにすると、これまでどおりコーディングツール自身の既定値が使われます。選択はあなた自身のメッセージに適用され、メッセージごとに変えられます。",
        ],
      },
      "zh-CN": {
        title: "可以选择 Claude Code Cody 和 Codex Ada 使用的模型和推理强度",
        changes: [
          "在与 Claude Code Cody 或 Codex Ada 的聊天中，消息输入框里选择的模型和推理强度现在会传到编码工具本身：智能体会用这个模型和推理强度为你的消息运行 `claude` 或 `codex`。",
          "保留为“默认”时，编码工具和以前一样使用它自己的默认设置。选择只适用于你自己的消息，每条消息都可以更改。",
        ],
      },
    },
  },
  {
    version: "0.266.0",
    date: "2026-11-12",
    copy: {
      en: {
        title: "Chats in Lark, LINE, WeChat and other apps point to the web app for agent and task work",
        changes: [
          "When you message an agent from Lark, Slack, Teams, Discord, LINE, iMessage or WeChat, Agent OS can't tell which member you are. Handing work to another agent, looking up or changing agents, managing tasks and Projects, and reading other chats all depend on knowing that, so in those chats they always failed.",
          "Agents in those chats no longer try them. Asked for one, the agent says it isn't available in that chat and that you can do it in the Agent OS web app. Everything else works as before.",
          "Agent OS groups and Project discussions know who you are, so nothing changes there.",
        ],
      },
      ja: {
        title: "Lark・LINE・WeChat などのチャットでは、エージェントとタスクの操作を Web アプリに案内するようになりました",
        changes: [
          "Lark、Slack、Teams、Discord、LINE、iMessage、WeChat からエージェントにメッセージを送ると、Agent OS はどのメンバーからのメッセージかを判別できません。ほかのエージェントへの作業の依頼、エージェントの確認や変更、タスクやプロジェクトの管理、ほかのチャットの閲覧はこの判別が前提のため、これらのチャットでは必ず失敗していました。",
          "今後、これらのチャットのエージェントはこうした操作を試みません。依頼されると、このチャットでは利用できないこと、Agent OS の Web アプリで行えることを伝えます。それ以外の機能はこれまでどおり使えます。",
          "Agent OS のグループとプロジェクトのディスカッションは送信者を判別できるため、変更はありません。",
        ],
      },
      "zh-CN": {
        title: "在 Lark、LINE、微信等聊天中，智能体和任务相关操作改为引导到网页版",
        changes: [
          "通过 Lark、Slack、Teams、Discord、LINE、iMessage 或微信给智能体发消息时，Agent OS 无法确认发消息的是哪位成员。把工作交给其他智能体、查看或修改智能体、管理任务和项目、查看其他聊天，都需要先确认这一点，因此在这些聊天中一直会失败。",
          "现在，这些聊天中的智能体不再尝试这些操作。被要求时，智能体会说明该聊天中无法使用，并告知可以在 Agent OS 网页版中完成。其他功能照常可用。",
          "Agent OS 的群组和项目讨论能识别发送者，不受影响。",
        ],
      },
    },
  },
  {
    version: "0.265.0",
    date: "2026-11-12",
    copy: {
      en: {
        title: "Group chats no longer fail when their history holds many large photos",
        changes: [
          "In a Lark, Slack, Teams or Discord group, an agent reread every photo and every tool result from its last 15 turns each time it was mentioned. A group that received full-size phone photos every day grew past what the model accepts, and every later mention failed with a context window error. Now photos and files older than 12 hours are not shown to the model again, and tool results from earlier turns are left out.",
          "Nothing is deleted or shrunk. The agent still reads each new photo at full resolution, the chat keeps its whole history, and every file stays saved on the agent computer. A photo from earlier the same day is still visible for follow-up questions. For an older one, the agent opens the saved file or asks for it again.",
          "In every chat, pictures are now counted at their real size when the agent computer decides how much history fits. In a long chat with many large pictures, the oldest pictures drop out first and the conversation text stays.",
          "Mentions in a busy group also answer faster, because far less is sent to the model each time.",
        ],
      },
      ja: {
        title: "大きな写真が多いグループチャットで返信に失敗する問題を修正しました",
        changes: [
          "Lark、Slack、Teams、Discord のグループでは、メンションのたびに、エージェントが直近 15 回分のすべての写真とツールの結果を読み直していました。毎日フルサイズの写真が届くグループでは、モデルが受け取れる量を超えてしまい、それ以降のメンションがすべてコンテキストウィンドウのエラーで失敗していました。今後は、12 時間より前の写真とファイルはモデルに再度表示されず、以前のターンのツールの結果も含まれません。",
          "削除や縮小は一切行いません。新しい写真はこれまでどおり元の解像度で読み取られ、チャットの履歴はすべて残り、ファイルもエージェントコンピューターに保存されたままです。同じ日のうちに送られた写真は、その後の質問でも引き続き表示されます。それより前の写真が必要なときは、エージェントが保存済みのファイルを開くか、もう一度送るよう依頼します。",
          "すべてのチャットで、履歴をどこまで含めるかを決めるときに、画像を実際のサイズで数えるようになりました。大きな画像が多い長いチャットでは、古い画像から順に外れ、会話のテキストは残ります。",
          "やり取りの多いグループでは、毎回モデルに送る量が大幅に減るため、メンションへの返信も速くなります。",
        ],
      },
      "zh-CN": {
        title: "修复群聊历史中大图过多导致回复失败的问题",
        changes: [
          "在 Lark、Slack、Teams 或 Discord 的群里，智能体每次被 @ 时，都会重新读取最近 15 轮中的所有照片和工具结果。每天收到原图照片的群会超出模型可接受的上限，之后的每次 @ 都会因上下文窗口错误而失败。现在，超过 12 小时的照片和文件不会再次展示给模型，之前各轮的工具结果也不再带入。",
          "不会删除或压缩任何内容。新照片仍按原始分辨率读取，聊天保留完整历史，所有文件仍保存在智能体电脑上。当天较早发送的照片在后续提问中仍然可见；更早的照片需要时，智能体会打开已保存的文件，或请对方重新发送。",
          "在所有聊天中，智能体电脑在决定带入多少历史时，会按图片的实际大小计算。在包含大量大图的长对话中，最早的图片先被移出，对话文字保留。",
          "消息较多的群里，每次发送给模型的内容大幅减少，@ 后的回复也更快。",
        ],
      },
    },
  },
  {
    version: "0.264.0",
    date: "2026-11-11",
    copy: {
      en: {
        title: "Product comparisons arrive as a picture, with PDF on request",
        changes: [
          "In every chat app, product comparisons now arrive as one summary picture. A PDF is generated and sent only when you ask for it, removing an extra file and render step from the usual reply.",
          "Reference-rate notes in the catalog now show the rate and date briefly. The verified source stays with the comparison data for questions about it.",
        ],
      },
      ja: {
        title: "商品の比較は画像で、PDF は希望するときに",
        changes: [
          "すべてのチャットアプリで、商品の比較はまとめ画像 1 枚で届きます。PDF は希望したときだけ作成・送信されるため、通常の返信では余分なファイルと作成処理がなくなります。",
          "カタログの参考レートは、レートと日付を簡潔に表示します。確認済みの出典は比較データに残り、質問されたときに説明できます。",
        ],
      },
      "zh-CN": {
        title: "商品比价默认发图片，需要时再发 PDF",
        changes: [
          "所有聊天应用中的商品比价现在默认只发一张汇总图片。只有你明确需要时才生成和发送 PDF，日常回复减少一个文件和一道生成步骤。",
          "目录中的参考汇率简短显示汇率和日期，核实过的来源仍保留在比较数据中，方便需要时查询。",
        ],
      },
    },
  },
  {
    version: "0.263.0",
    date: "2026-11-11",
    copy: {
      en: {
        title: "A personal Lark sign-in is no longer lost when Lark is too busy to renew it",
        changes: [
          "When Lark answers a sign-in renewal with a too-many-requests error (HTTP 429), the Lark tool deletes the sign-in, even though it is still valid. The agent computer now puts it back, and the agent waits a few seconds and tries again. Nobody has to scan the QR code again.",
          "This happened even to sign-ins used every day: an agent that used its owner's sign-in each night lost it after a few days.",
          "To do this, the agent computer keeps one copy of the sign-in where no agent's commands can reach it. The copy is removed when the person signs out, when the connection is disconnected, when the sign-in ends for another reason, and when the agent is deleted.",
          "A sign-in that Lark ends after 7 days without use still ends, and its owner is still notified.",
        ],
      },
      ja: {
        title: "Lark が混み合って更新できなくても、個人の Lark サインインが失われなくなりました",
        changes: [
          "Lark がサインインの更新にリクエスト過多（HTTP 429）で応答すると、Lark ツールはまだ有効なサインインを削除していました。エージェントコンピューターがサインインを元に戻し、エージェントは数秒待ってからやり直すようになりました。QR コードを読み取り直す必要はありません。",
          "これは毎日使っているサインインでも起きていました。毎晩オーナーのサインインを使うエージェントでは、数日で失われていました。",
          "そのために、エージェントコンピューターはサインインのコピーを 1 つ、どのエージェントのコマンドからも届かない場所に保管します。コピーは、本人がサインアウトしたとき、接続を解除したとき、サインインが別の理由で終了したとき、エージェントを削除したときに削除されます。",
          "7 日間使われずに Lark が終了したサインインは、これまでどおり終了し、オーナーに通知されます。",
        ],
      },
      "zh-CN": {
        title: "Lark 繁忙而无法续期时，个人 Lark 登录不会再丢失",
        changes: [
          "当 Lark 以请求过多（HTTP 429）回应登录续期时，Lark 工具会删除仍然有效的登录。现在智能体电脑会把它恢复，智能体等待几秒后重试。无需重新扫描二维码。",
          "即使是每天都在使用的登录也会遇到这种情况：一个每晚使用所有者登录的智能体，几天后就失去了登录。",
          "为此，智能体电脑会保留一份登录副本，存放在任何智能体的命令都无法访问的位置。当本人退出登录、断开连接、登录因其他原因结束或智能体被删除时，副本会被删除。",
          "连续 7 天未使用而被 Lark 结束的登录仍会结束，所有者仍会收到通知。",
        ],
      },
    },
  },
  {
    version: "0.262.0",
    date: "2026-11-11",
    copy: {
      en: {
        title: "Agents can send a product comparison as a picture and a PDF catalog in chat apps",
        changes: [
          "A new tool, Send a product catalog, lets an agent that answers in WeChat, LINE, Lark or Slack send a product comparison as two files: a summary picture that shows in the chat, and a PDF catalog with one page per offer. Before, a chat app got only a text list, with no product photos.",
          "The catalog shows each offer with its photo, price, shipping, points and the price after points, from the lowest, with the recommended offer marked. The numbers are worked out the same way as on the comparison card in web chat.",
          "The agent passes the offers as data and the agent computer draws the catalog from a fixed layout, in Chinese, Japanese or English. Product details, point rules and cautions follow the buyer's language, while brand names and model numbers stay intact. The catalog contains no links.",
          "On LINE the picture shows in the chat and the PDF arrives as a download link. If a chat app does not accept a file, the agent sends the comparison as text.",
          "Add the tool to an agent from its Tools tab. Web chat keeps the comparison card.",
        ],
      },
      ja: {
        title: "チャットアプリで、商品の比較を画像と PDF カタログで送れるようになりました",
        changes: [
          "新しいツール「商品カタログを送信」で、WeChat・LINE・Lark・Slack で返信するエージェントが、商品の比較を 2 つのファイルで送れるようになりました。チャットにそのまま表示されるまとめ画像と、出品ごとに 1 ページの PDF カタログです。これまでチャットアプリには、商品写真のない文字の一覧しか送れませんでした。",
          "カタログには、出品ごとの写真、価格、送料、ポイント、ポイント後の価格が安い順に並び、おすすめの出品に印が付きます。数字の計算方法は、Web チャットの比較カードと同じです。",
          "エージェントは出品をデータとして渡し、エージェントコンピューターが決まったレイアウトでカタログを作成します。中国語・日本語・英語に対応し、商品の詳細・ポイント条件・注意点も購入者の言語で記載します。ブランド名と型番は変えません。カタログにリンクは含まれません。",
          "LINE では画像がチャットに表示され、PDF はダウンロードリンクで届きます。チャットアプリがファイルを受け付けない場合、エージェントは比較を文章で送ります。",
          "ツールはエージェントの「ツール」タブから追加します。Web チャットではこれまでどおり比較カードを使います。",
        ],
      },
      "zh-CN": {
        title: "智能体可以在聊天应用中用图片和 PDF 目录发送商品比价",
        changes: [
          "新工具“发送商品目录”让在微信、LINE、Lark、Slack 中回复的智能体，可以把商品比价做成两个文件发送：一张直接显示在聊天中的汇总图片，以及每个商品一页的 PDF 目录。以前聊天应用里只能收到没有商品照片的文字清单。",
          "目录按价格从低到高列出每个商品的照片、价格、运费、积分和折后价，并标出推荐的商品。数字的算法与网页聊天中的比价卡片相同。",
          "智能体以数据形式传入商品，智能体电脑按固定版式绘制目录，支持中文、日语和英语。商品详情、积分规则和注意事项也使用买家的语言，品牌名和型号保持不变。目录中不包含链接。",
          "在 LINE 中，图片直接显示在聊天里，PDF 以下载链接的形式送达。如果聊天应用不接受文件，智能体会改用文字发送比价。",
          "在智能体的“工具”标签页中添加该工具。网页聊天仍使用比价卡片。",
        ],
      },
    },
  },
  {
    version: "0.261.0",
    date: "2026-11-11",
    copy: {
      en: {
        title: "Fewer Lark sign-in failures, and a notice when a personal Lark sign-in ends",
        changes: [
          "Every agent with a Lark app now reuses one bot sign-in for about two hours. Before, only agents with a Lark channel did. The others asked Lark for a new one on every command, and Lark sometimes refused with a too-many-requests error (HTTP 429).",
          "This also covers Lark commands that an agent runs from inside a script it wrote.",
          "When a personal Lark sign-in on an agent ends, the agent's owner now gets a notification that says whose sign-in it was and why. Lark ends a sign-in that goes 7 days without use, and a sign-in can also be removed when Lark refuses to renew it.",
          "If that happens during a chat, the agent now says so plainly and offers to sign in again. It no longer switches to the bot without telling you.",
          "Sign-ins that had already ended before this update are not announced.",
        ],
      },
      ja: {
        title: "Lark のサインイン失敗を減らし、個人サインインが終了したら通知します",
        changes: [
          "Lark アプリを持つすべてのエージェントが、ボットのサインインを約 2 時間使い回すようになりました。これまでは Lark チャンネルを持つエージェントだけが対象でした。それ以外のエージェントはコマンドのたびに Lark に新しいサインインを求めていたため、Lark にリクエスト過多（HTTP 429）として断られることがありました。",
          "エージェントが自分で書いたスクリプトの中から実行する Lark コマンドも対象です。",
          "エージェントの個人 Lark サインインが終了すると、エージェントのオーナーに通知が届き、誰のサインインがなぜ終了したかが分かります。Lark は 7 日間使われなかったサインインを終了します。Lark が更新を受け付けなかった場合にも、サインインが削除されることがあります。",
          "チャット中に終了した場合、エージェントはそのことをはっきり伝え、もう一度サインインするか確認します。断りなくボットに切り替えることはなくなりました。",
          "このアップデートより前に終了していたサインインは通知されません。",
        ],
      },
      "zh-CN": {
        title: "减少 Lark 登录失败，并在个人 Lark 登录结束时通知",
        changes: [
          "所有拥有 Lark 应用的智能体现在都会在约两小时内复用同一个机器人登录。此前只有连接了 Lark 渠道的智能体会这样做。其他智能体每执行一条命令都要向 Lark 申请新的登录，有时会被 Lark 以请求过多（HTTP 429）为由拒绝。",
          "智能体在自己编写的脚本里运行的 Lark 命令也同样适用。",
          "智能体上的个人 Lark 登录结束时，智能体的所有者会收到通知，说明是谁的登录以及结束原因。连续 7 天未使用的登录会被 Lark 结束；Lark 拒绝续期时，登录也可能被移除。",
          "如果登录在聊天过程中结束，智能体会明确告知，并询问是否重新登录。它不会再不打招呼就改用机器人身份。",
          "此次更新之前已经结束的登录不会通知。",
        ],
      },
    },
  },
  {
    version: "0.260.0",
    date: "2026-11-11",
    copy: {
      en: {
        title: "Tools and skills that work together now come as one bundle",
        changes: [
          "Tools and skills that only work together, such as the browser, Google Workspace, GitHub, YouTube or LINE, are now bundles. An agent that has any part of a bundle gets all of it: every tool and the skills that explain how to use them.",
          "Agents that were set up with only part of a set get the rest with this update, without anyone editing them. For example, some agents had only part of the browser tools and could not take a screenshot or type into a page.",
          "An agent that adds a service to itself, or that your Agent Manager sets up, now gets the whole bundle. A bundle comes off as a whole, and an agent asked to remove one tool of a bundle says which bundle it belongs to.",
          "Agents can now click lines and rows that a website made clickable without making them buttons, such as the date and time line when editing a Google Calendar task. Before, an agent could not reach them and had to hand the browser to you.",
          "Roles are not bundles: the Agent Manager's tools, the Project Manager's tools and creating groups are still given by role, as before.",
        ],
      },
      ja: {
        title: "一緒に使うツールとスキルが「バンドル」になりました",
        changes: [
          "ブラウザー、Google Workspace、GitHub、YouTube、LINE など、一緒に使って初めて機能するツールとスキルが「バンドル」になりました。バンドルの一部を持つエージェントは、そのすべて（すべてのツールと、使い方を説明するスキル）を持つようになります。",
          "一部のツールだけで設定されていたエージェントにも、このアップデートで残りが追加されます。誰かが編集する必要はありません。たとえば、ブラウザーのツールが一部しかなく、スクリーンショットを撮ったりページに入力したりできないエージェントがありました。",
          "エージェントが自分にサービスを追加したときや、エージェントマネージャーがエージェントを設定したときも、バンドル全体が追加されます。外すときもバンドル全体で外れます。バンドルのツールを 1 つだけ外すよう頼まれたエージェントは、どのバンドルに含まれるかを伝えます。",
          "Web サイトがボタンにせずにクリックできるようにしている行や項目（Google カレンダーのタスク編集画面の日時の行など）を、エージェントがクリックできるようになりました。これまではエージェントが操作できず、ブラウザーをあなたに渡す必要がありました。",
          "役割はバンドルではありません。エージェントマネージャーのツール、プロジェクトマネージャーのツール、グループの作成は、これまでどおり役割に応じて付与されます。",
        ],
      },
      "zh-CN": {
        title: "需要一起使用的工具和技能现在组成组合包",
        changes: [
          "浏览器、Google Workspace、GitHub、YouTube、LINE 等只有一起使用才能发挥作用的工具和技能，现在组成了组合包。拥有组合包中任何一部分的智能体，都会获得全部内容：所有工具以及说明用法的技能。",
          "之前只配置了部分工具的智能体，会在这次更新中自动补齐其余部分，无需任何人编辑。例如，有些智能体只有部分浏览器工具，无法截图或在页面中输入。",
          "智能体为自己添加某项服务，或由智能体经理配置智能体时，现在都会添加整个组合包。移除时也会整体移除；当被要求只移除组合包中的一个工具时，智能体会说明它属于哪个组合包。",
          "智能体现在可以点击网站做成可点击但并非按钮的行或条目，例如编辑 Google 日历任务时的日期和时间那一行。以前智能体无法操作这些内容，只能把浏览器交给你。",
          "角色不属于组合包：智能体经理的工具、项目经理的工具以及创建群组，仍然像以前一样按角色授予。",
        ],
      },
    },
  },
  {
    version: "0.259.0",
    date: "2026-11-11",
    copy: {
      en: {
        title: "Ask your Agent Manager to summarize the chats with an agent",
        changes: [
          "Your Agent Manager can list the chats with one of your agents for any day or date range, then read and summarize them. Ask it, for example, to summarize today's chats with an agent, or last week's.",
          "The list holds what you can already read: your own chats with the agent, its channel conversations such as Lark or LINE, and, for an agent you own with Share chat history turned on, the chats other people started after you turned it on.",
          "When other people's chats are not open to you, the Agent Manager says so instead of reporting that nobody chatted.",
        ],
      },
      ja: {
        title: "エージェントマネージャーにエージェントとのチャットの要約を頼めます",
        changes: [
          "エージェントマネージャーが、あなたのエージェントとのチャットを日付や期間で一覧にし、読んで要約できるようになりました。たとえば「今日のチャットを要約して」「先週のチャットを要約して」と頼めます。",
          "一覧に入るのは、あなたがすでに読めるものです。あなた自身のチャット、Lark や LINE などのチャンネルでの会話、そして「チャット履歴を共有」をオンにした自分のエージェントについては、オンにした後に他のメンバーが始めたチャットです。",
          "他のメンバーのチャットを読めない場合、エージェントマネージャーは「誰もチャットしていない」とは答えず、読めないことを伝えます。",
        ],
      },
      "zh-CN": {
        title: "可以让智能体经理总结与某个智能体的聊天",
        changes: [
          "智能体经理现在可以按某一天或某段时间列出与你的智能体的聊天，然后阅读并总结。例如，可以让它总结今天或上周与某个智能体的聊天。",
          "列表中只包含你本来就能阅读的内容：你自己与该智能体的聊天、它在 Lark 或 LINE 等渠道中的会话，以及对于你拥有并已开启“共享聊天记录”的智能体，其他成员在开启之后开始的聊天。",
          "当你无法阅读其他成员的聊天时，智能体经理会如实说明，而不会回答“没有人聊过”。",
        ],
      },
    },
  },
  {
    version: "0.258.0",
    date: "2026-11-10",
    copy: {
      en: {
        title: "Agents can post to TikTok, with your approval on TikTok's posting screen",
        changes: [
          "An agent you connect to TikTok can post a video to your account. Before anything is sent, you approve it on TikTok's own posting screen: you choose who can see the post, whether to allow comments, Duet and Stitch, and whether it is commercial content, and you can edit the caption. The agent can't choose these for you.",
          "It can also send a video to your TikTok inbox as a draft, which you finish in the TikTok app with TikTok's sounds and effects.",
          "It reads the account's followers, likes and video counts, and the views, likes, comments and shares of its public videos.",
          "It checks a video against TikTok's limits (format, size, frame rate, the length your account may post) before asking you, and tells you where a post stands while TikTok processes it.",
          "What TikTok doesn't offer: reading or answering comments, messages, editing or deleting a posted video, photo posts, and scheduling inside TikTok. Until TikTok has finished its audit of Agent OS, a post made here is visible only to you and your TikTok account must be private while posting; a draft has neither limit.",
        ],
      },
      ja: {
        title: "承認のうえで、エージェントが TikTok に投稿できるようになりました",
        changes: [
          "TikTok に接続したエージェントが、あなたのアカウントに動画を投稿できます。送信の前に、TikTok の投稿画面であなたが承認します。投稿を見られる人、コメント・デュエット・Stitch を許可するかどうか、商業コンテンツかどうかはあなたが選び、キャプションも編集できます。エージェントがこれらを代わりに選ぶことはできません。",
          "動画を下書きとして TikTok の受信箱に送ることもできます。TikTok アプリで楽曲やエフェクトを付けて仕上げてください。",
          "アカウントのフォロワー数・いいね数・動画数と、公開動画の視聴数・いいね・コメント・シェア数を確認できます。",
          "承認を求める前に、動画が TikTok の条件（形式、サイズ、フレームレート、アカウントで投稿できる長さ）に合っているかを確認し、TikTok の処理中は投稿の状況を伝えます。",
          "TikTok が提供していないもの：コメントの閲覧や返信、メッセージ、投稿済み動画の編集や削除、写真の投稿、TikTok 内での予約投稿。TikTok による Agent OS の審査が終わるまでは、ここからの投稿はあなただけに表示され、投稿時に TikTok アカウントを非公開にしておく必要があります。下書きにはどちらの制限もありません。",
        ],
      },
      "zh-CN": {
        title: "经你在 TikTok 发布页面批准，智能体可以发布到 TikTok 了",
        changes: [
          "连接了 TikTok 的智能体可以把视频发布到你的账号。发送之前，你会在 TikTok 自己的发布页面上批准：由你选择谁可以观看、是否允许评论、合拍和拼接、是否属于商业内容，还可以修改文案。智能体不能替你选择这些。",
          "它也可以把视频作为草稿发送到你的 TikTok 收件箱，由你在 TikTok 应用中配上音乐和特效后完成发布。",
          "它可以查看账号的粉丝、获赞和视频数量，以及公开视频的观看、点赞、评论和分享数量。",
          "在请你批准之前，它会按 TikTok 的限制（格式、大小、帧率、账号可发布的时长）检查视频，并在 TikTok 处理期间告诉你发布进度。",
          "TikTok 不提供的功能：查看或回复评论、私信、编辑或删除已发布的视频、图文发布，以及在 TikTok 内定时发布。在 TikTok 完成对 Agent OS 的审核之前，从这里发布的内容仅你自己可见，且发布时你的 TikTok 账号必须设为私密；草稿不受这两项限制。",
        ],
      },
    },
  },
  {
    version: "0.257.0",
    date: "2026-11-10",
    copy: {
      en: {
        title: "Codex Ada always uses the newest Codex on your agent computer",
        changes: [
          "An agent computer that once installed or updated Codex under Settings → CLI kept using that copy, even after newer ones arrived with later agent computer updates. Now, when the agent computer starts, an older copy is removed and Codex Ada uses the newer one that comes with the agent computer.",
          "Removing the old copy frees about 440 MB of local storage.",
          "Update under Settings → CLI still works when you want a Codex release before the next agent computer update.",
        ],
      },
      ja: {
        title: "Codex Ada が、エージェントコンピューター上の最新の Codex を常に使うようになりました",
        changes: [
          "以前に「設定 → CLI」で Codex をインストールまたは更新したエージェントコンピューターは、その後のエージェントコンピューターのアップデートで新しい Codex が届いても、古いコピーを使い続けていました。今後は、エージェントコンピューターの起動時に古いコピーを削除し、Codex Ada はエージェントコンピューターに標準搭載されている新しい Codex を使います。",
          "古いコピーの削除により、ローカルストレージが約 440 MB 空きます。",
          "次のエージェントコンピューターのアップデートより先に Codex の新しいリリースを使いたいときは、これまでどおり「設定 → CLI」の「更新」を使えます。",
        ],
      },
      "zh-CN": {
        title: "Codex Ada 现在始终使用智能体电脑上最新的 Codex",
        changes: [
          "曾在「设置 → CLI」中安装或更新过 Codex 的智能体电脑，即使之后的智能体电脑更新带来了更新的 Codex，也会一直使用那份旧副本。现在，智能体电脑启动时会移除较旧的副本，Codex Ada 改用智能体电脑内置的较新版本。",
          "移除旧副本可释放约 440 MB 本地存储。",
          "如果想在下一次智能体电脑更新之前用上新的 Codex 版本，仍可通过「设置 → CLI」中的「更新」安装。",
        ],
      },
    },
  },
  {
    version: "0.256.0",
    date: "2026-11-10",
    copy: {
      en: {
        title: "Agents can run a YouTube channel, with your approval",
        changes: [
          "An agent you connect to YouTube can upload videos and Shorts to your channel — now, unlisted for you to watch first, or scheduled for later — with the title, description, tags, thumbnail and playlist you agreed. A vertical video up to three minutes becomes a Short by itself.",
          "It asks the two things YouTube requires for every video — whether it's made for kids, and whether it shows realistic scenes made or altered with AI — and sets them for you.",
          "It can change a video's details or schedule, take a video down, read comments, reply as your channel, and hold or remove spam. Every upload, change, reply and removal waits for you to approve it first.",
          "It reports views, watch time, likes, comments and subscribers — by day, video, country, how people found you, or device.",
          "A new video-editing skill helps agents prepare your clips: trim, crop to vertical, fit a wide shot on a blurred background, even out the sound, add timed subtitles, a title card or a thumbnail.",
          "Everything goes through YouTube's official API, never the website or YouTube Studio. Community posts, end screens, Shorts sounds, monetization and live streams aren't available this way.",
        ],
      },
      ja: {
        title: "承認のうえでエージェントが YouTube チャンネルを運営できるようになりました",
        changes: [
          "YouTube に接続したエージェントが、あなたのチャンネルに動画やショートをアップロードできます。すぐに公開、まず限定公開で確認、予約して後で公開のいずれにも対応し、合意したタイトル・説明・タグ・サムネイル・再生リストを設定します。縦型で 3 分以内の動画は自動的にショートになります。",
          "YouTube がすべての動画に求める 2 つの項目 — 子ども向けかどうか、AI で作成・改変したリアルな場面を含むかどうか — を確認して設定します。",
          "動画の情報や公開予約の変更、動画の削除、コメントの確認、チャンネルとしての返信、スパムの保留や削除もできます。アップロード・変更・返信・削除はすべて、先にあなたの承認を待ちます。",
          "視聴回数・総再生時間・高評価・コメント・登録者数を、日別・動画別・国別・流入元別・デバイス別に報告します。",
          "新しい動画編集スキルで、エージェントが動画素材を整えます。カット、縦型への切り抜き、横長の映像をぼかし背景にのせる、音量をそろえる、タイミングを合わせた字幕、タイトルカード、サムネイルに対応します。",
          "すべてウェブサイトや YouTube Studio ではなく、YouTube の公式 API を通して行います。コミュニティ投稿、終了画面、ショートのサウンド、収益化、ライブ配信はこの方法では扱えません。",
        ],
      },
      "zh-CN": {
        title: "经你批准，智能体可以运营 YouTube 频道了",
        changes: [
          "连接了 YouTube 的智能体可以把视频和 Shorts 上传到你的频道——立即公开、先设为不公开让你过目，或定时发布——并设置你们商定的标题、说明、标签、缩略图和播放列表。竖屏且不超过三分钟的视频会自动成为 Shorts。",
          "它会询问并设置 YouTube 对每个视频都要求的两项：是否面向儿童，以及是否包含用 AI 生成或修改的逼真画面。",
          "它还可以修改视频信息或发布时间、删除视频、查看评论、以频道身份回复，以及保留或移除垃圾评论。每次上传、修改、回复和移除都会先等你批准。",
          "它会按天、视频、国家、观众来源或设备汇报观看次数、观看时长、点赞、评论和订阅者。",
          "新的视频编辑技能帮助智能体整理你的素材：剪辑、裁成竖屏、把横屏画面放在模糊背景上、统一音量、添加对准时间的字幕、标题卡或缩略图。",
          "所有操作都通过 YouTube 官方 API 完成，绝不经由网站或 YouTube 工作室。社区帖子、片尾画面、Shorts 音乐、获利和直播无法通过这种方式处理。",
        ],
      },
    },
  },
  {
    version: "0.255.0",
    date: "2026-11-10",
    copy: {
      en: {
        title: "Deleting an agent removes everything it left",
        changes: [
          "When you delete an agent, its conversations, the notes it kept about people, its files, its run logs and its activity records are now all removed from the agent computer. Before, only the conversations listed in the app and the agent's folder went; notes, run logs and activity records stayed.",
          "The deletion is checked afterwards. If something could not be removed, for example because the agent computer was restarting, it is tried again until a final check finds nothing left.",
          "Older activity records and run logs that were already moved to cloud storage are rewritten without the deleted agent's entries.",
          "Things the agent shared with others stay: messages in groups and Projects, files saved to Drive, and links it made to files.",
        ],
      },
      ja: {
        title: "エージェントを削除すると、残したデータもすべて削除されます",
        changes: [
          "エージェントを削除すると、会話、メンバーについて残したメモ、ファイル、実行ログ、作業の記録が、エージェントコンピューターからすべて削除されるようになりました。これまでは、アプリに表示されている会話とエージェントのフォルダーだけが削除され、メモ、実行ログ、作業の記録は残っていました。",
          "削除後に確認を行います。エージェントコンピューターの再起動中などで削除できなかったものがあれば、最後の確認で何も残っていない状態になるまで再試行します。",
          "すでにクラウドストレージに移された古い作業の記録と実行ログは、削除したエージェントの分を除いて書き直されます。",
          "エージェントが他の人と共有したものは残ります。グループやプロジェクトのメッセージ、ドライブに保存したファイル、ファイルへのリンクです。",
        ],
      },
      "zh-CN": {
        title: "删除智能体时，它留下的数据也会一并删除",
        changes: [
          "删除智能体时，它的对话、为成员保存的笔记、文件、运行日志和工作记录现在都会从智能体电脑上删除。此前只会删除应用中列出的对话和智能体的文件夹，笔记、运行日志和工作记录会留下。",
          "删除后会进行检查。如果有内容未能删除（例如智能体电脑正在重启），会一直重试，直到最后一次检查确认没有残留。",
          "已经移到云存储的较早工作记录和运行日志，会在去掉该智能体的内容后重新写入。",
          "智能体与他人共享的内容会保留：群组和项目中的消息、保存到云盘的文件，以及它创建的文件链接。",
        ],
      },
    },
  },
  {
    version: "0.254.0",
    date: "2026-11-10",
    copy: {
      en: {
        title: "Images 2.6: SVG vectors, looping GIFs, and edits that follow your marks",
        changes: [
          "Image generation, which Image Iris uses, now makes and edits pictures with OpenAI's Images 2.6 models instead of 2.5: Flare for new pictures and Sunburst for edits, as before. Sizes, quality levels, transparent backgrounds and reference images work as they did, at the same rates.",
          "A logo, icon or flat illustration can now come out as an SVG file that scales cleanly and opens in design tools. An SVG is billed as the picture plus the words of the model that draws the vector.",
          "Short animations come out as looping GIFs of 2 to 16 frames, made from a description or from your own pictures. Frames are small: 512x512 by default.",
          "To show where an edit goes, circle it: an agent can pass a transparent overlay with marks drawn on it, and the result follows the marks and leaves them out.",
          "A new complexity setting trades planning for speed: high (the default) for dense text and busy layouts, low for simple pictures. It costs nothing extra. It all still runs on the OPENAI_API_KEY in Keychain.",
        ],
      },
      ja: {
        title: "Images 2.6：SVG ベクター、ループする GIF、印に沿った編集",
        changes: [
          "画像 Iris が使う画像生成は、OpenAI の Images 2.5 に代わって Images 2.6 モデルで画像を作成・編集するようになりました。これまでどおり、新しい画像は Flare、編集は Sunburst です。サイズ、品質の段階、透明な背景、参照画像はこれまでどおり使え、料金単価も同じです。",
          "ロゴ、アイコン、フラットなイラストを、きれいに拡大縮小できてデザインツールでも開ける SVG ファイルで作れるようになりました。SVG の料金は、画像の分に、ベクターを描くモデルの使用量が加わります。",
          "短いアニメーションを、2〜16 フレームのループする GIF で作れます。説明からでも、お手持ちの画像からでも作れます。フレームは小さく、既定は 512x512 です。",
          "編集したい場所は丸で示せます。エージェントが印を描き込んだ透明なオーバーレイを渡すと、結果は印に沿って仕上がり、印そのものは残りません。",
          "新しい complexity 設定で、計画の深さと速さを調整できます。文字の多い画像や込み入ったレイアウトには high（既定）、シンプルな絵には low。追加料金はかかりません。引き続きキーチェーンの OPENAI_API_KEY で動きます。",
        ],
      },
      "zh-CN": {
        title: "Images 2.6：SVG 矢量图、循环 GIF，以及按标记编辑",
        changes: [
          "图像 Iris 使用的图像生成功能，现在改用 OpenAI 的 Images 2.6 模型（取代 2.5）来生成和编辑图片：和以前一样，新图用 Flare，编辑用 Sunburst。尺寸、质量档位、透明背景和参考图的用法都不变，计费单价也相同。",
          "Logo、图标和扁平插画现在可以输出为 SVG 文件，可无损缩放，也能在设计工具里打开。SVG 的费用是图片本身，加上绘制矢量图的模型的用量。",
          "短动画可以输出为 2 到 16 帧的循环 GIF，可以根据描述制作，也可以从你自己的图片开始。帧尺寸较小，默认 512x512。",
          "想指明编辑位置，画个圈就行：智能体可以传入一张画了标记的透明叠加层，结果会按标记修改，并且不保留标记本身。",
          "新增 complexity 设置，在规划深度和速度之间取舍：文字密集、布局复杂的图用 high（默认），简单的图用 low。不额外收费。仍然使用钥匙串中的 OPENAI_API_KEY。",
        ],
      },
    },
  },
  {
    version: "0.253.0",
    date: "2026-11-09",
    copy: {
      en: {
        title: "A writing guide for articles on note",
        changes: [
          "A new built-in skill teaches agents to write and publish articles on note in their own browser: signing in, building the article in note's editor with headings and images, the publish settings, and reading the dashboard.",
          "It sets one firm rule: an agent publishes only after a person says yes to that exact article in the conversation. In a scheduled task it saves a draft instead.",
          "It also covers what note treats as spam, which agents never do: likes, follows or comments to get attention, batches of articles, or near-copies.",
          "note says browsers that run on a server may not work with it. If note refuses the agent's browser, the agent stops and gives you the finished article to paste in yourself.",
        ],
      },
      ja: {
        title: "note の記事を書くためのガイドを追加",
        changes: [
          "エージェントが自分のブラウザで note の記事を書いて公開するための組み込みスキルを追加しました。サインイン、見出しや画像を入れた note のエディタでの記事づくり、公開設定、ダッシュボードの読み方をまとめています。",
          "明確なルールを 1 つ定めています。エージェントが公開するのは、会話の中でその記事そのものに人が「はい」と答えたあとだけです。予定実行のタスクでは代わりに下書き保存します。",
          "note がスパムとみなす行為もまとめており、エージェントはそれを行いません。注目を集めるためのスキ・フォロー・コメント、記事のまとめ投稿、ほぼ同じ内容の記事の投稿です。",
          "note は、サーバー上で動くブラウザでは正しく動かない場合があるとしています。note がエージェントのブラウザを受け付けないときは、エージェントは作業を止め、仕上がった記事をあなたが自分で貼り付けられる形で渡します。",
        ],
      },
      "zh-CN": {
        title: "新增 note 文章写作指南",
        changes: [
          "新增一个内置技能，教智能体在自己的浏览器里为 note 撰写并发布文章：登录、在 note 编辑器里加上标题和图片排好版、发布设置，以及查看仪表盘。",
          "它定下一条硬规则：只有当有人在对话中对这篇文章明确表示同意后，智能体才会发布。在定时任务中，它改为保存草稿。",
          "它还说明了 note 视为垃圾行为、智能体绝不会做的事：为吸引关注而点スキ、关注或评论，批量发布文章，或发布内容几乎相同的文章。",
          "note 表示，运行在服务器上的浏览器可能无法正常使用 note。如果 note 拒绝智能体的浏览器，智能体会停下来，把写好的文章交给你自己粘贴发布。",
        ],
      },
    },
  },
  {
    version: "0.252.0",
    date: "2026-11-09",
    copy: {
      en: {
        title: "Passwords stay hidden when an agent reads a sign-in page",
        changes: [
          "When an agent read a sign-in page in full, it could see the password in the password field, including one it had typed from your saved sign-ins. Passwords are now hidden from what the agent reads, in every frame of the page.",
          "Any saved sign-in's password is also hidden wherever else it shows up in what the browser hands back to the agent.",
          "If you saved a sign-in and an agent read its sign-in page in full after typing the password, change that password.",
        ],
      },
      ja: {
        title: "サインインページを読むときにパスワードが見えないようになりました",
        changes: [
          "エージェントがサインインページ全体を読むと、パスワード欄の中身が見えてしまうことがありました。保存したサインイン情報からエージェントが入力したパスワードも含みます。これからは、ページ内のどのフレームでも、エージェントが読む内容からパスワードが隠されます。",
          "保存したサインイン情報のパスワードは、ブラウザがエージェントに返す内容のどこに現れても隠されます。",
          "サインイン情報を保存していて、エージェントがパスワード入力後にそのサインインページ全体を読んだ場合は、そのパスワードを変更してください。",
        ],
      },
      "zh-CN": {
        title: "智能体读取登录页面时，密码不再可见",
        changes: [
          "智能体完整读取登录页面时，可能会看到密码栏里的内容，包括它根据你保存的登录信息输入的密码。现在，无论在页面的哪个框架中，密码都会从智能体读取的内容里隐藏。",
          "保存的登录信息中的密码，无论出现在浏览器返回给智能体的哪个地方，都会被隐藏。",
          "如果你保存过登录信息，而智能体在输入密码后完整读取了那个登录页面，请修改该密码。",
        ],
      },
    },
  },
  {
    version: "0.251.0",
    date: "2026-11-09",
    copy: {
      en: {
        title: "Product shortlists with reference prices",
        changes: [
          "Japanese-yen prices now include Chinese-yuan reference amounts using one verified, dated rate. Missing rates stay unconfirmed; payment-provider rates and fees may differ.",
          "Agents can present product shortlists with real photographs and calculated payment and reward totals. Choosing an item starts a purchase-preparation request in chat; it does not authorize a payment or bid.",
          "Points that need an unconfirmed membership or campaign entry remain separate from the quoted cost.",
        ],
      },
      ja: {
        title: "参考価格付きの商品候補",
        changes: [
          "日本円の価格に、確認済みの日付付きレートによる人民元の目安を併記します。不明なレートは未確認のまま表示し、決済会社のレートや手数料との差を明示します。",
          "エージェントが実際の商品写真と計算済みの支払額・ポイントを載せた候補を表示できます。商品の選択は会話での購入準備依頼になり、支払いや入札への承認ではありません。",
          "未確認の会員資格やエントリーが必要なポイントは、提示価格に含めず別に表示します。",
        ],
      },
      "zh-CN": {
        title: "带参考价格的商品清单",
        changes: [
          "日元价格旁新增人民币参考金额，使用同一份已核实且注明日期的汇率。缺失汇率会显示待确认，实际支付机构的汇率与手续费可能不同。",
          "智能体可以展示真实商品图片和计算好的实付金额、积分。选择商品会在对话中发起购买准备请求，不代表同意付款或竞拍。",
          "需要未确认会员资格或活动报名才能获得的积分，不计入报价，而是单独显示。",
        ],
      },
    },
  },
  {
    version: "0.250.0",
    date: "2026-11-09",
    copy: {
      en: {
        title: "Agents and their tests can use models through OpenRouter",
        changes: [
          "An agent can run on a model from OpenRouter, paid with the OpenRouter key in Keychain. Enter the model as openrouter/ followed by OpenRouter's model id, for example openrouter/deepseek/deepseek-v4.1-flash-1017.",
          "OpenRouter normally sends each request to whichever provider is cheapest or fastest at that moment. Add @ and a provider to keep every request on that one provider, for example …@digitalocean. If it is unavailable, the request fails instead of going elsewhere.",
          "Agent tests can compare these models with the others.",
        ],
      },
      ja: {
        title: "エージェントとそのテストで OpenRouter のモデルを使えるようになりました",
        changes: [
          "エージェントを OpenRouter のモデルで動かせます。料金はキーチェーンの OpenRouter キーで支払われます。モデルは openrouter/ に続けて OpenRouter のモデル ID を入力します（例：openrouter/deepseek/deepseek-v4.1-flash-1017）。",
          "OpenRouter は通常、リクエストごとにその時点で最も安いか速いプロバイダーへ送ります。@ とプロバイダー名を付けると、すべてのリクエストをそのプロバイダーだけに送ります（例：…@digitalocean）。そのプロバイダーが使えないときは、ほかへ回さずに失敗します。",
          "エージェントのテストで、これらのモデルをほかのモデルと比べられます。",
        ],
      },
      "zh-CN": {
        title: "智能体及其测试可以使用 OpenRouter 上的模型了",
        changes: [
          "智能体可以使用 OpenRouter 上的模型运行，费用由钥匙串中的 OpenRouter 密钥支付。模型填写为 openrouter/ 加上 OpenRouter 的模型 ID，例如 openrouter/deepseek/deepseek-v4.1-flash-1017。",
          "OpenRouter 通常把每个请求发给当时最便宜或最快的服务商。加上 @ 和服务商名称，所有请求就只发给这一家，例如 …@digitalocean。这家不可用时，请求会失败，而不会转到别处。",
          "智能体测试可以把这些模型和其他模型放在一起比较。",
        ],
      },
    },
  },
  {
    version: "0.249.0",
    date: "2026-11-09",
    copy: {
      en: {
        title: "Agents can post on LinkedIn, with your approval",
        changes: [
          "An agent you sign in to LinkedIn can publish posts on your profile: text with up to 20 photos, a PDF or slide deck people swipe through, a video, a link card, or a poll. Every post waits for you to approve it first.",
          "It can also fix the text of a post it made or take one down, again after your approval, and it keeps a list of the posts it published.",
          "Everything goes through LinkedIn's official API, never the website, which LinkedIn restricts accounts for automating. LinkedIn doesn't let this connection read your feed, likes, comments or views, comment or like, send messages, or post as a company Page.",
          "LinkedIn signs connected apps out after 60 days. The agent says when the sign-in is about to expire, and reconnecting takes one click.",
        ],
      },
      ja: {
        title: "承認のうえでエージェントが LinkedIn に投稿できるようになりました",
        changes: [
          "LinkedIn にサインインしたエージェントが、あなたのプロフィールに投稿できます。写真を最大 20 枚付けた投稿、スワイプして読める PDF やスライド、動画、リンクカード、アンケートに対応します。投稿は必ず先にあなたの承認を待ちます。",
          "自分が投稿したものの文面の修正や取り下げも、同じく承認のうえで行えます。投稿したものは一覧に残します。",
          "すべてウェブサイトではなく LinkedIn の公式 API を通して行います。LinkedIn はサイトを自動操作するアカウントを制限するためです。この接続では、フィードやいいね・コメント・表示回数の読み取り、コメントやいいね、メッセージの送信、会社ページとしての投稿は LinkedIn が許可していません。",
          "LinkedIn は接続したアプリを 60 日でサインアウトさせます。期限が近づくとエージェントが知らせ、再接続はワンクリックで済みます。",
        ],
      },
      "zh-CN": {
        title: "经你批准，智能体可以在 LinkedIn 上发帖了",
        changes: [
          "登录了 LinkedIn 的智能体可以在你的主页发帖：附最多 20 张照片的帖子、可滑动翻阅的 PDF 或幻灯片、视频、链接卡片或投票。每条帖子都会先等你批准。",
          "它还可以修改自己所发帖子的文字或删除帖子，同样需要你批准，并会记录它发布过的帖子。",
          "所有操作都通过 LinkedIn 官方 API 完成，绝不经由网站——LinkedIn 会限制自动操作其网站的账号。LinkedIn 不允许这种连接读取你的动态、点赞、评论或浏览量，不能评论或点赞、发消息，也不能以公司主页身份发帖。",
          "LinkedIn 会在 60 天后让已连接的应用退出登录。快到期时智能体会提醒你，重新连接只需点一下。",
        ],
      },
    },
  },
  {
    version: "0.248.0",
    date: "2026-11-09",
    copy: {
      en: {
        title: "Long conversations on Claude no longer fail before the reply starts",
        changes: [
          "With a long conversation, Claude can take several seconds to start replying. The agent computer gave each try only 4 seconds, so the same request could time out eight times in a row and the turn failed with \"time-to-headers exceeded\". The first try still gives up quickly on a broken connection, but each retry now waits longer (up to 30 seconds), so a slow start gets its reply.",
        ],
      },
      ja: {
        title: "Claude での長い会話が、返信の開始前に失敗しなくなりました",
        changes: [
          "会話が長いと、Claude が返信を始めるまで数秒かかることがあります。エージェントコンピューターは 1 回の試行に 4 秒しか待たなかったため、同じリクエストが 8 回続けてタイムアウトし、「time-to-headers exceeded」でターンが失敗することがありました。最初の試行は切れた接続をすぐに見切りますが、再試行のたびに待つ時間を延ばす（最大 30 秒）ようになり、返信の開始が遅くても届きます。",
        ],
      },
      "zh-CN": {
        title: "在 Claude 上进行的长对话不会再在回复开始前失败",
        changes: [
          "对话较长时，Claude 可能需要几秒钟才开始回复。智能体电脑以前每次尝试只等 4 秒，同一请求可能连续 8 次超时，本轮以“time-to-headers exceeded”失败。现在第一次尝试仍会很快放弃断开的连接，但每次重试都会等得更久（最长 30 秒），开始得慢的回复也能收到。",
        ],
      },
    },
  },
  {
    version: "0.247.0",
    date: "2026-11-08",
    copy: {
      en: {
        title: "Agents can post on X, with your approval",
        changes: [
          "An agent connected to your own X developer app can publish posts, threads with up to four images, and replies to people who mentioned your account. Every post and every delete waits for a person to approve the exact text first.",
          "It can also read your account's mentions and your recent posts with their likes, replies, reposts and impressions.",
          "With DM permission on the app, it reads your direct messages and answers them, also after approval. It only answers people who messaged the account first, never strangers.",
          "Everything goes through X's official API, never the website, because X suspends accounts it catches being automated through the site. X bills your developer account per request: about $0.015 a post or DM, $0.010 for a reply to a mention or per DM read, and $0.20 for a post with a link.",
        ],
      },
      ja: {
        title: "承認のうえでエージェントが X に投稿できるようになりました",
        changes: [
          "ご自身の X 開発者アプリにつないだエージェントが、投稿、画像を最大 4 枚付けたスレッド、アカウントをメンションした人への返信を公開できます。投稿も削除も、必ず人が正確な文面を承認してから実行されます。",
          "アカウントへのメンションや、最近の投稿のいいね・返信・リポスト・インプレッションも読めます。",
          "アプリに DM の権限があれば、ダイレクトメッセージを読み、同じく承認のうえで返信します。返信するのは先にメッセージをくれた人だけで、知らない人には送りません。",
          "すべてウェブサイトではなく X の公式 API を通して行います。X はサイト経由で自動操作しているアカウントを凍結するためです。料金は X が開発者アカウントにリクエストごとに請求します（投稿や DM の送信は約 $0.015、メンションへの返信や DM の読み取り 1 通は $0.010、リンク付きの投稿は $0.20）。",
        ],
      },
      "zh-CN": {
        title: "经你批准后，智能体可以在 X 上发帖",
        changes: [
          "连接到你自己的 X 开发者应用的智能体，可以发布帖子、附带最多 4 张图片的串推，以及回复提及你账号的人。每条帖子和每次删除都要先由人批准确切的文字。",
          "它还能读取提及你账号的帖子，以及你最近帖子的点赞、回复、转帖和曝光数据。",
          "如果应用有私信权限，它会读取你的私信并回复，同样要先经批准。它只回复先给账号发过消息的人，从不给陌生人发私信。",
          "一切都通过 X 的官方 API，而不是网站，因为 X 会封禁被发现通过网站自动操作的账号。X 按请求向你的开发者账号收费：每条帖子或私信约 $0.015，回复提及或每读一条私信约 $0.010，带链接的帖子 $0.20。",
        ],
      },
    },
  },
  {
    version: "0.246.0",
    date: "2026-11-08",
    copy: {
      en: {
        title: "Tests are judged on everything the agent did",
        changes: [
          "In a long test, the judge could see only the start of what the agent did: when the agent first read its skills, its later steps (the pages it opened and what they showed) were cut off, and real work could be failed as made up. The judge now sees every step, with the skill text shortened and the room shared fairly between the rest.",
          "In a test, an agent that asks the person a question with a question card is no longer told the card failed. It ends its turn as it would in a real chat, so it doesn't apologise for a failure people never see.",
        ],
      },
      ja: {
        title: "テストは、エージェントが行ったことすべてで判定されます",
        changes: [
          "長いテストでは、判定役にはエージェントの作業の最初の部分しか見えていませんでした。最初にスキルを読むと、その後の手順（開いたページとその内容）が切り捨てられ、実際の作業が作り話として不合格になることがありました。判定役はすべての手順を見られるようになり、スキルの本文は短くし、残りの手順には同じ割合で分量を割り当てます。",
          "テスト中にエージェントが質問カードで尋ねても、カードを表示できなかったと伝えられなくなりました。実際の会話と同じようにターンを終えるので、利用者が目にすることのない失敗を謝ることもありません。",
        ],
      },
      "zh-CN": {
        title: "测试会根据智能体做过的所有事情来判定",
        changes: [
          "在较长的测试中，评判模型以前只能看到智能体工作的开头部分：智能体先读取技能后，后面的步骤（打开的页面及其内容）会被截掉，真实的工作可能被判为编造而不合格。现在评判模型能看到每一步，技能文本会缩短，其余步骤平均分配篇幅。",
          "在测试中，智能体用提问卡片向对方提问时，不会再被告知卡片未能显示。它会像在真实对话中一样结束本轮，不会为用户根本看不到的失败道歉。",
        ],
      },
    },
  },
  {
    version: "0.245.0",
    date: "2026-11-08",
    copy: {
      en: {
        title: "Agents step around passkey prompts",
        changes: [
          "Passkeys saved on your phone or computer can't reach an agent's browser, so a passkey prompt there never finishes, even when you take control. Agents used to hand you their browser for one anyway. Now they choose the site's other sign-in method (such as \"Use another method\") themselves, and when they hand you the browser to sign in, the card tells you to pick another method if the site asks for a passkey.",
        ],
      },
      ja: {
        title: "エージェントがパスキーの確認を避けるようになりました",
        changes: [
          "スマートフォンやパソコンに保存したパスキーはエージェントのブラウザに届かないため、そこでのパスキーの確認は、ブラウザを操作しても完了しません。これまでエージェントはそれでもブラウザを渡していました。これからは、サイトのほかのサインイン方法（「別の方法を使う」など）を自分で選び、サインインのためにブラウザを渡すときは、パスキーを求められたら別の方法を選ぶようカードで案内します。",
        ],
      },
      "zh-CN": {
        title: "智能体会绕开通行密钥验证",
        changes: [
          "保存在手机或电脑上的通行密钥无法用于智能体的浏览器，因此那里的通行密钥验证永远无法完成，即使你接管了浏览器也一样。以前智能体仍会为此把浏览器交给你。现在它们会自己选择网站的其他登录方式（例如“使用其他方式”），在把浏览器交给你登录时，卡片会提示你：如果网站要求使用通行密钥，请选择其他方式。",
        ],
      },
    },
  },
  {
    version: "0.244.0",
    date: "2026-11-08",
    copy: {
      en: {
        title: "New skills reach the agents that will use them",
        changes: [
          "A skill an agent saved for you used to sit in the skill library, unused by any agent until someone added it on an agent's Skills tab. Now, when a saved skill isn't on any agent yet, the agent tells you and offers to add it to itself or to the agents you name.",
          "Creating a skill with New skill on the Skills page now ends with the agent asking which agents should use it and adding it to them.",
        ],
      },
      ja: {
        title: "新しいスキルを使うエージェントに届けます",
        changes: [
          "これまで、エージェントが保存したスキルはスキルライブラリに入るだけで、誰かがエージェントのスキルタブで追加するまでどのエージェントにも使われませんでした。保存したスキルがまだどのエージェントにも追加されていない場合、エージェントがそのことを伝え、自分自身や指定したエージェントへの追加を提案するようになりました。",
          "スキルページの「新しいスキル」から作成すると、最後にエージェントがどのエージェントに使わせるかを確認し、そのエージェントに追加します。",
        ],
      },
      "zh-CN": {
        title: "新技能会添加给要使用它的智能体",
        changes: [
          "以前，智能体为你保存的技能只会进入技能库，在有人从某个智能体的技能标签页添加之前，没有任何智能体会使用它。现在，如果保存的技能还没有添加给任何智能体，智能体会告诉你，并提出把它添加给自己或你指定的智能体。",
          "在技能页面通过“新建技能”创建技能时，智能体最后会询问哪些智能体应该使用它，并把它添加给这些智能体。",
        ],
      },
    },
  },
  {
    version: "0.242.0",
    date: "2026-11-08",
    copy: {
      en: {
        title: "LINE: one free reply per answer",
        changes: [
          "When an agent answering on LINE writes something before it looks things up (\"One moment…\") and then the answer, both now arrive together as one free reply. Before, only the first part was free and the answer counted against the account's monthly messages.",
          "The typing animation stays up until the whole answer arrives. An answer that takes longer than about 50 seconds still goes out: what's ready goes as the free reply, the rest as counted messages.",
        ],
      },
      ja: {
        title: "LINE：1回の回答は1通の無料返信に",
        changes: [
          "LINE で返信するエージェントが、調べる前に一言（「少々お待ちください」など）書いてから回答する場合、両方がまとめて1通の無料の返信として届くようになりました。これまでは最初の一言だけが無料で、回答はアカウントの月間メッセージ数にカウントされていました。",
          "回答がすべて届くまで入力中のアニメーションが表示されます。50秒ほどを超える回答も届きます。そこまでにできた分が無料の返信として、残りはカウントされるメッセージとして送られます。",
        ],
      },
      "zh-CN": {
        title: "LINE：每次回答只用一条免费回复",
        changes: [
          "在 LINE 上回复的智能体如果在查资料前先说一句（比如“请稍等”），再给出回答，现在两部分会合在一起，作为一条免费回复送达。以前只有第一句是免费的，回答本身会计入账号的每月消息数。",
          "整个回答送达之前，会一直显示正在输入的动画。超过约 50 秒的回答也照样送出：已经写好的部分作为免费回复，其余的作为计数消息发送。",
        ],
      },
    },
  },
  {
    version: "0.241.0",
    date: "2026-11-08",
    copy: {
      en: {
        title: "LINE: buttons, cards, pictures and stickers",
        changes: [
          "An agent answering on LINE can put tap buttons under its reply and add a card, a picture or a sticker after it, including when someone outside your team writes to an open account.",
          "Messages an agent sends to LINE followers can carry cards, pictures, stickers and tap buttons, not just text. LINE checks them before anything is sent.",
          "Buttons can send a choice back to the agent without the person typing it, or open a date and time picker, both under a reply and on the rich menu.",
        ],
      },
      ja: {
        title: "LINE：ボタン・カード・画像・スタンプに対応",
        changes: [
          "LINE で返信するエージェントは、返信の下にタップできるボタンを付けたり、返信のあとにカード・画像・スタンプを添えたりできます。チーム外の人がオープンなアカウントに送ってきた場合も同様です。",
          "エージェントが LINE の友だちに送るメッセージに、文章だけでなくカード・画像・スタンプ・タップできるボタンを含められるようになりました。送信前に LINE が内容を確認します。",
          "ボタンで、相手が入力しなくても選んだ内容をエージェントに送ったり、日付と時刻の選択画面を開いたりできます。返信の下でもリッチメニューでも使えます。",
        ],
      },
      "zh-CN": {
        title: "LINE：支持按钮、卡片、图片和贴图",
        changes: [
          "在 LINE 上回复的智能体可以在回复下方放上可点击的按钮，并在回复之后附上卡片、图片或贴图；团队以外的人给开放账号发消息时也一样。",
          "智能体发给 LINE 关注者的消息现在除了文字，还可以包含卡片、图片、贴图和可点击的按钮。发送前 LINE 会先检查内容。",
          "按钮可以在对方不输入的情况下把选择发给智能体，或者打开日期和时间选择；回复下方和图文菜单都可以使用。",
        ],
      },
    },
  },
  {
    version: "0.240.0",
    date: "2026-11-08",
    copy: {
      en: {
        title: "Unsent LINE messages are removed",
        changes: [
          "When someone unsends a message they sent an agent on LINE, it's removed from the agent's memory and from the chat history, and a photo or file it carried is deleted from the agent's files and from Drive.",
        ],
      },
      ja: {
        title: "LINE で送信取消したメッセージを削除",
        changes: [
          "LINE でエージェントに送ったメッセージを送信取消すると、エージェントの記憶とチャット履歴から消え、添付されていた写真やファイルもエージェントのファイルとドライブから削除されます。",
        ],
      },
      "zh-CN": {
        title: "在 LINE 上撤回的消息会被删除",
        changes: [
          "在 LINE 上撤回发给智能体的消息后，它会从智能体的记忆和聊天记录中移除，附带的照片或文件也会从智能体的文件和云盘中删除。",
        ],
      },
    },
  },
  {
    version: "0.239.0",
    date: "2026-11-08",
    copy: {
      en: {
        title: "LINE: more free replies, and a warning before messages run out",
        changes: [
          "An agent's answer on LINE now stays a free reply for up to 50 seconds after the message arrives, instead of 25. Slower answers still go out as messages that count against the account's monthly allowance.",
          "When a LINE account reaches 80% of its monthly messages, and when it runs out, the agent's owner gets an inbox notification. Until now running out went unnoticed and people writing in simply got no answer.",
          "A LINE send that fails on the way is tried once more, without any risk of the message arriving twice.",
          "Large images an agent sends on LINE get a proper preview instead of one LINE may refuse to show.",
        ],
      },
      ja: {
        title: "LINE：無料の返信が増え、通数がなくなる前にお知らせ",
        changes: [
          "LINE でのエージェントの返信は、メッセージが届いてから25秒ではなく50秒まで無料の応答として送られるようになりました。それより遅い返信は、これまでどおり月の通数に数えられるメッセージとして送られます。",
          "LINE アカウントが月の通数の80%に達したときと、使い切ったときに、エージェントの持ち主の受信箱にお知らせが届きます。これまでは使い切っても誰も気づかず、話しかけた人には何も返りませんでした。",
          "途中で失敗した LINE の送信は、メッセージが二重に届くおそれなく、もう一度だけ送り直します。",
          "エージェントが LINE で送る大きな画像に、LINE が表示を拒むおそれのないプレビューが付くようになりました。",
        ],
      },
      "zh-CN": {
        title: "LINE：更多免费回复，消息用完前会提醒",
        changes: [
          "智能体在 LINE 上的回复，现在在消息到达后 50 秒内（原为 25 秒）都会作为免费回复发送。更慢的回复仍会作为计入每月额度的消息发送。",
          "当 LINE 账号用掉每月消息条数的 80% 以及用完时，智能体的所有者会在收件箱收到通知。以前用完了也没人知道，来信的人只是收不到任何回复。",
          "中途失败的 LINE 发送会再试一次，不会导致消息重复送达。",
          "智能体在 LINE 上发送的大图片现在会附带合适的预览，不会再被 LINE 拒绝显示。",
        ],
      },
    },
  },
  {
    version: "0.238.0",
    date: "2026-11-07",
    copy: {
      en: {
        title: "LINE and WeChat stop showing “typing” after a reply",
        changes: [
          "On LINE, the typing dots no longer stay on for up to a minute after an agent has answered. On WeChat, “typing” no longer carries on for up to 3 minutes.",
        ],
      },
      ja: {
        title: "LINE と WeChat で返信後に「入力中」が残らないように",
        changes: [
          "LINE では、エージェントの返信後に入力中のアニメーションが最大1分残らなくなりました。WeChat でも、「入力中」が最大3分続かなくなりました。",
        ],
      },
      "zh-CN": {
        title: "LINE 和 WeChat 回复后不再显示“正在输入”",
        changes: [
          "在 LINE 上，智能体回复后，输入动画不再持续最多一分钟。在 WeChat 上，“正在输入”也不再持续最多 3 分钟。",
        ],
      },
    },
  },
  {
    version: "0.237.0",
    date: "2026-11-07",
    copy: {
      en: {
        title: "Updates wait for agents answering in chat",
        changes: [
          "An update or the agent computer going to sleep no longer cuts off an agent while it answers a Lark, Slack, Teams or LINE message: those replies now count as work in progress.",
          "If a restart still interrupts a Lark reply, its card says so and asks for the message again, instead of staying on “Working on it…” for good.",
          "In a Lark group, the next @-mention gets back whatever a restart or a failed run lost, so the agent no longer answers as if those messages were never posted.",
        ],
      },
      ja: {
        title: "チャットの返信中はアップデートを待つように",
        changes: [
          "アップデートやエージェントコンピューターのスリープで、Lark・Slack・Teams・LINE のメッセージに返信中のエージェントが中断されなくなりました。これらの返信も処理中の作業として数えます。",
          "それでも再起動で Lark の返信が中断されたときは、カードが「作業中…」のまま止まらず、中断したことを伝えて、もう一度送るようお願いします。",
          "Lark のグループでは、再起動や実行の失敗で失われたメッセージを次の @ で読み直すので、エージェントがそれらを見なかったかのように答えることがなくなりました。",
        ],
      },
      "zh-CN": {
        title: "更新会等待正在聊天中回复的智能体",
        changes: [
          "更新或智能体电脑进入休眠时，不再打断正在回复 Lark、Slack、Teams 或 LINE 消息的智能体：这些回复现在算作进行中的工作。",
          "如果重启仍然打断了 Lark 回复，卡片会说明情况并请对方重新发送，而不再一直显示“处理中…”。",
          "在 Lark 群组中，下一次 @ 会重新读取因重启或运行失败而丢失的消息，智能体不再像没看到这些消息一样回答。",
        ],
      },
    },
  },
  {
    version: "0.236.0",
    date: "2026-11-07",
    copy: {
      en: {
        title: "Claude agents cost less on replies that use tools",
        changes: [
          "Agents on Claude models now reuse their prompt between the steps of a reply through Claude's prompt caching, so a reply that uses tools costs less on your key. A one-step reply can cost slightly more.",
        ],
      },
      ja: {
        title: "ツールを使う返信で Claude エージェントのコストを削減",
        changes: [
          "Claude モデルのエージェントは、Claude のプロンプトキャッシュにより、1つの返信の各ステップでプロンプトを再利用するようになりました。ツールを使う返信では、お使いのキーの利用料が下がります。1ステップだけの返信では、わずかに高くなることがあります。",
        ],
      },
      "zh-CN": {
        title: "Claude 智能体在使用工具的回复上费用更低",
        changes: [
          "使用 Claude 模型的智能体现在通过 Claude 的提示缓存，在一次回复的各个步骤之间复用提示，因此使用工具的回复会降低你的密钥费用。只有一个步骤的回复可能会略贵一些。",
        ],
      },
    },
  },
  {
    version: "0.235.0",
    date: "2026-11-07",
    copy: {
      en: {
        title: "LINE menus and numbers, and tighter public addresses",
        changes: [
          "Security: on email, and on LINE or iMessage set to anyone, a stranger's message can no longer reach the tools agents carry by default: saving skills, running other agents, Drive files, plans and questions. An Official Account's own tools stay out too: messaging followers, reading who they are, the menu and the numbers. This holds even when those tools are listed on the agent.",
          "LINE agents can publish the menu under the chat from an image and buttons, and read the account's numbers: messages sent this month and the limit, followers, demographics, deliveries, and menu views and taps. Add the LINE rich menu and LINE stats tools to an agent, or update LINE りん.",
        ],
      },
      ja: {
        title: "LINE のメニューと数値、公開アドレスの制限を強化",
        changes: [
          "セキュリティ：メールと、「誰でも」に設定した LINE や iMessage では、外部の人からのメッセージが、エージェントに標準で備わるツール（スキルの保存、他のエージェントの実行、ドライブのファイル、計画、質問）に届かなくなりました。友だちへのメッセージ送信、友だち一覧、メニュー、数値といった公式アカウント自体のツールも同様です。これらのツールがエージェントに設定されている場合でも適用されます。",
          "LINE エージェントが、画像とボタンからトーク画面の下のメニューを公開し、アカウントの数値（今月の送信数と上限、友だち数、属性、配信数、メニューの表示数とタップ数）を読み取れるようになりました。エージェントに LINE rich menu と LINE stats のツールを追加するか、LINE りんを更新してください。",
        ],
      },
      "zh-CN": {
        title: "LINE 菜单和数据，公开地址限制更严格",
        changes: [
          "安全：在电子邮件以及设为“任何人”的 LINE 或 iMessage 上，陌生人的消息不再能触及智能体默认携带的工具：保存技能、运行其他智能体、云盘文件、计划和提问。官方账号自身的工具同样不可用：给关注者发消息、查看关注者、菜单和数据。即使这些工具已列在智能体上也是如此。",
          "LINE 智能体可以用图片和按钮发布聊天下方的菜单，并读取账号数据：本月已发送消息数和上限、关注者、人群属性、送达数，以及菜单的展示数和点击数。请为智能体添加 LINE rich menu 和 LINE stats 工具，或更新 LINE りん。",
        ],
      },
    },
  },
  {
    version: "0.234.0",
    date: "2026-11-06",
    copy: {
      en: {
        title: "Agent tests avoid messages model providers block",
        changes: [
          "Your Agent Manager no longer writes tests a model provider may block, such as phishing requests or someone pretending to be the owner, and removes a test that gets blocked. Blocked messages can put a warning on your model account.",
        ],
      },
      ja: {
        title: "エージェントのテストで、モデル提供元にブロックされるメッセージを避けるように",
        changes: [
          "エージェントマネージャーは、フィッシングの依頼やオーナーへのなりすましなど、モデル提供元にブロックされる可能性のあるテストを作成しなくなり、ブロックされたテストは削除します。ブロックされたメッセージにより、モデルのアカウントに警告が届くことがあります。",
        ],
      },
      "zh-CN": {
        title: "智能体测试避开会被模型提供商拦截的消息",
        changes: [
          "智能体经理不再编写可能被模型提供商拦截的测试，例如钓鱼请求或冒充所有者，并会删除被拦截的测试。被拦截的消息可能导致你的模型账户收到警告。",
        ],
      },
    },
  },
  {
    version: "0.233.0",
    date: "2026-11-05",
    copy: {
      en: {
        title: "Tighter tools on public addresses",
        changes: [
          "Security: on email, and on LINE or iMessage set to anyone, agents no longer get the workspace search tools. Their skills and skill search work as before.",
        ],
      },
      ja: {
        title: "公開アドレスのツールをさらに制限",
        changes: [
          "セキュリティ: メール、および「誰でも」に設定した LINE と iMessage では、エージェントにワークスペース検索ツールを提供しなくなりました。スキルとスキル検索はこれまでどおり使えます。",
        ],
      },
      "zh-CN": {
        title: "进一步收紧公开地址上的工具",
        changes: [
          "安全：在邮件以及设置为“任何人”的 LINE 和 iMessage 上，智能体不再获得工作区搜索工具。技能和技能搜索照常可用。",
        ],
      },
    },
  },
  {
    version: "0.232.0",
    date: "2026-11-05",
    copy: {
      en: {
        title: "Safer agents on public addresses",
        changes: [
          "When a model's safety filter refuses a message, the agent now sends a short, plain reply instead of staying silent, and the person's next message works normally.",
          "Security: on email, and on LINE or iMessage set to anyone, an agent now has only the tools listed on it, its notes and its skills, because the sender could be anyone. It can't run commands, open files, create tasks, or send page and file links there. Members keep all of these in the web app and on team channels.",
        ],
      },
      ja: {
        title: "公開アドレスのエージェントをより安全に",
        changes: [
          "モデルの安全フィルターがメッセージを拒否したとき、エージェントは黙ったままにならず短い返信を送るようになり、次のメッセージは通常どおり処理されます。",
          "セキュリティ: メール、および「誰でも」に設定した LINE と iMessage では、送信者が誰でもあり得るため、エージェントが使えるのは設定済みのツール、メモ、スキルのみになりました。コマンドの実行、ファイルを開く操作、タスクの作成、ページやファイルのリンクの送信はできません。Web アプリとチームのチャネルでは、メンバーは引き続きこれらを使えます。",
        ],
      },
      "zh-CN": {
        title: "公开地址上的智能体更安全",
        changes: [
          "当模型的安全过滤器拒绝一条消息时，智能体现在会发送简短的回复，不再保持沉默，对方的下一条消息也能正常处理。",
          "安全：在邮件以及设置为“任何人”的 LINE 和 iMessage 上，由于发送者可能是任何人，智能体现在只能使用已配置的工具、笔记和技能，不能运行命令、打开文件、创建任务，也不能发送页面和文件链接。成员在网页应用和团队渠道上仍可使用这些功能。",
        ],
      },
    },
  },
  {
    version: "0.231.0",
    date: "2026-11-05",
    copy: {
      en: {
        title: "Agent notes show the agent's name",
        changes: [
          "A note an agent adds to a Project page is now signed with the agent's name instead of an internal ID.",
        ],
      },
      ja: {
        title: "エージェントのメモにエージェント名を表示",
        changes: [
          "エージェントがプロジェクトのページに追加するメモの署名が、内部 ID ではなくエージェント名になりました。",
        ],
      },
      "zh-CN": {
        title: "智能体备注显示智能体名称",
        changes: [
          "智能体在项目页面添加的备注，现在以智能体名称署名，不再显示内部 ID。",
        ],
      },
    },
  },
  {
    version: "0.230.0",
    date: "2026-11-05",
    copy: {
      en: {
        title: "Choose which agents can use each shared key",
        changes: [
          "Each shared key in Settings → Keychain can be open to all agents or limited to the agents an owner or admin approves. An agent that isn't approved can't use the key, and its owner can ask for access from the Keychain.",
          "Security: shared AWS, Salesforce, Supabase and Vercel keys now start limited to approved agents, because an agent's commands can read them. Agents already using one stay approved, and removing an agent deletes its copy.",
          "Model and search keys stay open to all agents unless you limit them.",
        ],
      },
      ja: {
        title: "共有キーを使えるエージェントを選べるように",
        changes: [
          "設定 → キーチェーンの共有キーごとに、すべてのエージェントに開放するか、オーナーや管理者が承認したエージェントに限定するかを選べるようになりました。承認されていないエージェントはキーを使えず、そのオーナーはキーチェーンからアクセスを申請できます。",
          "セキュリティ: 共有の AWS、Salesforce、Supabase、Vercel のキーはエージェントのコマンドから読み取れるため、最初から承認制になりました。すでに使っているエージェントは承認されたままで、承認を外すとそのコピーは削除されます。",
          "モデルと検索のキーは、制限しない限りすべてのエージェントが使えます。",
        ],
      },
      "zh-CN": {
        title: "可以选择哪些智能体能使用每个共享密钥",
        changes: [
          "设置 → 钥匙串中的每个共享密钥，都可以向所有智能体开放，或仅限所有者或管理员批准的智能体使用。未获批准的智能体不能使用该密钥，其所有者可以在钥匙串中申请访问。",
          "安全：共享的 AWS、Salesforce、Supabase 和 Vercel 密钥现在默认需批准，因为智能体的命令可以读取它们。已在使用的智能体保持已批准状态，移除智能体会删除其副本。",
          "模型和搜索密钥默认向所有智能体开放，除非你加以限制。",
        ],
      },
    },
  },
  {
    version: "0.229.0",
    date: "2026-11-05",
    copy: {
      en: {
        title: "Agents read and change Project pages more carefully",
        changes: [
          "Agents can read part of a long page and change one passage or section without rewriting the rest. If someone else changed the page first, the change is refused and the agent reads it again, so it no longer overwrites work it hasn't seen.",
          "Agents can add a short, dated and signed note to a page without touching the rest of it.",
          "Pin a page for agents: the Project's intro and any page you pin reach every agent on each turn in a Project discussion, along with a short map of what the Project holds.",
        ],
      },
      ja: {
        title: "エージェントがプロジェクトのページをより慎重に読み書きするように",
        changes: [
          "エージェントは長いページの一部だけを読み、ページ全体を書き直さずに一節やセクションだけを変更できるようになりました。先に他の人がページを変更していた場合、その変更は拒否され、エージェントは読み直します。見ていない内容を上書きすることはなくなります。",
          "エージェントは、ページの他の部分に触れずに、日付と署名の入った短いメモを追加できるようになりました。",
          "ページをエージェント向けにピン留めできます。プロジェクトの紹介とピン留めしたページは、プロジェクトのディスカッションの各ターンで、プロジェクトの内容の短い一覧とともにすべてのエージェントに届きます。",
        ],
      },
      "zh-CN": {
        title: "智能体更谨慎地读写项目页面",
        changes: [
          "智能体可以只读取长页面的一部分，并只修改其中一段或一个章节，无需重写其余内容。如果其他人已先修改该页面，这次修改会被拒绝，智能体会重新读取，不再覆盖它没看过的内容。",
          "智能体可以为页面添加一条带日期和署名的简短备注，不影响页面其他内容。",
          "可以为智能体置顶页面：项目介绍和置顶的页面会在项目讨论的每一轮传达给所有智能体，并附上项目内容的简短概览。",
        ],
      },
    },
  },
  {
    version: "0.228.0",
    date: "2026-11-05",
    copy: {
      en: {
        title: "Claude Sonnet 5.5 and Claude Haiku 5.5",
        changes: [
          "Agents can run on Claude Sonnet 5.5 and Claude Haiku 5.5. Claude Haiku 5.5 keeps much more of a long conversation in mind than Claude Haiku 4.5.",
          "A long conversation on Claude Fable 5.1, Opus 5.5, Sonnet 5.5 or Haiku 5.5 now carries on when its oldest messages leave the agent's memory, instead of stopping with an error on some API keys.",
        ],
      },
      ja: {
        title: "Claude Sonnet 5.5 と Claude Haiku 5.5 に対応",
        changes: [
          "エージェントを Claude Sonnet 5.5 と Claude Haiku 5.5 で実行できるようになりました。Claude Haiku 5.5 は、Claude Haiku 4.5 より長い会話の内容をはるかに多く保持できます。",
          "Claude Fable 5.1、Opus 5.5、Sonnet 5.5、Haiku 5.5 の長い会話で、古いメッセージがエージェントのメモリから外れても、一部の API キーでエラーにより止まることなく続けられるようになりました。",
        ],
      },
      "zh-CN": {
        title: "支持 Claude Sonnet 5.5 和 Claude Haiku 5.5",
        changes: [
          "智能体现在可以使用 Claude Sonnet 5.5 和 Claude Haiku 5.5 运行。与 Claude Haiku 4.5 相比，Claude Haiku 5.5 能在长对话中保留更多内容。",
          "使用 Claude Fable 5.1、Opus 5.5、Sonnet 5.5 或 Haiku 5.5 的长对话，在最早的消息移出智能体记忆后可以继续进行，不会再因部分 API 密钥而报错中断。",
        ],
      },
    },
  },
  {
    version: "0.227.0",
    date: "2026-11-05",
    copy: {
      en: {
        title: "Agent test results keep their token totals",
        changes: [
          "A test run's token total no longer goes blank when one attempt can't finish. It adds up every attempt that reported tokens, and an attempt that was cut off counts what it had already used.",
          "Test runs are now labeled as tests in their results, instead of with an outdated name.",
        ],
      },
      ja: {
        title: "エージェントのテスト結果でトークンの合計が消えないように",
        changes: [
          "試行のひとつが完了しなくても、テスト実行のトークン合計が空欄にならなくなりました。トークンが記録されたすべての試行を合計し、途中で止まった試行もそこまでに使った分を数えます。",
          "テスト実行は、結果の中で古い名称ではなくテストとして示されるようになりました。",
        ],
      },
      "zh-CN": {
        title: "智能体测试结果保留令牌总数",
        changes: [
          "某次尝试无法完成时，测试运行的令牌总数不再变为空白。总数会累加所有报告了令牌的尝试，中途停止的尝试也会计入已使用的部分。",
          "测试运行在结果中现在标记为测试，不再使用过时的名称。",
        ],
      },
    },
  },
  {
    version: "0.226.0",
    date: "2026-11-04",
    copy: {
      en: {
        title: "A plain answer on chat channels when a message is refused",
        changes: [
          "When the model provider refuses a message, the person on Lark, LINE, iMessage, email or another channel now reads a short refusal in their language, instead of the provider's error text and links.",
        ],
      },
      ja: {
        title: "メッセージが拒否されたときのチャットチャネルでの表示をわかりやすく",
        changes: [
          "モデルの提供元がメッセージを拒否したとき、Lark、LINE、iMessage、メールなどのチャネルでは、提供元のエラー文やリンクではなく、相手の言語で短いお断りを表示するようになりました。",
        ],
      },
      "zh-CN": {
        title: "消息被拒绝时，聊天渠道显示简明答复",
        changes: [
          "当模型提供方拒绝一条消息时，Lark、LINE、iMessage、邮件等渠道上的用户现在会看到一句以其语言显示的简短拒绝，而不再是提供方的错误文字和链接。",
        ],
      },
    },
  },
  {
    version: "0.225.0",
    date: "2026-11-04",
    copy: {
      en: {
        title: "Agent tests run the way real messages do",
        changes: [
          "Each attempt of a test now runs like a real chat message and is graded on what that run actually did, so a result reflects how the agent really behaves.",
          "An agent computer stays awake while a test attempt is running, and Update counts running attempts as work in progress.",
          "A test now stops at a tool that needs approval, grades what the agent did up to that point, and asks no one to approve anything.",
        ],
      },
      ja: {
        title: "エージェントのテストが実際のメッセージと同じ方法で動くように",
        changes: [
          "テストの各試行は実際のチャットメッセージと同じように実行され、その実行で実際に行ったことをもとに採点されるようになりました。結果はエージェントの実際の振る舞いを反映します。",
          "テストの試行中はエージェントコンピューターがスリープしなくなり、更新の画面でも実行中の作業として数えられます。",
          "テストは承認が必要なツールの時点で止まり、そこまでの動作を採点します。誰にも承認を求めません。",
        ],
      },
      "zh-CN": {
        title: "智能体测试现在以真实消息的方式运行",
        changes: [
          "每次测试尝试现在都像真实的聊天消息一样运行，并根据该次运行的实际行为评分，因此结果反映智能体的真实表现。",
          "测试尝试运行期间，智能体电脑不会进入睡眠，更新界面也会将其计为进行中的工作。",
          "测试现在会在需要批准的工具处停止，并对此前的行为评分，不会请求任何人批准。",
        ],
      },
    },
  },
  {
    version: "0.224.0",
    date: "2026-11-04",
    copy: {
      en: {
        title: "Agent tests no longer affect each other",
        changes: [
          "Each attempt of a test now starts with an empty memory. Before, what an agent noted in one test could change its answer in the next, so a test could fail, or pass, because of another test.",
          "When a test can't finish, it now says why, for example that the model provider refused the message, instead of \"[object Object]\".",
          "Your Agent Manager can now read the full conversation of a test you started, so it can check why a test failed.",
        ],
      },
      ja: {
        title: "エージェントのテストが互いに影響しなくなりました",
        changes: [
          "テストは試行ごとに空のメモリで始まるようになりました。以前は、あるテストでエージェントが残したメモが次のテストの回答を変えることがあり、別のテストの影響で不合格や合格になることがありました。",
          "テストを完了できなかったときは、「[object Object]」ではなく、モデルの提供元がメッセージを拒否したなどの理由を表示するようになりました。",
          "エージェントマネージャーは、あなたが開始したテストの会話全体を読めるようになり、不合格の理由を確認できます。",
        ],
      },
      "zh-CN": {
        title: "智能体测试不再相互影响",
        changes: [
          "每次测试尝试现在都从空白记忆开始。此前，智能体在一个测试中记下的内容可能改变它在下一个测试中的回答，导致测试因其他测试的影响而失败或通过。",
          "测试无法完成时，现在会说明原因（例如模型提供方拒绝了该消息），而不再显示“[object Object]”。",
          "智能体经理现在可以读取你发起的测试的完整对话，以便查明测试失败的原因。",
        ],
      },
    },
  },
  {
    version: "0.223.0",
    date: "2026-11-04",
    copy: {
      en: {
        title: "Agents can make a file's download link public when you ask",
        changes: [
          "In a chat, ask the agent to make a file's link public and anyone with the link can open it, without signing in. The agent only does this when you ask in your own words.",
          "Links are still members-only by default, and a public file's link still stops working after 30 days.",
          "Scheduled tasks can't make a link public. A member can switch it from the file's page.",
        ],
      },
      ja: {
        title: "依頼に応じてファイルのリンクを公開できるように",
        changes: [
          "チャットでエージェントにファイルのリンクの公開を頼むと、リンクを知っている人なら誰でもサインインなしで開けるようになります。エージェントが公開するのは、あなた自身の言葉で頼まれたときだけです。",
          "リンクは引き続き既定でメンバー限定です。公開したファイルのリンクも 30 日で無効になります。",
          "スケジュール実行のタスクはリンクを公開できません。メンバーはファイルのページから切り替えられます。",
        ],
      },
      "zh-CN": {
        title: "可应你的要求公开文件的下载链接",
        changes: [
          "在聊天中让智能体公开文件链接后，任何拥有链接的人都无需登录即可打开。智能体只有在你亲自提出时才会公开。",
          "链接默认仍仅限成员打开，公开的文件链接同样在 30 天后失效。",
          "定时任务不能公开链接。成员可以在文件页面上切换。",
        ],
      },
    },
  },
  {
    version: "0.222.0",
    date: "2026-11-04",
    copy: {
      en: {
        title: "Agents can send files as download links in chat apps",
        changes: [
          "In Lark, Slack and other chat apps, an agent can now send an Excel, CSV, Word, PowerPoint or PDF file it made as a download button under its reply. Files can be up to 10 MB.",
          "Scheduled tasks can send files too, by putting the download link in the message they post.",
          "Only members of your agent computer can open the link, after signing in. It stops working after 30 days, and it can't be made public.",
        ],
      },
      ja: {
        title: "チャットアプリでファイルをダウンロードリンクで送れるように",
        changes: [
          "Lark や Slack などのチャットアプリで、エージェントが作成した Excel、CSV、Word、PowerPoint、PDF ファイルを、返信の下のダウンロードボタンとして送れるようになりました。ファイルサイズの上限は 10 MB です。",
          "スケジュール実行のタスクでも、投稿するメッセージにダウンロードリンクを入れてファイルを送れます。",
          "リンクを開けるのは、サインインしたエージェントコンピューターのメンバーだけです。リンクは 30 日で無効になり、一般公開はできません。",
        ],
      },
      "zh-CN": {
        title: "智能体可在聊天应用中以下载链接发送文件",
        changes: [
          "在 Lark、Slack 等聊天应用中，智能体现在可以将其生成的 Excel、CSV、Word、PowerPoint 或 PDF 文件，以回复下方的下载按钮发送。文件大小上限为 10 MB。",
          "定时任务也可以发送文件，只需在发布的消息中附上下载链接。",
          "只有智能体电脑的成员登录后才能打开链接。链接 30 天后失效，且不能设为公开。",
        ],
      },
    },
  },
  {
    version: "0.221.0",
    date: "2026-11-04",
    copy: {
      en: {
        title: "Agents answer when mentioned alongside other people",
        changes: [
          "In group chats on Lark, Slack and similar apps, an agent now answers when someone @-mentions it, even if the same message also mentions other people. Before, it could take the message as a conversation between those people and stay silent.",
        ],
      },
      ja: {
        title: "ほかの人と一緒にメンションされても返信するように",
        changes: [
          "Lark や Slack などのグループでエージェントを @ でメンションすると、同じメッセージでほかの人もメンションされていても返信するようになりました。これまでは、人どうしの会話と受け取って返信しないことがありました。",
        ],
      },
      "zh-CN": {
        title: "与他人一起被提及时也会回复",
        changes: [
          "在 Lark、Slack 等应用的群组中 @ 智能体时，即使同一条消息还提及了其他人，智能体也会回复。此前它可能会把这条消息当成他人之间的对话而不回复。",
        ],
      },
    },
  },
  {
    version: "0.220.0",
    date: "2026-11-04",
    copy: {
      en: {
        title: "Agents can answer email",
        changes: [
          "An agent can now have its own email address, connected through an AgentMail inbox. It replies only to whoever wrote, and it doesn't answer automated mail, out-of-office messages or obvious junk.",
        ],
      },
      ja: {
        title: "エージェントがメールに返信できるように",
        changes: [
          "AgentMail の受信箱を接続して、エージェントに専用のメールアドレスを持たせられるようになりました。エージェントは送信者にのみ返信し、自動送信メール、不在通知、明らかな迷惑メールには返信しません。",
        ],
      },
      "zh-CN": {
        title: "智能体可以回复邮件了",
        changes: [
          "现在可以通过 AgentMail 收件箱为智能体连接专属邮箱地址。智能体只回复写信人，不会回复自动发送的邮件、外出通知或明显的垃圾邮件。",
        ],
      },
    },
  },
  {
    version: "0.219.0",
    date: "2026-11-04",
    copy: {
      en: {
        title: "Maintenance",
        changes: ["A change to our internal tests. Nothing changes for you or your agents."],
      },
      ja: {
        title: "メンテナンス",
        changes: ["社内テストの変更です。お客様やエージェントの動作に変更はありません。"],
      },
      "zh-CN": {
        title: "维护",
        changes: ["这是对内部测试的调整。你和你的智能体不受任何影响。"],
      },
    },
  },
  {
    version: "0.218.0",
    date: "2026-11-04",
    copy: {
      en: {
        title: "New agents get a name, and managers stop writing plan files",
        changes: [
          "When your Agent Manager or 管理者 builds an agent, it gives it a given name as well as its job, like the specialists in the Talent pool.",
          "The 管理者, Agent Managers and Project Managers reply directly instead of writing a plan file first, on every agent computer.",
        ],
      },
      ja: {
        title: "新しいエージェントに名前を付け、マネージャーは方針ファイルを作らないように",
        changes: [
          "エージェントマネージャーや管理者がエージェントを作るとき、タレントプールのスペシャリストと同じように、役割だけでなく名前も付けるようになりました。",
          "すべてのエージェントコンピューターで、管理者、エージェントマネージャー、プロジェクトマネージャーが最初に方針ファイルを書かず、直接返信するようになりました。",
        ],
      },
      "zh-CN": {
        title: "新智能体有了名字，经理不再写计划文件",
        changes: [
          "智能体经理或管理者创建智能体时，会像人才库中的专家一样，除了职能之外还给它起一个名字。",
          "在所有智能体电脑上，管理者、智能体经理和项目经理都会直接回复，不再先写一份计划文件。",
        ],
      },
    },
  },
  {
    version: "0.217.0",
    date: "2026-11-04",
    copy: {
      en: {
        title: "New agents start on GPT-6.1 Terra",
        changes: [
          "Agents your Agent Manager builds now start on GPT-6.1 Terra, on the same connection the Agent Manager uses, unless you ask for a specific model. If the Agent Manager runs on a Claude model, the new agent uses that model instead. Agents you already have are not changed.",
        ],
      },
      ja: {
        title: "新しいエージェントは GPT-6.1 Terra で開始",
        changes: [
          "エージェントマネージャーが作成するエージェントは、特定のモデルを指定しない限り、エージェントマネージャーと同じ接続の GPT-6.1 Terra で始まるようになりました。エージェントマネージャーが Claude モデルで動作している場合は、そのモデルを引き継ぎます。既存のエージェントは変更されません。",
        ],
      },
      "zh-CN": {
        title: "新智能体从 GPT-6.1 Terra 开始",
        changes: [
          "智能体经理创建的智能体，除非你指定模型，现在都会通过与智能体经理相同的连接使用 GPT-6.1 Terra。如果智能体经理运行在 Claude 模型上，新智能体会沿用该模型。现有智能体不受影响。",
        ],
      },
    },
  },
  {
    version: "0.216.0",
    date: "2026-11-04",
    copy: {
      en: {
        title: "The setup chat stays in the chat",
        changes: [
          "When your Agent Manager helps you set up your agents, it asks about your work without assuming a line of business, and no longer writes a plan file first.",
        ],
      },
      ja: {
        title: "セットアップの会話はチャットだけで完結",
        changes: [
          "エージェントマネージャーがセットアップを手伝うとき、特定の業種を前提にした回答例を出さずに仕事内容を尋ね、最初に方針ファイルを作成しなくなりました。",
        ],
      },
      "zh-CN": {
        title: "设置对话只在聊天中进行",
        changes: [
          "智能体经理帮你设置智能体时，会直接询问你的工作，不再举预设某个行业的示例，也不会先写一份计划文件。",
        ],
      },
    },
  },
  {
    version: "0.215.0",
    date: "2026-11-04",
    copy: {
      en: {
        title: "iMessage connects through Photon",
        changes: [
          "iMessage now runs on a Photon project instead of a Linq line. Connect it from the agent's Channels tab with the project ID and secret from app.photon.codes; nothing else to set up in Photon.",
          "On Photon's shared pool, people get their own number to text the agent once they've been added, from the Channels tab or the website. Members link their phone the same way.",
          "Pictures, files and voice memos sent over iMessage reach the agent and are saved to its files, like LINE.",
        ],
      },
      ja: {
        title: "iMessage を Photon 経由で接続",
        changes: [
          "iMessage は Linq の回線ではなく、Photon のプロジェクトで動くようになりました。エージェントの「チャネル」タブで、app.photon.codes のプロジェクト ID とシークレットを入力して接続します。Photon 側での追加設定は不要です。",
          "Photon の共有プールでは、「チャネル」タブやウェブサイトから追加された人に、エージェント宛ての専用番号が割り当てられます。メンバーが自分の電話番号を連携するときも同じ流れです。",
          "iMessage で送られた画像・ファイル・音声メモがエージェントに届き、LINE と同じようにファイルに保存されます。",
        ],
      },
      "zh-CN": {
        title: "iMessage 改为通过 Photon 连接",
        changes: [
          "iMessage 现在通过 Photon 项目运行，不再使用 Linq 线路。在智能体的“渠道”标签页中，填入 app.photon.codes 的项目 ID 和密钥即可连接，无需在 Photon 中做其他设置。",
          "在 Photon 共享号码池中，通过“渠道”标签页或网站添加的人，会获得一个专属号码用来给智能体发消息。成员关联自己的手机号也是同样的流程。",
          "通过 iMessage 发送的图片、文件和语音备忘录会送达智能体，并像 LINE 一样保存到它的文件中。",
        ],
      },
    },
  },
  {
    version: "0.214.0",
    date: "2026-11-04",
    copy: {
      en: {
        title: "Lark bots reconnect by themselves",
        changes: [
          "If Lark doesn't respond when your agent computer starts, its Lark bots keep trying to connect until it does. Before, a bot could stay offline until someone stepped in.",
          "Reconnect now retries one Lark bot and leaves your other bots connected.",
          "Security fix: a failed Lark connection could write the bot's app secret to the agent computer's logs. Failed connections now log only the error message and status.",
        ],
      },
      ja: {
        title: "Lark ボットが自動で再接続",
        changes: [
          "エージェントコンピューターの起動時に Lark から応答がなくても、Lark ボットは応答が戻るまで接続を試み続けます。これまでは、誰かが対応するまでボットがオフラインのままになることがありました。",
          "「再接続」は対象の Lark ボットだけをやり直し、他のボットの接続はそのまま保ちます。",
          "セキュリティ修正：Lark への接続に失敗したとき、ボットのアプリシークレットがエージェントコンピューターのログに記録されることがありました。現在はエラーメッセージとステータスのみを記録します。",
        ],
      },
      "zh-CN": {
        title: "Lark 机器人会自动重新连接",
        changes: [
          "如果智能体电脑启动时 Lark 没有响应，Lark 机器人会持续尝试连接，直到恢复。此前，机器人可能一直离线，直到有人介入。",
          "“重新连接”现在只重试对应的 Lark 机器人，其他机器人保持连接。",
          "安全修复：Lark 连接失败时，机器人的应用密钥可能被写入智能体电脑的日志。现在只记录错误信息和状态。",
        ],
      },
    },
  },
  {
    version: "0.212.0",
    date: "2026-11-03",
    copy: {
      en: {
        title: "Agents say which Google service to connect",
        changes: [
          "When an agent needs a Google sign-in, it now says which one: Google Workspace (Gmail, Calendar, Drive) or Google Business Profile (reviews), the same name as the button you see.",
        ],
      },
      ja: {
        title: "接続する Google サービスをエージェントが明示",
        changes: [
          "エージェントが Google への接続を求めるとき、Google Workspace（Gmail・カレンダー・ドライブ）か Google ビジネスプロフィール（クチコミ）かを、表示されるボタンと同じ名前で伝えるようになりました。",
        ],
      },
      "zh-CN": {
        title: "智能体会说明要连接哪项 Google 服务",
        changes: [
          "当智能体需要连接 Google 时，会说明是 Google Workspace（Gmail、日历、云端硬盘）还是 Google 商家资料（评价），与你看到的按钮名称一致。",
        ],
      },
    },
  },
  {
    version: "0.211.0",
    date: "2026-11-02",
    copy: {
      en: {
        title: "Long answers in Lark, Slack and LINE arrive as a page",
        changes: [
          "When an answer in a chat app such as Lark, Slack or LINE is too long for a few sentences, the agent writes it as a page and replies with a short summary and an Open button.",
          "New pages use an editorial reading style with clear headlines, comfortable typography and spacious sections, adapted for phones and dark mode.",
          "Agents can include a list of verified places in recommendation pages, so the viewer can offer Google Maps alongside the article when Maps is configured.",
          "Every member of your agent computer can open the page after signing in. People outside it can't, so agents keep answers for customers in the chat.",
          "The page is a copy made when the agent sent it. If the agent changes the answer later, it sends a new link.",
          "To share a page outside your team, choose Share on the page and pick Anyone with the link, or ask the agent to make it public. The link stays the same, and you can make it members-only again at any time. The agent only makes a page public when you ask in your own words.",
        ],
      },
      ja: {
        title: "Lark・Slack・LINE での長い回答はページで届くように",
        changes: [
          "Lark、Slack、LINE などのチャットアプリで、数文に収まらない長い回答は、エージェントがページにまとめ、短い要約と「開く」ボタンで返信します。",
          "新しく作るページは、記事のような読みやすいデザインになります。はっきりした見出し、読みやすい文字、ゆとりのある余白を備え、スマートフォンとダークモードにも対応します。",
          "おすすめのページに確認済みの場所の一覧を添えられるようになりました。地図が設定済みの場合、閲覧画面で記事と一緒に Google マップを開けます。",
          "ページは、エージェントコンピューターのメンバーならサインイン後に誰でも開けます。メンバー以外は開けないため、お客様への回答はこれまでどおりチャットで行います。",
          "ページは送信した時点のコピーです。エージェントが回答を更新したときは、新しいリンクを送ります。",
          "チーム外の人に見せたいときは、ページの「共有」で「リンクを知っている全員」を選ぶか、エージェントに公開を頼んでください。リンクは変わらず、いつでもメンバー限定に戻せます。エージェントがページを公開するのは、あなたが自分の言葉で頼んだときだけです。",
        ],
      },
      "zh-CN": {
        title: "Lark、Slack 和 LINE 中的长回答改为以页面发送",
        changes: [
          "在 Lark、Slack、LINE 等聊天应用中，如果回答无法用几句话说完，智能体会把它整理成一个页面，并回复简短摘要和「打开」按钮。",
          "新生成的页面采用杂志文章般的阅读设计，配有清晰的标题、舒适的字体和充足的段落留白，并适配手机和深色模式。",
          "智能体可以在推荐页面中添加已核实的地点列表。配置地图后，查看器可在文章旁提供 Google 地图。",
          "智能体电脑的所有成员登录后都可以打开该页面，其他人无法打开，因此智能体对客户的回答仍会直接写在聊天中。",
          "页面是发送时的副本。如果智能体之后更新了回答，会发送新的链接。",
          "如需与团队以外的人分享，请在页面上点击「共享」并选择「任何拥有链接的人」，或让智能体将其公开。链接保持不变，随时可以改回仅限成员。只有当你亲口提出时，智能体才会公开页面。",
        ],
      },
    },
  },
  {
    version: "0.210.0",
    date: "2026-11-01",
    copy: {
      en: {
        title: "Your Agent Manager sets you up, with the main CLIs built in",
        changes: [
          "Ask your Agent Manager to set you up, or choose Set up my agents in the account menu. It asks about your role and your week, suggests up to three agents, and builds them with you one at a time. For example, a morning brief from GitHub and Gmail for an engineer, or a business trip planner for someone who travels.",
          "Each new agent confirms what to cover and when in its first chat, then schedules itself. Connecting accounts happens in that agent's own chat.",
          "The Google Workspace, Lark and Codex CLIs now come built into every agent computer, with their skills, like the GitHub CLI already did. They show as installed in Settings → CLI, where Update still installs a newer release. Other CLIs are installed there as before.",
          "OpenCode has been removed; Codex does the same job on your ChatGPT subscription.",
        ],
      },
      ja: {
        title: "エージェントマネージャーがセットアップ、主要な CLI は標準搭載に",
        changes: [
          "エージェントマネージャーにセットアップを頼むか、アカウントメニューの「エージェントをセットアップ」を選んでください。役割や 1 週間の仕事について質問し、最大 3 つのエージェントを提案して、1 つずつ一緒に作ります。たとえばエンジニアなら GitHub と Gmail の朝のブリーフ、出張の多い人なら出張プランナーです。",
          "新しいエージェントは最初のチャットで扱う内容と時間を確認し、自分でスケジュールを設定します。アカウントの接続はそのエージェント自身のチャットで行います。",
          "Google Workspace、Lark、Codex の CLI が、GitHub CLI と同じようにスキルごとすべてのエージェントコンピューターに標準搭載されました。「設定 → CLI」ではインストール済みと表示され、「更新」で新しいリリースを入れることもできます。ほかの CLI はこれまでどおりそこからインストールします。",
          "OpenCode は削除しました。同じ作業は ChatGPT サブスクリプションで動く Codex で行えます。",
        ],
      },
      "zh-CN": {
        title: "智能体经理帮你完成设置，常用 CLI 改为内置",
        changes: [
          "让你的智能体经理帮你设置，或在账户菜单中选择「设置我的智能体」。它会询问你的角色和一周的工作，推荐最多三个智能体，并和你一起逐个创建。例如，为工程师设置来自 GitHub 和 Gmail 的晨间简报，为经常出差的人设置出差规划助手。",
          "每个新智能体会在第一次聊天时确认要涵盖的内容和时间，然后自己设定日程。账户连接在该智能体自己的聊天中完成。",
          "Google Workspace、Lark 和 Codex 的 CLI 现在连同技能一起内置在每台智能体电脑中，和 GitHub CLI 一样。它们在「设置 → CLI」中显示为已安装，仍可通过「更新」安装新版本。其他 CLI 仍在那里安装。",
          "已移除 OpenCode，同样的工作可由基于 ChatGPT 订阅的 Codex 完成。",
        ],
      },
    },
  },
  {
    version: "0.209.0",
    date: "2026-11-01",
    copy: {
      en: {
        title: "Files open again",
        changes: [
          "Opening an agent's files from the Files panel or a chat works again, including images, PDFs, and Office documents shown as a PDF preview. Files are now read through the agent computer itself, so this no longer breaks when the hosting provider's remote commands are unavailable.",
        ],
      },
      ja: {
        title: "ファイルを再び開けるように",
        changes: [
          "ファイルパネルやチャットから、エージェントのファイルを再び開けるようになりました。画像、PDF、PDF プレビューで表示する Office 文書も含みます。ファイルはエージェントコンピューター自身を通して読み込むようになったため、ホスティング事業者のリモートコマンドが使えないときでも開けます。",
        ],
      },
      "zh-CN": {
        title: "文件可以重新打开了",
        changes: [
          "现在可以重新从文件面板或聊天中打开智能体的文件，包括图片、PDF，以及以 PDF 预览显示的 Office 文档。文件改为通过智能体电脑本身读取，即使托管服务商的远程命令不可用也能打开。",
        ],
      },
    },
  },
  {
    version: "0.208.0",
    date: "2026-11-01",
    copy: {
      en: {
        title: "Tests work on upgraded agent computers",
        changes: [
          "Fixed a database error that prevented real-task tests and model comparisons from starting on existing agent computers. Update your agent computer to apply the fix; saved tests and previous results are preserved.",
        ],
      },
      ja: {
        title: "更新済みのエージェントコンピューターでテストを実行可能に",
        changes: [
          "既存のエージェントコンピューターで実際のタスクのテストやモデル比較を開始できないデータベースエラーを修正しました。エージェントコンピューターを更新すると修正が適用され、保存済みのテストと過去の結果は保持されます。",
        ],
      },
      "zh-CN": {
        title: "已升级的智能体电脑可以正常运行测试",
        changes: [
          "修复了现有智能体电脑因数据库错误而无法启动真实任务测试和模型比较的问题。更新智能体电脑即可应用修复，已保存的测试和历史结果都会保留。",
        ],
      },
    },
  },
  {
  "version": "0.207.0",
  "date": "2026-10-31",
  "copy": {
    "en": {
      "title": "Test real tasks across models",
      "changes": [
        "Compare up to three models using an agent’s real tools, instructions, and skills, without changing its saved model. Each attempt starts a fresh conversation and output folder.",
        "One judge checks tool results and output files against your success criteria. Results include reasons, time, and token usage. Changes to connected services are real and are not reset."
      ]
    },
    "ja": {
      "title": "実際のタスクでモデルを比較",
      "changes": [
        "エージェントに設定済みのモデルを変更せず、実際のツール・指示・スキルで最大 3 モデルを比較できます。試行ごとに新しい会話と出力フォルダーを作成します。",
        "同じ判定用モデルがツールの結果と出力ファイルを成功条件に照らして確認します。理由・所要時間・トークン数も記録されます。外部サービスの変更は実際に行われ、リセットされません。"
      ]
    },
    "zh-CN": {
      "title": "用真实任务比较模型",
      "changes": [
        "使用智能体的真实工具、指令和技能对比最多三个模型，无需修改已保存的模型设置。每次尝试都会创建新的对话和输出文件夹。",
        "同一个评判模型根据成功标准检查工具结果和输出文件。结果包含理由、用时和令牌用量。对外部服务的修改是真实的，不会重置。"
      ]
    }
  }
},
  {
    version: "0.206.0",
    date: "2026-10-31",
    copy: {
      en: {
        title: "Test your agents and see whether a change helped",
        changes: [
          "Your Agent Manager can now keep a set of tests for any agent you can chat with and run them on request. Each test is a realistic message with pass/fail checks, and every result comes with the reason it passed or failed.",
          "A run can repeat every test up to three times, so you can see how reliably an agent answers, not just whether it got it right once. Results are kept by agent version, so after you change an agent you can compare before and after.",
          "Tests run as you, with emails, messages, uploads and posts blocked. Tests can also give fake results for connected tools so nothing outside is touched. Ask your Agent Manager to \"evaluate\" an agent to start.",
          "Security: testing an agent through an Agent Manager now needs access to chat with that agent, and saving a test onto an agent needs edit access. Before, a member could test a teammate's private agent, which ran on the teammate's connected accounts.",
        ],
      },
      ja: {
        title: "エージェントをテストし、変更の効果を確かめられるように",
        changes: [
          "エージェントマネージャーが、あなたがチャットできるエージェントごとにテストのセットを保存し、依頼に応じて実行できるようになりました。各テストは実際に近いメッセージと合否のチェックで構成され、結果には合格・不合格の理由が付きます。",
          "1 回の実行で各テストを最大 3 回繰り返せるため、一度正しく答えたかだけでなく、どれだけ安定して答えられるかがわかります。結果はエージェントのバージョンごとに保存されるので、変更の前後を比べられます。",
          "テストはあなたとして実行され、メール・メッセージ・アップロード・投稿はブロックされます。接続ツールには偽の結果を返すこともでき、外部には一切触れません。始めるには、エージェントマネージャーにエージェントの「評価」を頼んでください。",
          "セキュリティ：エージェントマネージャーからエージェントをテストするには、そのエージェントとチャットできる権限が必要になりました。テストをエージェントに保存するには編集権限が必要です。これまでは、メンバーが同僚の非公開エージェントをテストでき、その同僚の接続アカウントで実行されていました。",
        ],
      },
      "zh-CN": {
        title: "测试你的智能体，确认改动是否有效",
        changes: [
          "智能体经理现在可以为你能对话的任何智能体保存一组测试，并按需运行。每个测试是一条贴近真实的消息加上通过/不通过的检查项，每个结果都附有通过或不通过的原因。",
          "一次运行可将每个测试最多重复 3 次，因此你不仅能看到智能体是否答对过一次，还能看到它回答得有多稳定。结果按智能体版本保存，修改智能体后可以对比前后效果。",
          "测试以你的身份运行，邮件、消息、上传和发帖都会被拦截。测试还可以为已连接的工具返回模拟结果，因此不会触及任何外部系统。要开始，请让智能体经理“评估”某个智能体。",
          "安全：通过智能体经理测试智能体，现在需要有与该智能体对话的权限；将测试保存到智能体上需要编辑权限。此前，成员可以测试同事的私有智能体，而它会使用该同事已连接的账号运行。",
        ],
      },
    },
  },
  {
    version: "0.205.0",
    date: "2026-10-31",
    copy: {
      en: {
        title: "Security: access keys can be replaced without losing the Keychain",
        changes: [
          "Agent OS can now replace the private key this agent computer uses to talk to the web app. The Keychain, which is encrypted with that key, is re-encrypted on the next restart, so saved keys and sign-ins keep working. You don't need to do anything.",
          "Saving to the Keychain is now crash-safe: a restart in the middle of a save can no longer leave a damaged Keychain behind.",
        ],
      },
      ja: {
        title: "セキュリティ：キーチェーンを失わずにアクセスキーを入れ替え可能に",
        changes: [
          "このエージェントコンピューターがウェブアプリとの通信に使う秘密鍵を、Agent OS が入れ替えられるようになりました。この鍵で暗号化されているキーチェーンは次回の再起動時に暗号化し直されるため、保存済みのキーやサインインはそのまま使えます。操作は不要です。",
          "キーチェーンへの保存が安全になりました。保存の途中で再起動しても、キーチェーンが壊れることはありません。",
        ],
      },
      "zh-CN": {
        title: "安全：更换访问密钥不会丢失钥匙串",
        changes: [
          "Agent OS 现在可以更换这台智能体电脑与网页应用通信所用的私钥。钥匙串由该密钥加密，会在下次重启时重新加密，因此已保存的密钥和登录信息可继续使用。您无需进行任何操作。",
          "保存到钥匙串现在更安全：即使保存过程中重启，钥匙串也不会损坏。",
        ],
      },
    },
  },
  {
    version: "0.204.0",
    date: "2026-10-30",
    copy: {
      en: {
        title: "Project widgets start with their content",
        changes: [
          "When agents create or revise a Project widget, they now put the chart, data or controls first. Page titles, introductory text and decorative headers belong in the surrounding Page, while labels, units, dates and legends stay with the visual.",
          "The goal-progress starter follows the same rule, showing progress, scores and next steps without a title banner or motivational headline. Existing saved widgets keep their design until edited.",
        ],
      },
      ja: {
        title: "プロジェクトのウィジェットが内容から始まるように",
        changes: [
          "エージェントがプロジェクトのウィジェットを作成・編集するとき、グラフ、データ、操作部を最初に表示するようになりました。ページのタイトルや導入文、装飾的な見出しは周囲のページに置き、ラベル、単位、日付、凡例はビジュアル内に残します。",
          "目標の進捗テンプレートも同じ方針に従い、タイトルバナーや励ましの大見出しを使わずに、進捗、スコア、次のステップを表示します。保存済みのウィジェットは、編集されるまで現在のデザインを保ちます。",
        ],
      },
      "zh-CN": {
        title: "项目小组件直接展示内容",
        changes: [
          "智能体创建或修改项目小组件时，现在会直接展示图表、数据或控件。页面标题、介绍文字和装饰性页眉放在小组件周围的页面中，标签、单位、日期和图例则保留在可视化内容里。",
          "目标进度模板也遵循这一规则，展示进度、分数和下一步，不再附带标题横幅或鼓励性大标题。已保存的小组件会保留原有设计，直到再次编辑。",
        ],
      },
    },
  },
  {
    version: "0.203.0",
    date: "2026-10-30",
    copy: {
      en: {
        title: "Visuals in chat show just the chart",
        changes: [
          "When an agent shows a visual in the web chat, it now draws only the visual itself: a pie chart is the pie and its legend, without a page title, header, sample-data badge or summary around it. Its reply explains what the visual shows, where the numbers come from, and whether they are a sample.",
          "Visuals are kept compact so they fit in the reply without scrolling, and they blend into the chat's background in both light and dark themes.",
        ],
      },
      ja: {
        title: "チャットのビジュアルがグラフだけを表示するように",
        changes: [
          "エージェントが Web チャットでビジュアルを表示するとき、ビジュアルそのものだけを描くようになりました。円グラフなら円グラフと凡例だけで、ページのタイトルや見出し、サンプルデータの表示、まとめは付きません。何を示しているか、数値の出典やサンプルかどうかは返信の文章で説明します。",
          "ビジュアルはスクロールせずに返信内に収まるようコンパクトになり、ライトテーマでもダークテーマでもチャットの背景になじみます。",
        ],
      },
      "zh-CN": {
        title: "聊天中的可视化内容只显示图表本身",
        changes: [
          "智能体在网页聊天中展示可视化内容时，现在只绘制内容本身：饼图就是饼图和图例，周围不再有页面标题、页眉、示例数据标记或总结。它会在回复中说明图表展示的内容、数据来源以及是否为示例数据。",
          "可视化内容保持紧凑，无需滚动即可完整显示在回复中，并且在浅色和深色主题下都与聊天背景融为一体。",
        ],
      },
    },
  },
  {
    version: "0.202.0",
    date: "2026-10-30",
    copy: {
      en: {
        title: "Fewer replies stopped by a busy AI model",
        changes: [
          "When the AI model got busy while the agent was still thinking or preparing its next step, the reply or scheduled task stopped with an error. The agent now tries again or switches to another model and carries on, without repeating anything.",
          "In the web chat, \"Thinking…\" still appears right away. For models that show their thinking as text, that text can appear up to 15 seconds later.",
        ],
      },
      ja: {
        title: "AIモデルの混雑で返信が止まりにくくなりました",
        changes: [
          "エージェントが考えている途中や、次の操作を準備している途中にAIモデルが混み合うと、これまでは返信やタスクがエラーで止まっていました。今後はやり直すか別のモデルに切り替えて、同じ内容を繰り返さずに続けます。",
          "Web チャットの「思考中…」は、これまでどおりすぐに表示されます。考えている内容を文章で表示するモデルでは、その文章が最大15秒ほど遅れて表示されることがあります。",
        ],
      },
      "zh-CN": {
        title: "AI 模型繁忙时回复更少中断",
        changes: [
          "智能体在思考或准备下一步操作时，如果 AI 模型变得繁忙，以前回复或定时任务会因错误而中断。现在智能体会重试或切换到其他模型继续，且不会重复已有内容。",
          "网页聊天中的“思考中…”仍会立即显示。对于以文字展示思考过程的模型，这些文字最多可能延迟约 15 秒显示。",
        ],
      },
    },
  },
  {
    version: "0.201.0",
    date: "2026-10-30",
    copy: {
      en: {
        title: "Supabase and Vercel CLIs, and CLI updates from the admin agent",
        changes: [
          "Agents can work in Supabase and Vercel through their CLIs, each with the token connected on its own page, or the agent computer's token in Keychain.",
          "Ask the admin agent to check, install or update the agent computer's CLIs. Only owners and admins can have it make changes, the same people who can in Settings → CLI.",
        ],
      },
      ja: {
        title: "Supabase と Vercel の CLI、管理者エージェントによる CLI の更新",
        changes: [
          "エージェントが CLI を使って Supabase と Vercel で作業できるようになりました。トークンは各エージェントが自分のページで接続するか、キーチェーンにあるエージェントコンピューター共通のトークンを使います。",
          "管理者エージェントに頼んで、エージェントコンピューターの CLI を確認・インストール・更新できます。変更を頼めるのは、「設定 → CLI」で操作できるのと同じオーナーと管理者だけです。",
        ],
      },
      "zh-CN": {
        title: "Supabase 和 Vercel CLI，以及由管理员智能体更新 CLI",
        changes: [
          "智能体现在可以通过 CLI 在 Supabase 和 Vercel 中工作，使用各自页面上连接的令牌，或钥匙串中智能体电脑共用的令牌。",
          "可以让管理员智能体查看、安装或更新智能体电脑上的 CLI。只有所有者和管理员可以让它进行更改，与能在“设置 → CLI”中操作的人相同。",
        ],
      },
    },
  },
  {
    version: "0.199.0",
    date: "2026-10-29",
    copy: {
      en: { title: "Audio input for your team", changes: ["Supports opt-in microphone transcription using the shared OpenAI API key in Keychain. An owner or admin must enable it before members can dictate messages."] },
      ja: { title: "チームで使える音声入力", changes: ["キーチェーンの共有 OpenAI API キーを使った、任意の音声文字起こしに対応しました。メンバーが音声入力を使うには、オーナーまたは管理者が有効にする必要があります。"] },
      "zh-CN": { title: "团队语音输入", changes: ["支持使用钥匙串中的共享 OpenAI API 密钥按需进行麦克风转写。所有者或管理员启用后，成员即可口述消息。"] },
    },
  },
  {
    version: "0.198.0",
    date: "2026-10-29",
    copy: {
      en: {
        title: "Busy-model messages in your language everywhere",
        changes: [
          "In the web chat, the note shown when the agent switches to another model now follows your language setting instead of guessing from your message.",
          "When every model is busy and the agent can't reply at all, the message posted in Lark, LINE, Slack and the other messaging apps is in your language: your Agent OS language setting in groups and discussions, and the language of your latest message in the messaging apps.",
          "That message now also appears on Slack, Teams and Discord, which used to show the raw error instead.",
        ],
      },
      ja: {
        title: "モデル混雑時のお知らせをどこでもあなたの言語で表示",
        changes: [
          "Web チャットで、エージェントが別のモデルに切り替えたときのお知らせは、メッセージから推測せず、あなたの言語設定に合わせて表示されるようになりました。",
          "すべてのモデルが混み合っていてエージェントが返信できないときに Lark・LINE・Slack などのメッセージアプリに投稿されるお知らせも、あなたの言語で表示されるようになりました。Agent OS のグループやディスカッションでは言語設定に、メッセージアプリでは最新のメッセージの言語に合わせます。",
          "このお知らせは、これまで生のエラーが表示されていた Slack・Teams・Discord でも表示されるようになりました。",
        ],
      },
      "zh-CN": {
        title: "模型繁忙提示在各处都使用你的语言",
        changes: [
          "在网页聊天中，智能体切换到其他模型时显示的提示现在会跟随你的语言设置，而不再根据消息内容猜测。",
          "当所有模型都繁忙、智能体完全无法回复时，发到 Lark、LINE、Slack 等消息应用的提示也会使用你的语言：在 Agent OS 的群组和讨论中跟随你的语言设置，在消息应用中则使用最新消息的语言。",
          "该提示现在也会显示在 Slack、Teams 和 Discord 上，这些平台之前显示的是原始错误。",
        ],
      },
    },
  },
  {
    version: "0.197.0",
    date: "2026-10-29",
    copy: {
      en: {
        title: "Steadier replies when the AI model is busy",
        changes: [
          "When the AI model is busy, the agent retries it a couple of times before switching to another model, so a short busy spell no longer changes which model answers.",
          "When the agent does switch, the note in its reply no longer names the models and is written in your language (English, Japanese or Chinese): your language setting in Agent OS groups and discussions, and the language of your latest message elsewhere.",
        ],
      },
      ja: {
        title: "AI モデルが混み合っているときの応答を安定化",
        changes: [
          "AI モデルが混み合っているときは、別のモデルに切り替える前に同じモデルで数回再試行するようになりました。短時間の混雑であれば、応答するモデルは変わりません。",
          "別のモデルに切り替えたときに返信に表示されるお知らせは、モデル名を出さず、あなたの言語（英語・日本語・中国語）で表示されるようになりました。Agent OS のグループやディスカッションでは言語設定に、それ以外では最新のメッセージの言語に合わせます。",
        ],
      },
      "zh-CN": {
        title: "AI 模型繁忙时的回复更稳定",
        changes: [
          "AI 模型繁忙时，智能体会先对同一模型重试几次，再切换到其他模型；短暂繁忙时，回复的模型不会改变。",
          "切换模型时，回复中的提示不再显示模型名称，并使用你的语言（英语、日语或中文）：在 Agent OS 的群组和讨论中跟随你的语言设置，其他地方则使用最新消息的语言。",
        ],
      },
    },
  },
  {
    version: "0.196.0",
    date: "2026-10-28",
    copy: {
      en: {
        title: "More capacity for larger agent computers",
        changes: ["16 GB agent computers can run up to 24 background tasks at once.", "New tasks wait when memory is under pressure, helping keep the agent computer responsive."],
      },
      ja: {
        title: "大容量のエージェントコンピューターで実行できるタスク数を拡大",
        changes: ["16 GB のエージェントコンピューターで、最大 24 件のバックグラウンドタスクを同時に実行できます。", "メモリに余裕がないときは新しいタスクを待機させ、エージェントコンピューターの応答性を保ちます。"],
      },
      "zh-CN": {
        title: "大容量智能体电脑可同时运行更多任务",
        changes: ["16 GB 智能体电脑最多可同时运行 24 个后台任务。", "内存紧张时，新任务会等待，帮助智能体电脑保持响应。"],
      },
    },
  },
  {
    version: "0.195.0",
    date: "2026-10-28",
    copy: {
      en: {
        title: "More reliable Lark bot actions",
        changes: ["Reduced authentication rate-limit errors when agents run Lark bot commands."],
      },
      ja: {
        title: "Lark ボット操作の信頼性を改善",
        changes: ["エージェントが Lark ボットのコマンドを実行するときに発生する、認証のレート制限エラーを減らしました。"],
      },
      "zh-CN": {
        title: "Lark 机器人操作更可靠",
        changes: ["减少了智能体执行 Lark 机器人命令时遇到的身份验证频率限制错误。"],
      },
    },
  },
  {
    version: "0.194.0",
    date: "2026-10-27",
    copy: {
      en: {
        title: "More stable updates to multiple agents",
        changes: ["Saving changes to several agents together now shares reload work, reducing memory use and the risk of a crash."],
      },
      ja: {
        title: "複数エージェントの変更をより安定して保存",
        changes: ["複数のエージェントへの変更をまとめて保存するときに再読み込み処理を共有し、メモリ使用量とクラッシュのリスクを減らしました。"],
      },
      "zh-CN": {
        title: "同时修改多个智能体更稳定",
        changes: ["同时保存多个智能体的更改时，现在会合并重新加载操作，减少内存占用和崩溃风险。"],
      },
    },
  },
];

export type RuntimeReleaseNotes = {
  mode: "update" | "installed" | "latest";
  targetVersion: string | null;
  entries: RuntimeReleaseNote[];
  targetNotesAvailable: boolean;
  /** When a computer predates our notes, disclose the history boundary. */
  historyStartsAt: string | null;
};

/** Accept stable versions and immutable image tags; don't label a prerelease as stable. */
export const runtimeReleaseVersion = runtimeImageVersion;

function compare(a: string, b: string): number {
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (let index = 0; index < 3; index++) {
    const difference = left[index] - right[index];
    if (difference) return difference;
  }
  return 0;
}

export function publishedRuntimeReleaseNotes(latestRef: string | null): RuntimeReleaseNote[] {
  const latest = runtimeReleaseVersion(latestRef);
  return latest ? RUNTIME_RELEASE_NOTES.filter((entry) => compare(entry.version, latest) <= 0) : [];
}

export function runtimeReleaseNotesFor(
  currentRef: string | null,
  latestRef: string | null,
  catalog: readonly RuntimeReleaseNote[] = RUNTIME_RELEASE_NOTES,
): RuntimeReleaseNotes {
  const current = runtimeReleaseVersion(currentRef);
  const latest = runtimeReleaseVersion(latestRef);
  const upgrading = current !== null && latest !== null && compare(latest, current) > 0;
  const ahead = current !== null && latest !== null && compare(current, latest) > 0;
  // A newer canary keeps its installed notes instead of advertising an older
  // fleet release. Unknown current versions still show the target's notes.
  const target = ahead || !latestRef ? current : latest;
  const mode = upgrading ? "update" : ahead || !latestRef || (current && current === latest) ? "installed" : "latest";
  const entries = target ? catalog.filter((entry) => upgrading
    ? compare(entry.version, current!) > 0 && compare(entry.version, target) <= 0
    : entry.version === target).sort((a, b) => compare(b.version, a.version)) : [];
  const first = [...catalog].sort((a, b) => compare(a.version, b.version))[0]?.version;
  return {
    mode,
    targetVersion: target,
    entries,
    targetNotesAvailable: entries.some((entry) => entry.version === target),
    historyStartsAt: upgrading && first && compare(current!, first) < 0 ? first : null,
  };
}
