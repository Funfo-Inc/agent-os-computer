import type { Locale } from "@/lib/i18n/locales";

export type ToolDisplayCopy = { label: string; description: string };
type LocalizedToolCopy = Record<Locale, ToolDisplayCopy>;

function copy(en: [string, string], ja: [string, string], zh: [string, string]): LocalizedToolCopy {
  return {
    en: { label: en[0], description: en[1] },
    ja: { label: ja[0], description: ja[1] },
    "zh-CN": { label: zh[0], description: zh[1] },
  };
}

function credentialCopy(product: string, command: string): LocalizedToolCopy {
  return copy(
    [`Refresh ${product} sign-in`, `Prepare or refresh the agent's connected ${product} credentials so it can use ${command} commands.`],
    [`${product} の認証を更新`, `エージェントに接続済みの ${product} の認証情報を準備・更新し、${command} コマンドを使えるようにします。`],
    [`刷新 ${product} 登录`, `准备或刷新智能体已连接的 ${product} 凭证，以便使用 ${command} 命令。`],
  );
}

/**
 * Human-facing explanations, keyed by stable tool ID rather than runtime prose.
 * This is display copy, NOT an availability registry: only render IDs already
 * reported on the agent or in the live catalog. Keeping it in the web app lets
 * profiles explain tools without waking the agent computer or loading secrets.
 * Agent-facing definitions and execution permissions remain runtime-owned.
 */
export const TOOL_DISPLAY_COPY: Readonly<Record<string, LocalizedToolCopy>> = {
  gws_pull_token: credentialCopy("Google Workspace", "gws"),
  sf_pull_auth: credentialCopy("Salesforce", "sf"),
  aws_pull_auth: credentialCopy("AWS", "aws"),
  supabase_pull_auth: credentialCopy("Supabase", "supabase"),
  vercel_pull_auth: credentialCopy("Vercel", "vercel"),
  cloudflare_pull_auth: credentialCopy("Cloudflare", "wrangler"),
  github_pull_token: credentialCopy("GitHub", "gh / git"),
  claude_code_pull_token: credentialCopy("Claude Code", "claude"),
  codex_pull_token: credentialCopy("Codex", "codex"),
  browser_goto: copy(
    ["Open a web page", "Navigate the agent's browser to a web address."],
    ["Web ページを開く", "エージェントのブラウザで指定した Web アドレスを開きます。"],
    ["打开网页", "在智能体的浏览器中打开指定网址。"],
  ),
  browser_snapshot: copy(
    ["Read a browser page", "Read the page's accessible content and identify the elements the agent can interact with."],
    ["ブラウザのページを読み取り", "ページの読み取り可能な内容を確認し、エージェントが操作できる要素を特定します。"],
    ["读取浏览器页面", "读取页面的无障碍内容，并识别智能体可操作的元素。"],
  ),
  browser_click: copy(
    ["Click in the browser", "Click a button, link, or other element on the page."],
    ["ブラウザでクリック", "ページ上のボタン、リンク、その他の要素をクリックします。"],
    ["在浏览器中点击", "点击页面上的按钮、链接或其他元素。"],
  ),
  browser_type: copy(
    ["Type in the browser", "Enter text into a field on the page."],
    ["ブラウザで文字を入力", "ページ上の入力欄にテキストを入力します。"],
    ["在浏览器中输入", "在页面的输入框中输入文字。"],
  ),
  browser_fill_secret: copy(
    ["Fill a saved sign-in", "Fill one of this agent's saved credentials into a website without passing its secret value through the model."],
    ["保存済みの認証情報を入力", "このエージェントに保存された認証情報を、秘密の値をモデルに渡さずに Web サイトへ入力します。"],
    ["填写已保存的登录信息", "将此智能体已保存的凭证填入网站，不让其秘密值经过模型。"],
  ),
  browser_request_signin: copy(
    ["Request a website sign-in", "Show a secure form for you to save website credentials directly to encrypted storage, outside the conversation."],
    ["Web サイトのログイン情報を依頼", "会話を経由せず、Web サイトの認証情報を暗号化された保管先へ直接保存できる安全なフォームを表示します。"],
    ["请求网站登录信息", "显示安全表单，将网站凭证直接保存到加密存储中，不经过会话。"],
  ),
  browser_request_takeover: copy(
    ["Hand over the browser", "Let you temporarily control the agent's browser to complete a sign-in, verification code, or other step that needs a person."],
    ["ブラウザの操作を引き継いでもらう", "ログインや確認コードの入力など人の操作が必要な手順を終えられるよう、エージェントのブラウザを一時的に操作できるようにします。"],
    ["交接浏览器控制权", "让你暂时控制智能体的浏览器，完成登录、验证码或其他需要人工处理的步骤。"],
  ),
  browser_press: copy(
    ["Press a browser key", "Press a keyboard key such as Enter or Tab in the browser."],
    ["ブラウザでキーを押す", "ブラウザで Enter や Tab などのキーを押します。"],
    ["在浏览器中按键", "在浏览器中按 Enter、Tab 等键。"],
  ),
  browser_select: copy(
    ["Choose a browser option", "Select an option from a dropdown on the page."],
    ["ブラウザで選択肢を選ぶ", "ページ上のドロップダウンから選択肢を選びます。"],
    ["选择网页选项", "从页面的下拉列表中选择选项。"],
  ),
  browser_scroll: copy(
    ["Scroll a browser page", "Scroll the page or a scrollable area within it."],
    ["ブラウザをスクロール", "ページ全体、またはページ内のスクロールできる領域を移動します。"],
    ["滚动浏览器页面", "滚动整个页面或页面内的可滚动区域。"],
  ),
  browser_close: copy(
    ["Close browser tabs", "Close the browser tabs used by this conversation."],
    ["ブラウザのタブを閉じる", "この会話で使っているブラウザのタブを閉じます。"],
    ["关闭浏览器标签页", "关闭此会话使用的浏览器标签页。"],
  ),
  browser_hover: copy(
    ["Hover over a page element", "Move the pointer over an element to reveal a menu, tooltip, or other hover content."],
    ["ページの要素にカーソルを合わせる", "要素にカーソルを合わせ、メニューや説明などのホバー時の内容を表示します。"],
    ["悬停在页面元素上", "将指针移到元素上，显示菜单、提示或其他悬停内容。"],
  ),
  browser_back: copy(
    ["Go back in the browser", "Return to the previous page in browser history."],
    ["ブラウザで戻る", "ブラウザの履歴にある前のページへ戻ります。"],
    ["浏览器后退", "返回浏览器历史记录中的上一页。"],
  ),
  browser_dialog: copy(
    ["Handle a browser dialog", "Accept or dismiss a website's alert, confirmation, or text prompt."],
    ["ブラウザのダイアログに応答", "Web サイトの警告、確認、入力ダイアログを承認・閉じる操作を行います。"],
    ["处理浏览器对话框", "接受或取消网站的提示、确认或文字输入对话框。"],
  ),
  browser_wait: copy(
    ["Wait for a page", "Wait for page content or another browser condition before continuing."],
    ["ページの準備を待つ", "ページの内容やブラウザの状態が条件を満たすまで待ってから続けます。"],
    ["等待页面就绪", "等待页面内容或其他浏览器条件满足后再继续。"],
  ),
  browser_tabs: copy(
    ["Manage browser tabs", "List, open, switch, and close the browser tabs belonging to this conversation."],
    ["ブラウザのタブを管理", "この会話のブラウザのタブを一覧・新規作成・切り替え・閉じる操作で管理します。"],
    ["管理浏览器标签页", "列出、打开、切换和关闭属于此会话的浏览器标签页。"],
  ),
  browser_drag: copy(
    ["Drag in the browser", "Drag from one page element to another."],
    ["ブラウザでドラッグ", "ページ上のある要素から別の要素へドラッグします。"],
    ["在浏览器中拖动", "从一个页面元素拖动到另一个元素。"],
  ),
  browser_screenshot: copy(
    ["Capture a browser screenshot", "Take a screenshot of the current web page."],
    ["ブラウザの画面を撮影", "現在の Web ページのスクリーンショットを撮影します。"],
    ["截取浏览器画面", "截取当前网页的屏幕截图。"],
  ),
  browser_link: copy(
    ["Link the browser", "In a chat app, put a button under the reply that opens the agent's browser live in Agent OS, for members."],
    ["ブラウザへのリンク", "チャットアプリの返信の下に、エージェントのブラウザを Agent OS でライブ表示するボタンを付けます（メンバーのみ）。"],
    ["链接到浏览器", "在聊天应用的回复下方添加一个按钮，在 Agent OS 中实时打开智能体的浏览器（仅限成员）。"],
  ),
  browser_record: copy(
    ["Record the browser", "Record a short video of browser work, with zoom that follows clicks and typing."],
    ["ブラウザの操作を録画", "クリックや入力に合わせて拡大する、ブラウザ操作の短い動画を録画します。"],
    ["录制浏览器操作", "录制浏览器操作的短视频，并自动放大点击和输入位置。"],
  ),
  browser_evaluate: copy(
    ["Run code on a web page", "Run JavaScript in the current page and return its result. This can read or change the page."],
    ["Web ページでコードを実行", "現在のページで JavaScript を実行し、結果を返します。ページの読み取りや変更ができます。"],
    ["在网页中运行代码", "在当前页面中运行 JavaScript 并返回结果，可以读取或修改页面。"],
  ),
  browser_download: copy(
    ["Download from the browser", "Save a file from a website into the current person's working files, using the browser's signed-in session when needed."],
    ["ブラウザからダウンロード", "必要に応じてブラウザのログイン状態を使い、Web サイトのファイルを利用者の作業ファイルに保存します。"],
    ["从浏览器下载文件", "将网站文件保存到当前用户的工作文件中，必要时使用浏览器已登录的会话。"],
  ),
  browser_upload: copy(
    ["Upload through the browser", "Attach files from the current person's working files to a website's file field or upload button."],
    ["ブラウザからアップロード", "利用者の作業ファイルを、Web サイトのファイル入力欄やアップロードボタンに添付します。"],
    ["通过浏览器上传文件", "将当前用户的工作文件附加到网站的文件输入框或上传按钮。"],
  ),
  line_followers: copy(
    ["LINE followers", "List people the connected LINE Official Account can message, including friends and people who have contacted it."],
    ["LINE の友だち一覧", "接続済みの LINE 公式アカウントからメッセージを送れる相手を確認します。友だちや、メッセージを送ってきた人が対象です。"],
    ["LINE 关注者", "查看已连接的 LINE 官方账号可以发送消息的对象，包括关注者和曾发来消息的人。"],
  ),
  line_push: copy(
    ["Message LINE followers", "Send a direct message to one, several, or all followers of the connected LINE Official Account, including people outside this agent computer."],
    ["LINE の友だちに送信", "接続済みの LINE 公式アカウントから、1人・複数人・全員の友だちにメッセージを送ります。このエージェントコンピューターのメンバー以外も対象です。"],
    ["向 LINE 关注者发消息", "通过已连接的 LINE 官方账号向一位、多位或全部关注者发送消息，也可发送给智能体电脑成员以外的人。"],
  ),
  line_pause: copy(
    ["Hand a LINE customer to staff", "Stop sending replies to one LINE customer while staff answer from LINE Official Account Manager, or take the chat back. The agent still reads their messages."],
    ["LINE のお客さまをスタッフに引き継ぐ", "スタッフが LINE Official Account Manager から返信する間、LINE のお客さま一人への返信を送らないようにします。会話を引き取ることもできます。メッセージは引き続き読みます。"],
    ["把 LINE 客户转交给员工", "在员工通过 LINE Official Account Manager 回复期间，不再向某位 LINE 客户发送回复，也可以收回对话。智能体仍会读取对方的消息。"],
  ),
  line_notify: copy(
    ["Notify a member on LINE", "Send a LINE message to an agent computer member who linked their LINE account to this agent. Requires a connected LINE channel."],
    ["LINE でメンバーに通知", "このエージェントに LINE アカウントを連携したエージェントコンピューターのメンバーへ、メッセージを送ります。LINE チャネルの接続が必要です。"],
    ["通过 LINE 通知成员", "向已将 LINE 账号关联到此智能体的智能体电脑成员发送消息。需要连接 LINE 渠道。"],
  ),
  line_rich_menu: copy(
    ["LINE rich menu", "Publish and manage the tappable menu below the chat for followers of the connected LINE Official Account."],
    ["LINE リッチメニュー", "接続済みの LINE 公式アカウントで、友だちのトーク画面下部に表示するタップ可能なメニューを公開・管理します。"],
    ["LINE 图文菜单", "发布和管理已连接的 LINE 官方账号关注者在聊天下方看到的可点击菜单。"],
  ),
  line_reply_buttons: copy(
    ["LINE reply buttons", "While answering someone on LINE, add tap buttons under the reply and a card, image or sticker after it."],
    ["LINE の返信ボタン", "LINE で返信するときに、返信の下にタップできるボタンを付けたり、カード・画像・スタンプを添えたりします。"],
    ["LINE 回复按钮", "在 LINE 上回复时，在回复下方添加可点击的按钮，并可附上卡片、图片或贴图。"],
  ),
  product_catalog: copy(
    ["Send a product catalog", "While answering in a chat app such as WeChat, LINE or Lark, send a product comparison with photos, prices and points as a summary picture by default, or a PDF when requested."],
    ["商品カタログを送信", "WeChat・LINE・Lark などのチャットで返信するときに、商品の比較を、写真・価格・ポイント入りのまとめ画像で送ります。PDF は希望されたときだけ送ります。"],
    ["发送商品目录", "在微信、LINE、Lark 等聊天应用中回复时，默认把商品比价做成带照片、价格和积分的汇总图片发送给对方；只有对方要求时才发送 PDF。"],
  ),
  line_stats: copy(
    ["LINE account statistics", "Read the connected LINE Official Account's monthly message usage and limit, follower counts, demographics, deliveries, and menu views and taps."],
    ["LINE アカウントの統計", "接続済みの LINE 公式アカウントの月間送信数と上限、友だち数、属性、配信数、メニューの表示数・タップ数を確認します。"],
    ["LINE 账号统计", "查看已连接的 LINE 官方账号本月消息用量和上限、关注者数量、用户属性、送达数以及菜单展示和点击数。"],
  ),
  write_todos: copy(
    ["Update the work plan", "Create and update this conversation's checklist so you can follow the progress of work with several steps."],
    ["作業計画を更新", "この会話のチェックリストを作成・更新し、複数の手順がある作業の進捗を見えるようにします。"],
    ["更新工作计划", "创建和更新当前会话的待办清单，便于跟踪多步骤工作的进度。"],
  ),
  read_todos: copy(
    ["Read the work plan", "Read this conversation's checklist to see what is finished and what remains to do."],
    ["作業計画を確認", "この会話のチェックリストを読み、完了した作業と残りの作業を確認します。"],
    ["查看工作计划", "读取当前会话的待办清单，查看已完成和尚未完成的工作。"],
  ),
  ask_user: copy(
    ["Ask the user", "Ask you a question or request a decision with clickable options and an optional written answer. The question also appears in your Inbox."],
    ["ユーザーに質問", "選択肢や自由記入で答えられる質問を送り、判断や確認を求めます。質問は受信トレイにも表示されます。"],
    ["向用户提问", "通过可点击的选项和可选的文字回答向你提问、请求决定或确认。问题也会显示在收件箱中。"],
  ),
  skill_upsert: copy(
    ["Save a skill", "Create or revise a shared skill on this agent computer. Each save keeps a version in its history."],
    ["スキルを保存", "このエージェントコンピューターで共有するスキルを作成・更新します。保存するたびに履歴にバージョンが残ります。"],
    ["保存技能", "创建或修改此智能体电脑上的共享技能，每次保存都会保留一个历史版本。"],
  ),
  agent_run: copy(
    ["Work with another agent", "Ask another accessible agent for help, receive its reply, and continue the same conversation with follow-up questions and feedback."],
    ["他のエージェントと協力", "利用できる他のエージェントに協力を依頼し、返答を受け取ります。同じ会話で追加の質問やフィードバックを送れます。"],
    ["与其他智能体协作", "向有权使用的其他智能体寻求帮助、接收回复，并在同一会话中继续提问和反馈。"],
  ),
  drive_upload: copy(
    ["Save a file to Drive", "Copy a file from the agent's working files into the requesting person's Drive."],
    ["Drive にファイルを保存", "エージェントの作業ファイルを、依頼した人の Drive にコピーします。"],
    ["将文件保存到云盘", "将智能体的工作文件复制到请求者的云盘中。"],
  ),
  drive_download: copy(
    ["Read a file from Drive", "Bring a Drive file the requesting person can access into the agent's working files."],
    ["Drive のファイルを取得", "依頼した人がアクセスできる Drive のファイルを、エージェントの作業ファイルに取り込みます。"],
    ["从云盘获取文件", "将请求者有权访问的云盘文件获取到智能体的工作文件中。"],
  ),
  gpt_ocr: copy(
    ["Read text in images and PDFs", "Transcribe text from images and PDFs, marking unreadable text instead of guessing."],
    ["画像・PDF の文字を読み取り", "画像や PDF の文字を転記します。読み取れない箇所は推測せず、その旨を明示します。"],
    ["识别图片和 PDF 文字", "转录图片和 PDF 中的文字，并标明无法辨认的内容。"],
  ),
  zengin_ocr: copy(
    ["Read bank transfer details", "Extract bank codes, branch codes, account numbers, and amounts from scanned payment documents for Zengin transfer files."],
    ["振込情報を読み取り", "スキャンした支払書類から、全銀振込ファイルに必要な銀行コード、支店コード、口座番号、金額を読み取ります。"],
    ["识别转账信息", "从扫描的付款文件中提取银行代码、支行代码、账号和金额，用于生成全银转账文件。"],
  ),
  transcribe_audio: copy(
    ["Transcribe audio", "Turn saved audio files and voice messages into text. Requires an OpenAI API key."],
    ["音声を文字起こし", "保存した音声ファイルやボイスメッセージをテキストに変換します。OpenAI API キーが必要です。"],
    ["音频转文字", "将已保存的音频文件和语音消息转成文字。需要 OpenAI API 密钥。"],
  ),
  transcribe_meeting: copy(
    ["Transcribe a meeting", "Turn a meeting recording into a transcript with speakers told apart and every line timestamped. Requires an ElevenLabs API key."],
    ["会議を文字起こし", "会議の録音を、話者を区別し各行にタイムスタンプを付けた文字起こしにします。ElevenLabs API キーが必要です。"],
    ["转写会议录音", "把会议录音转写成区分说话人、每行带时间戳的文字稿。需要 ElevenLabs API 密钥。"],
  ),
  voice_generate: copy(
    ["Voice a script", "Turn a script into natural speech in a chosen voice, for narration, podcasts and briefings, with timed captions if needed. Requires an ElevenLabs API key."],
    ["原稿を音声に", "原稿を選んだ声の自然な音声にします。ナレーション、ポッドキャスト、朝の報告などに使え、必要なら字幕のタイミングも作ります。ElevenLabs API キーが必要です。"],
    ["把文稿配成语音", "用选定的声音把文稿变成自然的语音，可用于旁白、播客和简报，需要时还能生成带时间的字幕。需要 ElevenLabs API 密钥。"],
  ),
  voice_list: copy(
    ["Find a voice", "Search the ElevenLabs account's voices and its Voice Library by language, gender, age and use, with samples to listen to. Requires an ElevenLabs API key."],
    ["声を探す", "ElevenLabs アカウントの声とボイスライブラリーを、言語・性別・年齢・用途で探し、サンプルを聞けます。ElevenLabs API キーが必要です。"],
    ["查找声音", "按语言、性别、年龄和用途搜索 ElevenLabs 账户里的声音和声音库，并可试听样本。需要 ElevenLabs API 密钥。"],
  ),
  music_generate: copy(
    ["Make background music", "Compose an instrumental track from a style description, as background music for narration or an intro and outro. Requires an ElevenLabs API key on a paid plan."],
    ["BGMを作成", "曲調の説明からインストゥルメンタル曲を作り、ナレーションのBGMやオープニング・エンディングに使います。有料プランの ElevenLabs API キーが必要です。"],
    ["生成背景音乐", "根据风格描述生成纯音乐，用作旁白的背景音乐或片头片尾。需要付费套餐的 ElevenLabs API 密钥。"],
  ),
  text_to_speech: copy(
    ["Create spoken audio", "Turn a narration script into an audio file, with its duration for timing video scenes. Requires an OpenAI API key."],
    ["読み上げ音声を作成", "ナレーション原稿を音声ファイルに変換し、動画に合わせるための長さも返します。OpenAI API キーが必要です。"],
    ["生成语音", "将旁白文稿转成音频文件，并提供时长以便与视频同步。需要 OpenAI API 密钥。"],
  ),
  gpt_image_generate: copy(
    ["Generate and edit images", "Create images, SVG vectors, or looping GIFs from a description, or edit and combine reference images, following marks drawn on them. Requires an OpenAI API key; a ChatGPT subscription does not cover image generation."],
    ["画像を生成・編集", "説明から画像・SVG ベクター・ループする GIF を作ったり、参考画像を描き込んだ印に沿って編集・合成したりします。OpenAI API キーが必要で、ChatGPT のサブスクリプションでは利用料をまかなえません。"],
    ["生成和编辑图片", "根据描述生成图片、SVG 矢量图或循环 GIF，或按画在图上的标记编辑、合成参考图片。需要 OpenAI API 密钥，ChatGPT 订阅不包含此项图片生成费用。"],
  ),
  video_generate: copy(
    ["Generate video", "Create a video clip from a description, images, or reference clips and sounds, or change something in an existing clip. Requires a BytePlus API key."],
    ["動画を生成", "説明、画像、参考動画や音声から動画クリップを作成したり、既存のクリップの一部を変えたりします。BytePlus API キーが必要です。"],
    ["生成视频", "根据描述、图片或参考视频和音频生成视频片段，或修改已有片段中的内容。需要 BytePlus API 密钥。"],
  ),
  video_edit: copy(
    ["Edit video", "Trim and join clips, extract a still image, resize, change format, or remove sound from saved videos."],
    ["動画を編集", "保存した動画のトリミング・結合、静止画の抽出、サイズ・形式の変更、音声の削除を行います。"],
    ["编辑视频", "裁剪和拼接已保存的视频、提取静帧、调整尺寸、转换格式或移除声音。"],
  ),
  video_merge_audio: copy(
    ["Add audio to video", "Mix narration and music into a video, controlling each track's start time and volume."],
    ["動画に音声を追加", "ナレーションや音楽を動画に重ね、各音声の開始時刻と音量を調整します。"],
    ["为视频添加音频", "将旁白和音乐混入视频，并控制每条音轨的开始时间和音量。"],
  ),
  video_subtitle: copy(
    ["Add video subtitles", "Burn timed captions into a video, including Japanese and Chinese text."],
    ["動画に字幕を追加", "表示時刻を指定した字幕を動画に焼き込みます。日本語・中国語にも対応します。"],
    ["为视频添加字幕", "将定时字幕嵌入视频画面，支持中文和日文。"],
  ),
  data_table: copy(
    ["Maintain a CSV table", "Save, look up, and update structured records in a CSV file, with validation, duplicate checks, and backups."],
    ["CSV テーブルを管理", "CSV ファイルのデータを保存・検索・更新し、内容の検証、重複チェック、バックアップを行います。"],
    ["管理 CSV 表格", "在 CSV 文件中保存、查找和更新结构化记录，并进行验证、重复检查和备份。"],
  ),
  gemini_url_context: copy(
    ["Read web pages with Gemini", "Read public web pages and extract information with Gemini."],
    ["Gemini で Web ページを読み取り", "Gemini を使って公開 Web ページを読み、情報を抽出します。"],
    ["使用 Gemini 阅读网页", "使用 Gemini 阅读公开网页并提取信息。"],
  ),
  brave_web_search: copy(
    ["Search the web with Brave", "Find web pages using Brave Search."],
    ["Brave で Web 検索", "Brave Search を使って Web ページを検索します。"],
    ["使用 Brave 搜索网页", "通过 Brave Search 查找网页。"],
  ),
  exa_web_search: copy(
    ["Search the web with Exa", "Find web pages with Exa and return passages relevant to the question."],
    ["Exa で Web 検索", "Exa で Web ページを探し、質問に関連する箇所を取得します。"],
    ["使用 Exa 搜索网页", "通过 Exa 查找网页并返回与问题相关的段落。"],
  ),
  exa_get_contents: copy(
    ["Read web pages with Exa", "Read specified web pages as full text, relevant excerpts, or summaries."],
    ["Exa で Web ページを読み取り", "指定した Web ページの全文、関連する抜粋、要約を取得します。"],
    ["使用 Exa 阅读网页", "获取指定网页的全文、相关摘录或摘要。"],
  ),
  exa_agent_run: copy(
    ["Research with Exa", "Delegate a focused research question to Exa's research agent and receive findings with citations."],
    ["Exa に調査を依頼", "範囲を絞った調査を Exa の調査エージェントに依頼し、出典付きの結果を受け取ります。"],
    ["使用 Exa 调研", "将范围明确的研究问题交给 Exa 研究智能体，获取附有引用的结果。"],
  ),
  funfo_pos_daily_sales: copy(
    ["Read funfo POS sales", "Read daily sales by store and payment method from the connected funfo POS account, within the person's access."],
    ["funfo POS の売上を確認", "接続済みの funfo POS から、利用者の権限内で店舗別・支払方法別の日次売上を取得します。"],
    ["查看 funfo POS 销售额", "在用户权限范围内，从已连接的 funfo POS 账号读取按门店和支付方式分类的每日销售额。"],
  ),
  send_email: copy(
    ["Send email", "Send an email through this agent computer's email service. Sent messages cannot be recalled, and this tool does not receive replies."],
    ["メールを送信", "このエージェントコンピューターのメールサービスから送信します。送信後の取り消しはできず、このツールでは返信を受信しません。"],
    ["发送邮件", "通过此智能体电脑的邮件服务发送邮件。已发送的邮件无法撤回，此工具不接收回复。"],
  ),
  background_follow_up: copy(
    ["Wake me when a run finishes", "Ask for one new turn in this chat when a long background command finishes, instead of checking on it every 30 seconds."],
    ["実行が終わったら起こす", "長いバックグラウンドコマンドが終わったときに、このチャットで新しいターンを 1 回始めます。30 秒ごとに確認する代わりに使います。"],
    ["运行结束时唤醒我", "在长时间的后台命令结束时，在此聊天中开始新的一轮，而不是每 30 秒查看一次。"],
  ),
  mac_folder_open: copy(
    ["Work in a folder on this Mac", "Run Claude Code or Codex on this Mac, in a folder you chose for the agent, so it changes the files there directly. In the Agent OS app on a Mac only."],
    ["この Mac のフォルダーで作業", "あなたがエージェントのために選んだフォルダーの中で、この Mac 上の Claude Code や Codex を動かし、ファイルを直接変更します。Mac の Agent OS アプリでのみ使えます。"],
    ["在这台 Mac 的文件夹中工作", "在你为智能体选择的文件夹中，运行这台 Mac 上的 Claude Code 或 Codex，直接修改其中的文件。仅在 Mac 上的 Agent OS 应用中可用。"],
  ),
  progress_update: copy(
    ["Share progress", "Report meaningful progress during background work, a messaging conversation, or work on a Project task."],
    ["進捗を共有", "バックグラウンドの作業、メッセージでの会話、プロジェクトタスクの作業中に進捗を報告します。"],
    ["分享进度", "在后台工作、消息会话或项目任务中报告有意义的进展。"],
  ),
  freee_receipt_upload: copy(
    ["Upload a receipt to freee", "Upload a saved receipt to the file box of the agent's connected freee account."],
    ["freee に領収書をアップロード", "保存した領収書を、このエージェントに接続済みの freee アカウントのファイルボックスへ送ります。"],
    ["向 freee 上传收据", "将已保存的收据上传到此智能体所连接的 freee 账号的文件箱。"],
  ),
  agent_list: copy(
    ["List agents", "List agents and their configurations within the requesting person's access."],
    ["エージェント一覧を確認", "依頼した人の権限内で、エージェントとその設定を一覧表示します。"],
    ["查看智能体列表", "在请求者的权限范围内列出智能体及其配置。"],
  ),
  agent_get: copy(
    ["Read agent settings", "Read the configuration of one accessible agent, including its instructions and capabilities."],
    ["エージェントの設定を確認", "アクセスできる1つのエージェントの指示や機能などの設定を読み取ります。"],
    ["查看智能体设置", "读取一个有权访问的智能体的配置，包括指令和能力。"],
  ),
  agent_create: copy(
    ["Create an agent", "Create a new agent that is initially private to its owner, ready to configure and test."],
    ["エージェントを作成", "最初はオーナーだけが利用できる新しいエージェントを作成し、設定やテストを行えるようにします。"],
    ["创建智能体", "创建一个初始仅对所有者开放的新智能体，供后续配置和测试。"],
  ),
  agent_update: copy(
    ["Update an agent", "Change an agent's instructions, model, tools, connections, skills, and other settings when the requesting person has edit access."],
    ["エージェントを更新", "依頼した人に編集権限がある場合、エージェントの指示、モデル、ツール、接続、スキルなどを変更します。"],
    ["更新智能体", "在请求者拥有编辑权限时，修改智能体的指令、模型、工具、连接、技能等设置。"],
  ),
  member_list: copy(
    ["List members", "Find the people on this agent computer so they can be selected for sharing, Project membership, or assignments."],
    ["メンバー一覧を確認", "このエージェントコンピューターのメンバーを確認し、共有、プロジェクトへの追加、担当者の指定に使います。"],
    ["查看成员列表", "查找此智能体电脑上的成员，以便选择共享对象、项目成员或负责人。"],
  ),
  agent_share: copy(
    ["Manage agent access", "Let the owner grant or revoke specific members' access to a private agent."],
    ["エージェントのアクセスを管理", "オーナーが、非公開エージェントへの特定メンバーのアクセスを付与・取り消しできます。"],
    ["管理智能体访问权限", "由所有者授予或撤销指定成员对私有智能体的访问权限。"],
  ),
  skill_history: copy(
    ["Read skill history", "List and read earlier versions of a shared skill to review changes or recover previous content."],
    ["スキルの履歴を確認", "共有スキルの過去のバージョンを一覧・閲覧し、変更の確認や以前の内容の復元に使います。"],
    ["查看技能历史", "列出和读取共享技能的早期版本，以检查变更或找回以前的内容。"],
  ),
  agent_thread_fetch: copy(
    ["Read a past conversation", "Read a saved conversation that the requesting person can access, such as their own chats or a shared thread."],
    ["過去の会話を読み取り", "自分のチャットや共有されたスレッドなど、依頼した人がアクセスできる保存済みの会話を読み取ります。"],
    ["读取历史会话", "读取请求者有权访问的已保存会话，例如自己的聊天或共享会话。"],
  ),
  agent_assessment: copy(
    ["Test an agent", "Run a focused test with another agent's actual model and tools, and return the conversation for review."],
    ["エージェントをテスト", "他のエージェントの実際のモデルとツールで範囲を絞ったテストを行い、確認用の会話を返します。"],
    ["测试智能体", "使用另一个智能体的实际模型和工具运行针对性测试，并返回会话供检查。"],
  ),
  agent_eval: copy(
    ["Evaluate an agent", "Save and run an agent's test set, grade each test against its checks, and compare results across agent versions."],
    ["エージェントを評価", "エージェントのテストセットを保存・実行し、確認項目ごとに合否を判定してバージョン間の結果を比較します。"],
    ["评估智能体", "保存并运行智能体测试集，按检查项评定每个测试，并比较不同版本的结果。"],
  ),
  agent_chat_list: copy(
    ["List chats with an agent", "List the chats with one agent that the requesting person can read, by date, so they can be read and summarized."],
    ["エージェントとのチャットを一覧表示", "依頼した人が読めるエージェントとのチャットを日付で一覧表示し、読み取りや要約に使います。"],
    ["列出与智能体的聊天", "按日期列出请求者可以阅读的与某个智能体的聊天，以便读取和总结。"],
  ),
  tool_catalog_list: copy(
    ["Browse available tools", "List the tools available on this agent computer before configuring an agent."],
    ["利用できるツールを確認", "エージェントの設定前に、このエージェントコンピューターで利用できるツールを一覧表示します。"],
    ["浏览可用工具", "在配置智能体前，列出此智能体电脑上可用的工具。"],
  ),
  skill_library_list: copy(
    ["Browse shared skills", "List the shared skills in this agent computer's library so they can be attached to an agent."],
    ["共有スキルを確認", "エージェントに追加できるよう、このエージェントコンピューターのライブラリにある共有スキルを一覧表示します。"],
    ["浏览共享技能", "列出此智能体电脑技能库中的共享技能，供添加到智能体。"],
  ),
  agent_report: copy(
    ["Report agent activity", "Report runs, successes, errors, durations, and token usage by agent and person. Available to agent computer owners and admins through its administrator agent."],
    ["エージェントの活動を集計", "エージェント別・利用者別の実行数、成功、エラー、所要時間、トークン使用量を集計します。エージェントコンピューターのオーナー・管理者が管理用エージェントから利用できます。"],
    ["报告智能体活动", "按智能体和用户统计运行次数、成功、错误、耗时和令牌用量。智能体电脑所有者和管理员可通过管理智能体使用。"],
  ),
  volume_report: copy(
    ["Report storage usage", "Report local storage space, large files, per-agent usage, and cloud storage usage. For agent computer owners and admins through its administrator agent."],
    ["ストレージ使用量を集計", "ローカルストレージの空き容量、大きなファイル、エージェント別使用量、クラウドストレージ使用量を報告します。管理用エージェントからオーナー・管理者が利用できます。"],
    ["报告存储用量", "报告本地存储空间、大文件、各智能体用量和云存储用量。由智能体电脑所有者和管理员通过管理智能体使用。"],
  ),
  security_report: copy(
    ["Review security settings", "Report credential, connection, file, and access issues for review. Available to agent computer owners and admins through its administrator agent."],
    ["セキュリティ設定を確認", "認証情報、接続、ファイル、アクセス設定の問題を確認用に報告します。管理用エージェントからエージェントコンピューターのオーナー・管理者が利用できます。"],
    ["检查安全设置", "报告凭证、连接、文件和访问方面的问题供检查。智能体电脑所有者和管理员可通过管理智能体使用。"],
  ),
  cli_manage: copy(
    ["Manage command-line tools", "List, install, and update command-line tools on this agent computer. Available to owners and admins through its administrator agent."],
    ["コマンドラインツールを管理", "このエージェントコンピューターのコマンドラインツールを一覧・インストール・更新します。管理用エージェントからオーナー・管理者が利用できます。"],
    ["管理命令行工具", "列出、安装和更新此智能体电脑上的命令行工具。所有者和管理员可通过管理智能体使用。"],
  ),
  lark_auth_setup: copy(
    ["Connect Lark", "Start or continue Lark / Feishu authorization and provide the sign-in link for you to open."],
    ["Lark に接続", "Lark / Feishu の認証を開始・再開し、利用者が開くサインインリンクを案内します。"],
    ["连接 Lark", "开始或继续 Lark / Feishu 授权，并提供供你打开的登录链接。"],
  ),
  lark_auth_confirm: copy(
    ["Confirm Lark connection", "Check that you completed the Lark / Feishu sign-in step and guide you to the next step."],
    ["Lark の接続を確認", "Lark / Feishu のサインイン手順が完了したかを確認し、次の手順を案内します。"],
    ["确认 Lark 连接", "检查你是否完成 Lark / Feishu 登录步骤，并引导下一步操作。"],
  ),
  gbp_auth_setup: copy(
    ["Connect Google Business Profile", "Start authorization for this agent's Google Business Profile connection and provide the sign-in link."],
    ["Google ビジネス プロフィールに接続", "このエージェントの Google ビジネス プロフィール認証を開始し、サインインリンクを案内します。"],
    ["连接 Google 商家资料", "开始此智能体的 Google 商家资料授权，并提供登录链接。"],
  ),
  gbp_auth_confirm: copy(
    ["Confirm business profile connection", "Check whether you completed Google Business Profile authorization for this agent."],
    ["ビジネス プロフィールの接続を確認", "このエージェントの Google ビジネス プロフィール認証が完了したかを確認します。"],
    ["确认商家资料连接", "检查你是否已完成此智能体的 Google 商家资料授权。"],
  ),
  gbp_list_locations: copy(
    ["List business locations", "List the connected Google Business Profile locations so the agent can find their reviews."],
    ["店舗一覧を確認", "接続済みの Google ビジネス プロフィールの店舗を一覧表示し、クチコミを探せるようにします。"],
    ["查看商家地点", "列出已连接的 Google 商家资料地点，以便查找相应评论。"],
  ),
  gbp_list_reviews: copy(
    ["Read business reviews", "Read a Google Business Profile location's ratings, review text, and existing replies, newest first."],
    ["店舗のクチコミを確認", "Google ビジネス プロフィールの店舗の評価、クチコミ本文、返信を新しい順に読み取ります。"],
    ["读取商家评论", "按从新到旧的顺序读取 Google 商家资料地点的评分、评论和现有回复。"],
  ),
  gbp_reply_review: copy(
    ["Reply to a business review", "Publish or replace the business owner's reply to a Google review."],
    ["店舗のクチコミに返信", "Google のクチコミに対して、店舗オーナーとして返信を公開・更新します。"],
    ["回复商家评论", "发布或替换商家所有者对 Google 评论的回复。"],
  ),
  gbp_performance: copy(
    ["Read business profile performance", "Read how people found and used the business on Google: views on Search and Maps, calls, website clicks, direction requests and search terms."],
    ["ビジネス プロフィールの実績を確認", "検索とマップでの表示回数、電話、ウェブサイトのクリック、ルート検索、検索語句など、Google でどう見つけられ使われたかを確認します。"],
    ["查看商家资料效果", "查看用户如何在 Google 上找到并使用该商家：搜索和地图中的浏览次数、电话、网站点击、路线请求和搜索词。"],
  ),
  gbp_posts: copy(
    ["List business posts", "List the updates, events and offers posted on a Google Business Profile location, with their status."],
    ["店舗の投稿を確認", "Google ビジネス プロフィールの店舗に投稿した最新情報、イベント、特典と、その状態を一覧表示します。"],
    ["查看商家帖子", "列出 Google 商家资料地点发布的动态、活动和优惠及其状态。"],
  ),
  gbp_post: copy(
    ["Post on the business profile", "Publish an update, event or offer on a Google Business Profile location."],
    ["ビジネス プロフィールに投稿", "Google ビジネス プロフィールの店舗に最新情報、イベント、特典を投稿します。"],
    ["在商家资料上发帖", "在 Google 商家资料地点发布动态、活动或优惠。"],
  ),
  gbp_listing: copy(
    ["Read business details", "Read a Google Business Profile location's description, phone, website, opening hours and special hours."],
    ["店舗情報を確認", "Google ビジネス プロフィールの店舗の説明、電話番号、ウェブサイト、営業時間、特別営業時間を確認します。"],
    ["查看商家信息", "查看 Google 商家资料地点的简介、电话、网站、营业时间和特殊营业时间。"],
  ),
  gbp_update_listing: copy(
    ["Edit business details", "Preview, then save, changes to a Google Business Profile location's description, phone, website or hours."],
    ["店舗情報を編集", "Google ビジネス プロフィールの店舗の説明、電話番号、ウェブサイト、営業時間の変更をプレビューしてから保存します。"],
    ["编辑商家信息", "先预览再保存对 Google 商家资料地点的简介、电话、网站或营业时间的修改。"],
  ),
  gbp_photos: copy(
    ["List business photos", "List the photos the business added to a Google Business Profile location."],
    ["店舗の写真を確認", "Google ビジネス プロフィールの店舗に追加した写真を一覧表示します。"],
    ["查看商家照片", "列出商家添加到 Google 商家资料地点的照片。"],
  ),
  gbp_add_photo: copy(
    ["Add a business photo", "Add a photo to a Google Business Profile location."],
    ["店舗の写真を追加", "Google ビジネス プロフィールの店舗に写真を追加します。"],
    ["添加商家照片", "为 Google 商家资料地点添加照片。"],
  ),
  gbp_delete: copy(
    ["Remove from the business profile", "Remove the business's reply to a review, a post, or a photo from a Google Business Profile location."],
    ["ビジネス プロフィールから削除", "Google ビジネス プロフィールの店舗から、クチコミへの返信、投稿、写真を削除します。"],
    ["从商家资料中删除", "从 Google 商家资料地点删除商家对评论的回复、帖子或照片。"],
  ),
  x_post: copy(
    ["Post on X", "Publish a post, a thread, or a reply to someone who mentioned the account, after a person approves the exact text."],
    ["X に投稿", "人が正確な文面を承認したあとに、投稿、スレッド、またはメンションしてくれた人への返信を公開します。"],
    ["在 X 上发帖", "经人批准确切文字后，发布帖子、串推，或回复提及该账号的人。"],
  ),
  x_mentions: copy(
    ["Read X mentions", "Read recent posts that mention the agent's X account — the people it may reply to."],
    ["X のメンションを確認", "エージェントの X アカウントをメンションした最近の投稿（返信してよい相手）を読みます。"],
    ["查看 X 提及", "读取最近提及该智能体 X 账号的帖子——也就是它可以回复的人。"],
  ),
  x_my_posts: copy(
    ["Read X posts and stats", "Read the account's own recent posts with likes, replies, reposts, and impressions."],
    ["X の投稿と反応を確認", "アカウント自身の最近の投稿を、いいね・返信・リポスト・インプレッションとともに読みます。"],
    ["查看 X 帖子与数据", "读取该账号最近发布的帖子，以及点赞、回复、转帖和曝光数据。"],
  ),
  x_dms: copy(
    ["Read X direct messages", "Read the account's DMs from the last 30 days, grouped by conversation, the ones waiting for an answer first."],
    ["X の DM を確認", "過去 30 日間のアカウントの DM を会話ごとに読みます。返信待ちの会話が先頭に来ます。"],
    ["查看 X 私信", "按会话读取该账号最近 30 天的私信，等待回复的会话排在最前。"],
  ),
  x_dm_send: copy(
    ["Answer an X DM", "Reply to someone who messaged the account, after a person approves the exact text. Never messages anyone who hasn't written first."],
    ["X の DM に返信", "人が正確な文面を承認したあとに、アカウントにメッセージをくれた人へ返信します。先にメッセージをくれていない人には送りません。"],
    ["回复 X 私信", "经人批准确切文字后，回复给该账号发过消息的人。绝不给没有先发消息的人发私信。"],
  ),
  x_account: copy(
    ["Check the X account", "See which X account the agent posts as, its followers, and whether it has X Premium for longer posts."],
    ["X アカウントを確認", "エージェントがどの X アカウントとして投稿するか、フォロワー数、長文投稿ができる X Premium かどうかを確認します。"],
    ["查看 X 账号", "查看智能体以哪个 X 账号发帖、粉丝数，以及是否有可发长帖的 X Premium。"],
  ),
  x_delete_post: copy(
    ["Delete an X post", "Delete one of the account's own posts, after a person approves."],
    ["X の投稿を削除", "人が承認したあとに、アカウント自身の投稿を 1 件削除します。"],
    ["删除 X 帖子", "经人批准后，删除该账号自己的一条帖子。"],
  ),
  facebook_post: copy(
    ["Post on Facebook", "Publish a post on the agent's Facebook Page — text, a link, photos or a video — on the person's instructions. Posts as the Page, never as a person."],
    ["Facebook に投稿", "指示に沿って、エージェントの Facebook ページに投稿（テキスト、リンク、写真、動画）を公開します。個人ではなくページとして投稿します。"],
    ["在 Facebook 上发帖", "按照指示在智能体的 Facebook 主页上发布帖子（文字、链接、照片或视频）。以主页身份发帖，绝不以个人身份。"],
  ),
  facebook_posts: copy(
    ["Read Facebook posts and reactions", "Read the Page's own recent posts with reactions, comments, and shares."],
    ["Facebook の投稿と反応を確認", "ページ自身の最近の投稿を、リアクション・コメント・シェア数とともに読みます。"],
    ["查看 Facebook 帖子与互动", "读取主页最近发布的帖子，以及心情、评论和分享数据。"],
  ),
  facebook_comments: copy(
    ["Read Facebook comments", "Read the comments on one of the Page's posts, the ones the Page hasn't answered yet first."],
    ["Facebook のコメントを確認", "ページの投稿についたコメントを読みます。ページがまだ返信していないものが先頭に来ます。"],
    ["查看 Facebook 评论", "读取主页某条帖子下的评论，主页尚未回复的排在最前。"],
  ),
  facebook_comment_reply: copy(
    ["Reply to a Facebook comment", "Reply as the Page to a comment on one of its posts, on the person's instructions."],
    ["Facebook のコメントに返信", "指示に沿って、ページの投稿についたコメントにページとして返信します。"],
    ["回复 Facebook 评论", "按照指示，以主页身份回复其帖子下的评论。"],
  ),
  facebook_page: copy(
    ["Check the Facebook Page", "See which Facebook Page the agent posts on, with its followers and likes."],
    ["Facebook ページを確認", "エージェントがどの Facebook ページに投稿するかを、フォロワー数・いいね数とともに確認します。"],
    ["查看 Facebook 主页", "查看智能体在哪个 Facebook 主页上发帖，以及粉丝数和赞数。"],
  ),
  facebook_page_update: copy(
    ["Update the Facebook Page", "Change the Page's description, contact details, opening hours, cover photo or profile picture, on the person's instructions."],
    ["Facebook ページを更新", "指示に沿って、ページの説明、連絡先、営業時間、カバー写真、プロフィール写真を変更します。"],
    ["更新 Facebook 主页", "按照指示更改主页的简介、联系方式、营业时间、封面照片或头像。"],
  ),
  facebook_delete_post: copy(
    ["Delete a Facebook post", "Delete one of the Page's own posts, on the person's instructions."],
    ["Facebook の投稿を削除", "指示に沿って、ページ自身の投稿を 1 件削除します。"],
    ["删除 Facebook 帖子", "按照指示删除主页自己的一条帖子。"],
  ),
  instagram_post: copy(
    ["Post on Instagram", "Publish a photo, a carousel, a reel or a story on the agent's Instagram account, on the person's instructions."],
    ["Instagram に投稿", "指示に沿って、エージェントの Instagram アカウントに写真・カルーセル・リール・ストーリーズを公開します。"],
    ["在 Instagram 上发帖", "按照指示在智能体的 Instagram 账号上发布照片、轮播、Reels 或快拍。"],
  ),
  instagram_posts: copy(
    ["Read Instagram posts", "Read the account's own recent posts with likes and comment counts."],
    ["Instagram の投稿を確認", "アカウント自身の最近の投稿を、いいね数・コメント数とともに読みます。"],
    ["查看 Instagram 帖子", "读取该账号最近发布的帖子，以及点赞数和评论数。"],
  ),
  instagram_comments: copy(
    ["Read Instagram comments", "Read the comments on the account's posts, the ones it hasn't answered yet first."],
    ["Instagram のコメントを確認", "アカウントの投稿についたコメントを読みます。まだ返信していないものが先頭に来ます。"],
    ["查看 Instagram 评论", "读取该账号帖子下的评论，尚未回复的排在最前。"],
  ),
  instagram_comment_reply: copy(
    ["Reply to an Instagram comment", "Reply as the account to a comment on one of its posts, after a person approves the exact reply in chat."],
    ["Instagram のコメントに返信", "人がチャットで返信の文面を承認したあとに、アカウントとして投稿へのコメントに返信します。"],
    ["回复 Instagram 评论", "经人在聊天中批准确切的回复后，以该账号身份回复其帖子下的评论。"],
  ),
  instagram_comment_hide: copy(
    ["Hide an Instagram comment", "Hide a comment on one of the account's posts, or show it again, after a person agrees in chat."],
    ["Instagram のコメントを非表示", "人がチャットで同意したあとに、アカウントの投稿についたコメントを非表示にする（または再表示する）。"],
    ["隐藏 Instagram 评论", "经人在聊天中同意后，隐藏该账号帖子下的评论，或重新显示。"],
  ),
  instagram_messages: copy(
    ["Read Instagram messages", "Read the account's recent direct messages, the conversations waiting for an answer first."],
    ["Instagram のメッセージを確認", "アカウントの最近のダイレクトメッセージを読みます。返信待ちの会話が先頭に来ます。"],
    ["查看 Instagram 私信", "读取该账号最近的私信，等待回复的会话排在最前。"],
  ),
  instagram_message_send: copy(
    ["Answer an Instagram message", "Reply to someone who messaged the account, or reply privately to a commenter, after a person approves the exact text in chat. Never messages anyone who hasn't written first."],
    ["Instagram のメッセージに返信", "人がチャットで正確な文面を承認したあとに、アカウントにメッセージをくれた人へ返信するか、コメントした人に非公開で返信します。先に連絡をくれていない人には送りません。"],
    ["回复 Instagram 私信", "经人在聊天中批准确切文字后，回复给该账号发过消息的人，或私下回复评论者。绝不给没有先联系的人发消息。"],
  ),
  instagram_account: copy(
    ["Check the Instagram account", "See which Instagram account the agent posts as, its followers, and how many posts it may still publish today."],
    ["Instagram アカウントを確認", "エージェントがどの Instagram アカウントとして投稿するか、フォロワー数、今日あと何件投稿できるかを確認します。"],
    ["查看 Instagram 账号", "查看智能体以哪个 Instagram 账号发帖、粉丝数，以及今天还能发布多少条。"],
  ),
  meta_ads_connection: copy(
    ["Check the Meta Ads connection", "See whether the agent's Meta Ads token still works and how many of Meta's ads tools it has: the ones that read, and the ones that change ads."],
    ["Meta 広告の接続を確認", "エージェントの Meta 広告のトークンがまだ使えるか、Meta の広告ツールがいくつ使えるか（読み取り用と、広告を変更するもの）を確認します。"],
    ["检查 Meta 广告连接", "查看智能体的 Meta 广告令牌是否仍然有效，以及它能使用多少个 Meta 广告工具：读取用的和更改广告用的。"],
  ),
  mf_expense_offices: copy(
    ["Check Cloud Expense offices", "See which Money Forward クラウド経費 offices the signed-in person belongs to and their role in each."],
    ["クラウド経費の事業者を確認", "サインインした人が所属するマネーフォワード クラウド経費の事業者と、それぞれでの権限を確認します。"],
    ["查看云报销的事业者", "查看登录者所属的 Money Forward クラウド経費事业者，以及在各事业者中的权限。"],
  ),
  mf_expense_masters: copy(
    ["Look up Cloud Expense masters", "Find expense items (経費科目), tax categories, departments and projects for an expense line."],
    ["クラウド経費のマスタを参照", "経費明細に使う経費科目・税区分・部門・プロジェクトを探します。"],
    ["查询云报销主数据", "查找报销明细要用的经费科目、税区分、部门和项目。"],
  ),
  mf_expense_expenses: copy(
    ["Read Cloud Expense lines", "Read expense lines (経費明細) — the person's own, a report's, or the whole office's."],
    ["クラウド経費の明細を確認", "経費明細を読みます。本人のもの、申請に含まれるもの、事業者全体のものを確認できます。"],
    ["查看云报销明细", "读取报销明细：本人的、某个申请中的，或整个事业者的。"],
  ),
  mf_expense_reports: copy(
    ["Read Cloud Expense reports", "Read reports (申請) — the person's own, the ones waiting for their approval, or the office's."],
    ["クラウド経費の申請を確認", "申請を読みます。本人の申請、本人の承認待ち、事業者全体の申請を確認できます。"],
    ["查看云报销申请", "读取申请：本人的、等待其审批的，或整个事业者的。"],
  ),
  mf_expense_journals: copy(
    ["Read Cloud Expense journals", "Read the journal entries (仕訳) Cloud Expense made from expenses, to reconcile with accounting."],
    ["クラウド経費の仕訳を確認", "クラウド経費が経費から作成した仕訳を読み、会計との突き合わせに使います。"],
    ["查看云报销分录", "读取 Cloud Expense 根据报销生成的分录，用于与会计核对。"],
  ),
  mf_expense_receipt_file: copy(
    ["Save a Cloud Expense receipt", "Save the receipt attached to an expense line into the workspace to check it."],
    ["クラウド経費の領収書を保存", "経費明細に添付された領収書をワークスペースに保存して確認します。"],
    ["保存云报销收据", "把报销明细附带的收据保存到工作区以便核对。"],
  ),
  mf_expense_add_expense: copy(
    ["Add an expense line", "Add an expense line to the person's own Cloud Expense, optionally with a receipt, after a person approves."],
    ["経費明細を登録", "人が承認したあとに、本人のクラウド経費に経費明細を登録します。領収書も添付できます。"],
    ["登记报销明细", "经人批准后，在本人的 Cloud Expense 中登记一条报销明细，可附收据。"],
  ),
  mf_expense_update_expense: copy(
    ["Change an expense line", "Change one of the person's own expense lines, after a person approves."],
    ["経費明細を修正", "人が承認したあとに、本人の経費明細を 1 件修正します。"],
    ["修改报销明细", "经人批准后，修改本人的一条报销明细。"],
  ),
  mf_expense_delete_expense: copy(
    ["Delete an expense line", "Delete one of the person's own expense lines, after a person approves."],
    ["経費明細を削除", "人が承認したあとに、本人の経費明細を 1 件削除します。"],
    ["删除报销明细", "经人批准后，删除本人的一条报销明细。"],
  ),
  mf_expense_upload_receipts: copy(
    ["Upload receipts to Cloud Expense", "Upload receipt images or PDFs for Cloud Expense to read by OCR and turn into lines, after a person approves."],
    ["クラウド経費に領収書をアップロード", "人が承認したあとに、領収書の画像や PDF をアップロードし、クラウド経費に OCR で読み取らせて明細にします。"],
    ["上传收据到云报销", "经人批准后，上传收据图片或 PDF，由 Cloud Expense 通过 OCR 识别并生成明细。"],
  ),
  mf_expense_review_report: copy(
    ["Approve or send back a report", "Approve or send back a report waiting for the person's approval, after a person approves."],
    ["申請を承認・差戻し", "人が承認したあとに、本人の承認待ちの申請を承認または差し戻します。"],
    ["审批或退回申请", "经人批准后，审批或退回等待本人审批的申请。"],
  ),
  linkedin_post: copy(
    ["Post on LinkedIn", "Publish a post on the connected LinkedIn profile — with photos, a document carousel, a video, a link card or a poll — after a person approves it."],
    ["LinkedIn に投稿", "人が承認したあとに、接続した LinkedIn プロフィールに投稿します。写真、ドキュメントのカルーセル、動画、リンクカード、アンケートも付けられます。"],
    ["在 LinkedIn 上发帖", "经人批准后，在已连接的 LinkedIn 主页发布帖子，可附照片、文档轮播、视频、链接卡片或投票。"],
  ),
  linkedin_edit_post: copy(
    ["Edit a LinkedIn post", "Replace the text of a post the agent published, after a person approves the new text."],
    ["LinkedIn の投稿を編集", "人が新しい文面を承認したあとに、エージェントが投稿したものの文面を差し替えます。"],
    ["修改 LinkedIn 帖子", "经人批准新文字后，替换该智能体所发帖子的文字。"],
  ),
  linkedin_delete_post: copy(
    ["Delete a LinkedIn post", "Delete a post the agent published, after a person approves."],
    ["LinkedIn の投稿を削除", "人が承認したあとに、エージェントが投稿したものを削除します。"],
    ["删除 LinkedIn 帖子", "经人批准后，删除该智能体发布的一条帖子。"],
  ),
  linkedin_my_posts: copy(
    ["List LinkedIn posts it made", "List the posts this agent published on LinkedIn, with their links."],
    ["LinkedIn の投稿履歴を確認", "このエージェントが LinkedIn に投稿したものを、リンクとともに一覧にします。"],
    ["查看已发的 LinkedIn 帖子", "列出该智能体在 LinkedIn 上发布过的帖子及其链接。"],
  ),
  linkedin_account: copy(
    ["Check the LinkedIn profile", "See which LinkedIn profile the agent posts on and how long its sign-in lasts."],
    ["LinkedIn プロフィールを確認", "エージェントがどの LinkedIn プロフィールに投稿するか、サインインがいつまで有効かを確認します。"],
    ["查看 LinkedIn 主页", "查看智能体在哪个 LinkedIn 主页发帖，以及登录何时到期。"],
  ),
  youtube_channel: copy(
    ["Check the YouTube channel", "See which YouTube channel the agent runs, with its subscribers, views and playlists."],
    ["YouTube チャンネルを確認", "エージェントが運営する YouTube チャンネルと、登録者数・視聴回数・再生リストを確認します。"],
    ["查看 YouTube 频道", "查看智能体运营的 YouTube 频道，以及订阅者、观看次数和播放列表。"],
  ),
  youtube_videos: copy(
    ["List YouTube videos", "List the channel's newest videos — private and scheduled ones too — with their status and views."],
    ["YouTube の動画を確認", "チャンネルの最新の動画を、非公開や予約中のものも含めて、状態や視聴回数とともに一覧にします。"],
    ["查看 YouTube 视频", "列出频道最新的视频（包括私享和定时发布的），以及状态和观看次数。"],
  ),
  youtube_upload: copy(
    ["Upload to YouTube", "Upload a video or Short to the connected channel — now or scheduled — after a person approves it."],
    ["YouTube にアップロード", "人が承認したあとに、接続したチャンネルに動画やショートを、すぐにまたは予約してアップロードします。"],
    ["上传到 YouTube", "经人批准后，把视频或 Shorts 上传到已连接的频道，可立即发布或定时发布。"],
  ),
  youtube_update_video: copy(
    ["Edit a YouTube video", "Change a video's title, description, privacy, schedule or thumbnail, after a person approves."],
    ["YouTube の動画を編集", "人が承認したあとに、動画のタイトル・説明・公開範囲・予約・サムネイルを変更します。"],
    ["编辑 YouTube 视频", "经人批准后，修改视频的标题、说明、公开范围、定时或缩略图。"],
  ),
  youtube_delete_video: copy(
    ["Delete a YouTube video", "Delete a video from the connected channel, after a person approves."],
    ["YouTube の動画を削除", "人が承認したあとに、接続したチャンネルから動画を削除します。"],
    ["删除 YouTube 视频", "经人批准后，从已连接的频道删除视频。"],
  ),
  youtube_comments: copy(
    ["Read YouTube comments", "Read comments on the channel's videos and see which ones haven't been answered."],
    ["YouTube のコメントを確認", "チャンネルの動画へのコメントを読み、まだ返信していないものを確認します。"],
    ["查看 YouTube 评论", "查看频道视频下的评论，并找出尚未回复的评论。"],
  ),
  youtube_comment_reply: copy(
    ["Reply to a YouTube comment", "Reply to a comment as the channel, after a person approves the reply."],
    ["YouTube のコメントに返信", "人が返信を承認したあとに、チャンネルとしてコメントに返信します。"],
    ["回复 YouTube 评论", "经人批准回复内容后，以频道身份回复评论。"],
  ),
  youtube_comment_moderate: copy(
    ["Moderate YouTube comments", "Publish, hold or remove comments on the channel's videos, after a person approves."],
    ["YouTube のコメントを管理", "人が承認したあとに、チャンネルの動画へのコメントを公開・保留・削除します。"],
    ["管理 YouTube 评论", "经人批准后，公开、保留或移除频道视频下的评论。"],
  ),
  youtube_analytics: copy(
    ["Check YouTube Analytics", "See views, watch time, likes, comments and subscribers, by day, video, country or traffic source."],
    ["YouTube アナリティクスを確認", "視聴回数・総再生時間・高評価・コメント・登録者数を、日別・動画別・国別・トラフィックソース別に確認します。"],
    ["查看 YouTube 数据分析", "按天、视频、国家或流量来源查看观看次数、观看时长、点赞、评论和订阅者。"],
  ),
  tiktok_account: copy(
    ["Check the TikTok account", "See which TikTok account the agent posts to, with followers, likes and video counts."],
    ["TikTok アカウントを確認", "エージェントが投稿する TikTok アカウントと、フォロワー数・いいね数・動画数を確認します。"],
    ["查看 TikTok 账号", "查看智能体发布到的 TikTok 账号，以及粉丝、获赞和视频数量。"],
  ),
  tiktok_videos: copy(
    ["List TikTok videos", "See the account's public videos with views, likes, comments and shares."],
    ["TikTok の動画を一覧", "アカウントの公開動画を、視聴数・いいね・コメント・シェア数とともに確認します。"],
    ["列出 TikTok 视频", "查看账号的公开视频，以及观看、点赞、评论和分享数量。"],
  ),
  tiktok_post: copy(
    ["Post to TikTok", "Post a video to TikTok after a person approves it on TikTok's posting screen and chooses who can see it."],
    ["TikTok に投稿", "人が TikTok の投稿画面で承認し、公開範囲を選んだあとに、動画を TikTok に投稿します。"],
    ["发布到 TikTok", "在有人通过 TikTok 发布页面批准并选择可见范围后，把视频发布到 TikTok。"],
  ),
  tiktok_draft: copy(
    ["Send a TikTok draft", "Send a video to the person's TikTok inbox as a draft, to finish and post in the TikTok app."],
    ["TikTok に下書きを送信", "動画を下書きとして本人の TikTok 受信箱に送ります。仕上げと投稿は TikTok アプリで行います。"],
    ["发送 TikTok 草稿", "把视频作为草稿发送到对方的 TikTok 收件箱，在 TikTok 应用中完成并发布。"],
  ),
  tiktok_post_status: copy(
    ["Check a TikTok post", "See whether a TikTok post or draft is still processing, published, or failed and why."],
    ["TikTok の投稿状況を確認", "TikTok の投稿や下書きが処理中か、公開済みか、失敗したか（その理由も）を確認します。"],
    ["查看 TikTok 发布状态", "查看 TikTok 的发布或草稿是仍在处理、已发布，还是失败及其原因。"],
  ),
  google_ads_list_accounts: copy(
    ["List Google Ads accounts", "Find the Google Ads accounts the connected Google account can access, including accounts under a manager account."],
    ["Google 広告アカウントを確認", "接続済みの Google アカウントからアクセスできる広告アカウントを、管理アカウント配下も含めて確認します。"],
    ["查看 Google Ads 账号", "查找已连接的 Google 账号有权访问的 Google Ads 账号，包括经理账号下的账号。"],
  ),
  google_ads_query: copy(
    ["Read Google Ads data", "Run read-only queries for campaign performance, keywords, budgets, change history, and recommendations."],
    ["Google 広告データを取得", "キャンペーンの実績、キーワード、予算、変更履歴、推奨事項を読み取り専用のクエリで取得します。"],
    ["读取 Google Ads 数据", "以只读查询获取广告系列表现、关键词、预算、变更历史和建议。"],
  ),
  google_ads_preview_changes: copy(
    ["Preview Google Ads changes", "Check pausing, budget, bid, keyword and recommendation changes against the live account, without changing anything."],
    ["Google 広告の変更をプレビュー", "一時停止・予算・入札単価・キーワード・推奨事項の変更を、何も変えずに実際のアカウントと照らして確認します。"],
    ["预览 Google Ads 更改", "在不做任何更改的情况下，对照真实账号检查暂停、预算、出价、关键词和建议的更改。"],
  ),
  google_ads_apply_changes: copy(
    ["Apply Google Ads changes", "Make the previewed changes the person agreed to in this conversation."],
    ["Google 広告の変更を適用", "この会話で本人が同意した、プレビュー済みの変更を行います。"],
    ["应用 Google Ads 更改", "执行对方在本次对话中同意的、已预览过的更改。"],
  ),
  google_ads_describe_resource: copy(
    ["Explore Google Ads fields", "Look up which Google Ads fields can be selected, filtered, and grouped in a query."],
    ["Google 広告の項目を確認", "Google 広告のクエリで取得・絞り込み・分類に使える項目を調べます。"],
    ["查看 Google Ads 字段", "查询 Google Ads 中哪些字段可用于选择、筛选和分组。"],
  ),
  google_analytics_properties: copy(
    ["List Google Analytics properties", "Find the Google Analytics accounts and properties the connected Google account can open."],
    ["Google アナリティクスのプロパティを確認", "接続済みの Google アカウントが開ける Google アナリティクスのアカウントとプロパティを確認します。"],
    ["查看 Google Analytics 媒体资源", "查找已连接的 Google 账号能打开的 Google Analytics 账号和媒体资源。"],
  ),
  google_analytics_property: copy(
    ["Read a Google Analytics property", "See a property's time zone, currency, web streams, key events and custom definitions."],
    ["Google アナリティクスのプロパティ詳細", "プロパティのタイムゾーン、通貨、ウェブストリーム、キーイベント、カスタム定義を確認します。"],
    ["查看 Google Analytics 媒体资源详情", "查看媒体资源的时区、币种、网站数据流、关键事件和自定义定义。"],
  ),
  google_analytics_fields: copy(
    ["Find Google Analytics fields", "Look up the dimensions and metrics a property's reports can use, custom ones included."],
    ["Google アナリティクスの項目を確認", "プロパティのレポートで使えるディメンションと指標を、カスタムのものも含めて調べます。"],
    ["查找 Google Analytics 字段", "查询媒体资源报告可用的维度和指标，包括自定义的。"],
  ),
  google_analytics_report: copy(
    ["Run a Google Analytics report", "Read traffic, engagement and key events by any dimension and date range, without changing anything."],
    ["Google アナリティクスのレポートを取得", "トラフィック、エンゲージメント、キーイベントを、任意のディメンションと期間で読み取ります。何も変更しません。"],
    ["运行 Google Analytics 报告", "按任意维度和日期范围读取流量、互动和关键事件，不做任何更改。"],
  ),
  google_analytics_realtime: copy(
    ["Read Google Analytics in real time", "See who is on the site in the last 30 minutes, by page, source or country."],
    ["Google アナリティクスのリアルタイム", "直近 30 分のサイト訪問者を、ページ・参照元・国などで確認します。"],
    ["读取 Google Analytics 实时数据", "按页面、来源或国家查看过去 30 分钟内的网站访问者。"],
  ),
  search_console_sites: copy(
    ["List Search Console sites", "Find the Search Console sites the connected Google account can open, and its access to each."],
    ["Search Console のサイトを確認", "接続済みの Google アカウントが開ける Search Console のサイトと、それぞれの権限を確認します。"],
    ["查看 Search Console 网站", "查找已连接的 Google 账号能打开的 Search Console 网站及其在每个网站上的权限。"],
  ),
  search_console_performance: copy(
    ["Read Search Console performance", "Read clicks, impressions, click-through rate and position by query, page, country, device or date."],
    ["Search Console の検索パフォーマンス", "クリック数、表示回数、クリック率、掲載順位を、クエリ・ページ・国・デバイス・日付ごとに読み取ります。"],
    ["读取 Search Console 效果数据", "按查询、页面、国家、设备或日期读取点击次数、展示次数、点击率和排名。"],
  ),
  search_console_inspect_url: copy(
    ["Inspect a URL in Search Console", "Check whether Google has indexed a page, when it last crawled it, and which version it treats as the main one."],
    ["Search Console で URL を検査", "ページが Google にインデックスされているか、最終クロール日、Google が正規と判断した URL を確認します。"],
    ["在 Search Console 中检查网址", "检查页面是否已被 Google 编入索引、上次抓取时间，以及 Google 认定的规范网址。"],
  ),
  search_console_sitemaps: copy(
    ["Read Search Console sitemaps", "See a site's submitted sitemaps, when Google last read them, and their errors and warnings."],
    ["Search Console のサイトマップを確認", "サイトの送信済みサイトマップ、Google が最後に読み込んだ日時、エラーと警告を確認します。"],
    ["查看 Search Console 站点地图", "查看网站已提交的站点地图、Google 上次读取的时间，以及错误和警告。"],
  ),
  slack_search_messages: copy(
    ["Search Slack messages", "Search the channels and direct messages the connected Slack member can access."],
    ["Slack メッセージを検索", "接続済みの Slack メンバーがアクセスできるチャネルやダイレクトメッセージを検索します。"],
    ["搜索 Slack 消息", "搜索已连接的 Slack 成员有权访问的频道和私信。"],
  ),
  slack_list_conversations: copy(
    ["Find Slack conversations", "List Slack channels and direct messages, with a name filter to find the right conversation."],
    ["Slack の会話を探す", "Slack のチャネルやダイレクトメッセージを一覧表示し、名前で目的の会話を絞り込みます。"],
    ["查找 Slack 会话", "列出 Slack 频道和私信，并按名称筛选所需会话。"],
  ),
  slack_read_messages: copy(
    ["Read Slack messages", "Read an accessible Slack channel, direct message, or thread as the connected member."],
    ["Slack メッセージを読み取り", "接続済みのメンバーとして、アクセスできる Slack のチャネル、ダイレクトメッセージ、スレッドを読み取ります。"],
    ["读取 Slack 消息", "以已连接成员的身份读取有权访问的 Slack 频道、私信或消息串。"],
  ),
  slack_find_user: copy(
    ["Find people on Slack", "Find people in the connected Slack workspace by name, handle, or email."],
    ["Slack のメンバーを探す", "接続済みの Slack ワークスペースで、名前、ハンドル、メールアドレスから人を探します。"],
    ["查找 Slack 成员", "通过姓名、用户名或邮箱查找已连接的 Slack 工作区中的成员。"],
  ),
  slack_post_message: copy(
    ["Post a Slack message", "Send a message or thread reply as the connected Slack member. It appears under that person's name."],
    ["Slack メッセージを送信", "接続済みの Slack メンバーとしてメッセージやスレッドへの返信を送信します。その人の名前で表示されます。"],
    ["发送 Slack 消息", "以已连接的 Slack 成员身份发送消息或回复消息串，消息将显示该成员的名字。"],
  ),
  slack_bot_post: copy(
    ["Post as the Slack bot", "Post as the agent's own Slack bot into a Slack conversation it is already part of, for example a reminder from a task. It appears under the bot's name."],
    ["Slack ボットとして投稿", "エージェント自身の Slack ボットとして、すでに参加している Slack の会話に投稿します。タスクからのリマインドなどに使います。ボットの名前で表示されます。"],
    ["以 Slack 机器人身份发送", "以智能体自己的 Slack 机器人身份，向它已参与的 Slack 会话发送消息，例如由任务发出的提醒。消息显示机器人的名字。"],
  ),
  channel_history: copy(
    ["Read Slack channel history", "Read earlier messages of the Slack channel a message came from: older messages, a thread's replies, or one message's files. Only that channel."],
    ["Slack チャンネルの履歴を読む", "メッセージが届いた Slack チャンネルの過去のメッセージを読みます。さらに前のメッセージ、スレッドの返信、特定のメッセージのファイルが対象です。そのチャンネルだけを読みます。"],
    ["读取 Slack 频道历史", "读取消息所在 Slack 频道的早先消息：更早的消息、消息串的回复，或某条消息的文件。只读取该频道。"],
  ),
  render_card: copy(
    ["Post a Slack card", "Answer in Slack with one card: a title, key facts, a table, charts, and link buttons."],
    ["Slack カードを投稿", "Slack でカード 1 枚で回答します。タイトル、主要な項目、表、グラフ、リンクボタンを載せられます。"],
    ["发送 Slack 卡片", "在 Slack 中用一张卡片回答：标题、关键信息、表格、图表和链接按钮。"],
  ),
  show_qr: copy(
    ["Show a QR code", "Display a link as a scannable QR code and a clickable link in the conversation."],
    ["QR コードを表示", "リンクを読み取り可能な QR コードとクリックできるリンクとして会話に表示します。"],
    ["显示二维码", "在会话中将链接显示为可扫描的二维码和可点击的链接。"],
  ),
  project_search: copy(
    ["Search Project knowledge", "Search Pages and Table rows in Projects the agent belongs to."],
    ["プロジェクトの知識を検索", "エージェントが参加しているプロジェクトのページやテーブルの行を検索します。"],
    ["搜索项目知识", "搜索智能体所参与项目中的页面和表格行。"],
  ),
  project_upsert: copy(
    ["Save a Project Page", "Create or update a Page in a Project the agent can contribute to, checking for conflicting edits."],
    ["プロジェクトのページを保存", "エージェントが編集できるプロジェクトのページを作成・更新し、編集の競合を確認します。"],
    ["保存项目页面", "在智能体可编辑的项目中创建或更新页面，并检查编辑冲突。"],
  ),
  project_delete: copy(
    ["Delete a Project Page", "Permanently delete a Page from a Project the agent can contribute to."],
    ["プロジェクトのページを削除", "エージェントが編集できるプロジェクトから、ページを完全に削除します。"],
    ["删除项目页面", "从智能体可编辑的项目中永久删除一个页面。"],
  ),
  project_history: copy(
    ["Read Project history", "See who changed Pages and Table rows, what changed, and when."],
    ["プロジェクトの履歴を確認", "ページやテーブルの行について、誰が、何を、いつ変更したかを確認します。"],
    ["查看项目历史", "查看页面和表格行由谁、在何时修改，以及具体改动。"],
  ),
  table_list: copy(
    ["List Project Tables", "List a Project's Tables, their fields, and their row counts."],
    ["プロジェクトのテーブル一覧", "プロジェクトのテーブル、項目、行数を一覧表示します。"],
    ["列出项目表格", "列出项目中的表格、字段和行数。"],
  ),
  table_create: copy(
    ["Create a Project Table", "Create a Table with typed fields in a Project the agent can contribute to."],
    ["プロジェクトにテーブルを作成", "エージェントが編集できるプロジェクトに、型を指定した項目を持つテーブルを作成します。"],
    ["创建项目表格", "在智能体可编辑的项目中创建带有指定字段类型的表格。"],
  ),
  table_row_add: copy(
    ["Add a Table row", "Add a record to a Project Table using its field names."],
    ["テーブルに行を追加", "プロジェクトのテーブルに、項目名を指定してデータを1行追加します。"],
    ["添加表格行", "按字段名向项目表格中添加一条记录。"],
  ),
  table_rows_add: copy(
    ["Add Table rows", "Add many records to a Project Table in one step, all or nothing."],
    ["テーブルに複数行を追加", "プロジェクトのテーブルに、複数のデータを一度に追加します。途中で失敗した場合は1行も追加しません。"],
    ["批量添加表格行", "一次向项目表格中添加多条记录；如有任何一行出错，则一条都不添加。"],
  ),
  table_row_update: copy(
    ["Update a Table row", "Change selected cells in a Project Table row while keeping its other cells."],
    ["テーブルの行を更新", "プロジェクトのテーブルの1行で、他のセルを保持したまま指定したセルを変更します。"],
    ["更新表格行", "修改项目表格某一行中的指定单元格，并保留其他单元格。"],
  ),
  table_row_delete: copy(
    ["Delete a Table row", "Permanently remove one record from a Project Table."],
    ["テーブルの行を削除", "プロジェクトのテーブルからデータを1行、完全に削除します。"],
    ["删除表格行", "从项目表格中永久删除一条记录。"],
  ),
  table_query: copy(
    ["Query Project Tables", "Read, filter, and analyze Project Table records with read-only SQL queries."],
    ["プロジェクトのテーブルを検索・集計", "読み取り専用の SQL クエリで、プロジェクトのテーブルのデータを取得・絞り込み・分析します。"],
    ["查询项目表格", "使用只读 SQL 查询读取、筛选和分析项目表格记录。"],
  ),
  project_list: copy(
    ["List Projects", "List the Projects the requesting person can see, including names and roles."],
    ["プロジェクト一覧を確認", "依頼した人が閲覧できるプロジェクトを、名前や権限とともに一覧表示します。"],
    ["查看项目列表", "列出请求者可查看的项目，包括名称和角色。"],
  ),
  project_manage: copy(
    [
      "Create and edit Projects",
      "Create a Project with the requesting person and the agent as owners, or change a Project's name, description, or icon when the requesting person owns it.",
    ],
    [
      "プロジェクトを作成・編集",
      "依頼した人とエージェントをオーナーとするプロジェクトを作成するか、依頼した人がオーナーのプロジェクトの名前・説明・アイコンを変更します。",
    ],
    ["创建和编辑项目", "创建由请求者和智能体担任所有者的项目，或在请求者是所有者时修改项目的名称、描述或图标。"],
  ),
  project_member_list: copy(
    ["List Project members", "List a Project's people and agents with their roles."],
    ["プロジェクトのメンバーを確認", "プロジェクトに参加する人とエージェントを、権限とともに一覧表示します。"],
    ["查看项目成员", "列出项目中的人员、智能体及其角色。"],
  ),
  project_member_add: copy(
    ["Add Project members", "Add people or agents to a Project, or change their roles, when the requesting person has permission."],
    ["プロジェクトにメンバーを追加", "依頼した人に権限がある場合、プロジェクトに人やエージェントを追加したり、権限を変更したりします。"],
    ["添加项目成员", "在请求者有权限时，向项目添加人员或智能体，或修改其角色。"],
  ),
  project_member_remove: copy(
    ["Remove Project members", "Remove people or agents from a Project when permitted. The last human owner cannot be removed."],
    ["プロジェクトのメンバーを削除", "権限がある場合、プロジェクトから人やエージェントを外します。最後の人間のオーナーは外せません。"],
    ["移除项目成员", "在有权限时将人员或智能体从项目中移除。不能移除最后一位人类所有者。"],
  ),
  task_manage: copy(
    ["Manage agent tasks", "List, create, update, pause, resume, and delete work an agent runs once or on a repeating schedule, within the requesting person's permissions."],
    ["エージェントのタスクを管理", "依頼した人の権限内で、エージェントが1回または定期的に実行する作業を一覧・作成・更新・一時停止・再開・削除します。"],
    ["管理智能体任务", "在请求者权限范围内，列出、创建、更新、暂停、恢复和删除智能体一次性或定期执行的工作。"],
  ),
  task_assign: copy(
    ["Give tasks to people", "Give a task to a member with a due date, list the tasks between people, change or close one, and remind the person it is with. Each one notifies them."],
    ["人にタスクを依頼", "メンバーに期限付きのタスクを渡し、人と人のタスクを一覧・変更・完了し、担当の人にリマインドします。いずれも相手に通知されます。"],
    ["给人分配任务", "把带截止时间的任务交给成员，列出、修改或完成人与人之间的任务，并提醒负责的人。每次操作都会通知对方。"],
  ),
  group_post: copy(
    ["Post to a group", "Post messages as the agent in eligible HQ groups. Group membership grants access to those groups; attaching this tool also grants access to public groups."],
    ["グループに投稿", "利用できる本部のグループにエージェントとして投稿します。参加しているグループで利用でき、このツールを追加すると公開グループにも投稿できます。"],
    ["向群组发消息", "以智能体身份在有权访问的总部群组中发消息。群组成员身份允许访问相应群组，添加此工具还可访问公开群组。"],
  ),
  group_read: copy(
    ["Read a group", "Read eligible HQ groups and their discussion history. Group membership grants access to those groups; attaching this tool also grants access to public groups."],
    ["グループを読み取り", "利用できる本部のグループや会話履歴を読み取ります。参加しているグループで利用でき、このツールを追加すると公開グループも読めます。"],
    ["读取群组", "读取有权访问的总部群组及讨论历史。群组成员身份允许访问相应群组，添加此工具还可读取公开群组。"],
  ),
  project_chat_post: copy(
    ["Post to a Project's chat", "Post messages as the agent in the chat of a Project it is a member of, for a person who is a member too."],
    ["プロジェクトのチャットに投稿", "メンバーになっているプロジェクトのチャットに、エージェントとして投稿します。依頼した人もそのプロジェクトのメンバーである必要があります。"],
    ["发布到项目聊天", "以智能体身份在其所属项目的聊天中发消息，请求者也须是该项目的成员。"],
  ),
  group_create: copy(
    ["Create a group", "Create a new public group at HQ."],
    ["グループを作成", "本部に新しい公開グループを作成します。"],
    ["创建群组", "在总部创建新的公开群组。"],
  ),
};

// Stored configurations can still contain these names. Keep their IDs visible
// verbatim while explaining the current capability.
const TOOL_DISPLAY_ALIASES: Readonly<Record<string, string>> = {
  feed_post: "group_post",
  feed_read: "group_read",
  feed_channel_create: "group_create",
  // Both generations of the board's tools became task_assign (runtime 0.387.0).
  task_list: "task_assign",
  task_create: "task_assign",
  task_update: "task_assign",
  task_comment: "task_assign",
  project_task_list: "task_assign",
  project_task_create: "task_assign",
  project_task_update: "task_assign",
  project_task_comment: "task_assign",
  schedule_manage: "task_manage",
  project_create: "project_manage",
};

export function toolDisplayCopy(
  id: string,
  locale: Locale,
  fallback?: Partial<ToolDisplayCopy>,
): ToolDisplayCopy {
  const known = TOOL_DISPLAY_COPY[TOOL_DISPLAY_ALIASES[id] ?? id]?.[locale];
  if (known) return known;
  const words = id.replace(/^mastra_workspace_/, "").replace(/[_-]+/g, " ").trim();
  return {
    label: fallback?.label || (words ? words[0].toUpperCase() + words.slice(1) : id),
    description: fallback?.description || {
      en: "No description is available for this tool yet.",
      ja: "このツールの説明はまだありません。",
      "zh-CN": "此工具暂时没有说明。",
    }[locale],
  };
}
