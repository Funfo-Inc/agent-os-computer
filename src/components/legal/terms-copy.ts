import type { Locale } from "@/lib/i18n/locales";

import type { LegalDocument } from "./legal-copy";

/**
 * The Terms of Service at /terms, one full variant per locale. English is the
 * draft the others were translated from; edit all three together
 * (legal-copy.test.ts keeps their sections, links and slots in step).
 *
 * Two editions (2026-11-17): the free, open-source Mac app and the paid
 * Agent OS Cloud (an always-on agent computer we run, and sharing agents).
 * No prices are written here: #fees says what an offer shows before purchase,
 * and the general rules for usage, renewal, cancellation and refunds.
 *
 * #third-party-services carries the sentence the YouTube Developer Policies
 * ask for: using the YouTube features binds you to the YouTube Terms of
 * Service. Keep it when rewording (docs/legal-pages.md).
 */
export const TERMS_OF_SERVICE: Record<Locale, LegalDocument> = {
  en: {
    title: "Terms of Service",
    description: "The terms for using Agent OS: the free Mac app and the paid Agent OS Cloud.",
    sections: [
      {
        id: "agreement",
        heading: "About these terms",
        blocks: [
          { kind: "p", text: "These terms are an agreement between you and Funfo Inc. (ファンフォ株式会社, “we”), which provides Agent OS. They cover the Agent OS Mac app, Agent OS Cloud, our website and the downloads we publish. By using any of them, or by creating an account, you agree to these terms." },
          { kind: "p", text: "If you use Agent OS for a company or other organization, you agree to these terms for it, and you confirm that you are allowed to." },
          { kind: "p", text: "Our [Privacy Policy](/privacy) explains how we handle personal information." },
        ],
      },
      {
        id: "service",
        heading: "The service",
        blocks: [
          { kind: "p", text: "Agent OS gives you an agent computer, where people and AI agents work together. Agents can chat, use a browser and files, run tasks, and work in the tools and channels you connect. It comes in two forms:" },
          { kind: "ul", items: [
            "**The Agent OS Mac app** is free. It runs entirely on your Mac, with your own AI accounts or API keys. See [The Mac app](#mac-app).",
            "**Agent OS Cloud** is a paid service. It adds an agent computer we run for you that stays on 24 hours a day, and sharing agents with other people. A business or an individual can subscribe. See [Fees](#fees).",
          ] },
          { kind: "p", text: "Agent OS is in early access. Features may change, and we may add or remove them. We will tell you about important changes." },
        ],
      },
      {
        id: "mac-app",
        heading: "The Mac app",
        blocks: [
          { kind: "ul", items: [
            "The Mac app’s source code is open source. The license published with the code, not these terms, decides how you may use, copy, change and share that code. These terms cover the app as we publish it, our website and services, and the Agent OS name and logo. The license gives no right to use our name or logo.",
            "The app and everything in it are on your Mac. You are responsible for your Mac, its security and its backups. We can't see, recover or delete what is in the app.",
            "We may publish updates. Some features, including connections that sign in through our apps such as Google, may need a recent version, and may change or stop.",
            "If you connect the app to Agent OS Cloud, the parts of these terms about Agent OS Cloud apply to that use.",
          ] },
        ],
      },
      {
        id: "accounts",
        heading: "Accounts and agent computers",
        blocks: [
          { kind: "ul", items: [
            "The Mac app needs no Agent OS account: you use it as the owner of your Mac. Anyone who can use your Mac account can open it.",
            "For Agent OS Cloud, you sign in with your email address. Keep access to it secure. You are responsible for what happens under your account.",
            "The owner of an agent computer decides who can join it and controls its settings, agents and data. Members must follow these terms too.",
            "Give us accurate information and keep it up to date.",
          ] },
        ],
      },
      {
        id: "your-content",
        heading: "Your content",
        blocks: [
          { kind: "ul", items: [
            "You retain the rights you already hold in content you upload or provide. Using Agent OS does not transfer someone else’s rights to you.",
            "As between you and us, we do not claim ownership of output your agents generate for you. To the extent we hold transferable rights in that output, we assign them to you. This does not guarantee that output is unique, protected by copyright or free of third-party rights.",
            "You allow us to host, copy, process and send your content only as needed to run Agent OS Cloud for you, including using the service providers described in our [Privacy Policy](/privacy). We receive nothing you keep in the Mac app. We do not use your content to train generalized AI models.",
            "You must have the rights and permissions needed for the content you provide and the uses you instruct. Check generated output before publishing or using it.",
          ] },
        ],
      },
      {
        id: "your-agents",
        heading: "Your agents and what they do",
        blocks: [
          { kind: "ul", items: [
            "You choose your agents’ instructions, connected accounts, permissions and schedules. Grant access only to services and data you are authorized to use.",
            "Agents may act without asking you to approve every step, including during scheduled tasks, responses to incoming messages and work delegated to another agent. Some tools require approval; do not assume every action does. Review permissions and stop tasks or disconnect access you no longer want.",
            "You are responsible for your instructions, permissions, approvals and lawful use of the service. This does not make you responsible for our breach of these terms or remove our obligations under applicable law. Our liability is addressed under [Limitation of liability](#liability).",
            "AI can make mistakes. Check important output and actions, especially before publishing, spending money or relying on legal, financial, medical or safety information.",
          ] },
        ],
      },
      {
        id: "ai-accounts",
        heading: "Your AI accounts and keys",
        blocks: [
          { kind: "ul", items: [
            "Agents run on AI models from AI providers. You sign in with your own AI account, such as a ChatGPT plan, or use your own API key.",
            "That account or key is yours. Its provider’s terms, usage limits and charges apply, and the provider bills you directly. Agent OS is not a party to that agreement.",
            "Agent OS uses a personal AI plan only for the person who signed in to it. Don't use Agent OS to let other people use your personal plan.",
            "An agent shared with other people runs on an API key. The key’s holder is responsible for its use and charges under the provider’s terms.",
          ] },
        ],
      },
      {
        id: "sharing-agents",
        heading: "Sharing agents",
        blocks: [
          { kind: "ul", items: [
            "In Agent OS Cloud, an agent’s owner chooses whether to share it and with whom, and can stop sharing at any time.",
            "People you share an agent with can use it with the instructions, connected accounts and tools you set up, so it may act for them through your accounts. Share an agent only with people you are allowed to give that access, and check what it can do first.",
            "Their use of the agent counts toward your usage and your bill, as described in [Fees](#fees).",
            "You are responsible for how you set up and share your agents. People who use a shared agent are responsible for what they ask it to do, and must follow these terms.",
          ] },
        ],
      },
      {
        id: "acceptable-use",
        heading: "Acceptable use",
        blocks: [
          { kind: "p", text: "Don't use Agent OS, or let your agents use it, to:" },
          { kind: "ul", items: [
            "break the law or anyone's rights, including privacy and intellectual property;",
            "send spam, or bulk messages people didn't ask for;",
            "break another platform's rules, such as its terms, API policies or rate limits, or get around its limits;",
            "pretend to be someone else, or mislead people about who or what they are talking to;",
            "harass, threaten or harm people, or create content that sexualizes children;",
            "spread malware, or attack or probe systems you aren't allowed to;",
            "get around Agent OS's security, limits or approval steps, or interfere with other customers;",
            "let other people use a personal AI plan, or an account that isn't meant to be shared;",
            "resell Agent OS Cloud, or use our services to build a competing service, without our written agreement.",
          ] },
          { kind: "p", text: "We may remove content or stop an agent that breaks these rules." },
        ],
      },
      {
        id: "third-party-services",
        heading: "Third-party services",
        blocks: [
          { kind: "ul", items: [
            "Agent OS works with services from other companies, such as Google, YouTube, X, LinkedIn, Slack, Lark, LINE, Microsoft Teams and AI providers. Each has its own terms and policies. When you connect one, you agree to follow them.",
            "We don't control those services. They may change or stop their features, and we aren't responsible for them.",
            "Some services charge you directly, such as an AI account or API key, or a phone-call provider you connect with your own account.",
          ] },
          { kind: "p", text: "By using the YouTube features of Agent OS, you agree to be bound by the [YouTube Terms of Service](https://www.youtube.com/t/terms). Google's handling of your information is described in the [Google Privacy Policy](https://policies.google.com/privacy)." },
        ],
      },
      {
        id: "fees",
        heading: "Fees",
        blocks: [
          { kind: "p", text: "The Mac app is free. Services you connect to it, such as an AI account or API key, may charge you directly under their own terms." },
          { kind: "p", text: "Agent OS Cloud is a paid subscription. Before you buy, we show you the price, applicable taxes, what the plan includes and what counts toward its usage, the billing period, how it renews, and how cancellation and refunds work. A paid plan starts only after you accept that offer." },
          { kind: "ul", items: [
            "**Usage.** As an agent’s owner, the use other people make of an agent you share counts toward your plan’s usage, limits and charges, unless your plan says otherwise.",
            "**Renewal.** A subscription renews automatically for the same period until you cancel, unless the offer says otherwise.",
            "**Cancellation.** You can cancel at any time. Cancellation takes effect at the end of the current billing period, and you keep Agent OS Cloud until then.",
            "**Refunds.** Fees already paid are not refunded, except where the offer says so or the law requires it.",
            "**Price changes.** We will tell you about a price change at least 30 days before it applies. It applies from your next billing period after that, and you can cancel before then.",
            "**Failed payments.** If a payment fails, we will tell you. If it isn't fixed, we may suspend Agent OS Cloud until it is.",
          ] },
          { kind: "p", text: "During early access, Agent OS Cloud may be offered by invitation, and prices on our website are proposals that may change. Using early access does not by itself authorize charges. Third-party charges for services you connect remain subject to their own terms." },
        ],
      },
      {
        id: "suspension",
        heading: "Suspension and ending",
        blocks: [
          { kind: "ul", items: [
            "You can stop using Agent OS at any time. Remove the Mac app and its data from your Mac whenever you like. For Agent OS Cloud, cancel your subscription; the owner can delete the agent computer in Settings.",
            "When a Cloud subscription ends, we will tell you how long we keep the agent computer’s data before deleting it, so you have time to export it or renew.",
            "We may suspend or end your access to Agent OS Cloud or our services if you break these terms, don't pay, or put Agent OS or others at risk. When we can, we will tell you first and give you a chance to fix the problem.",
            "If we stop offering Agent OS Cloud, we will tell you at least 30 days before, so you have time to export your data. You can keep using the copy of the Mac app you have, but features that depend on our services may stop working.",
          ] },
        ],
      },
      {
        id: "disclaimers",
        heading: "Disclaimers",
        blocks: [
          { kind: "p", text: "We work to keep Agent OS available and working well, but we provide the Mac app and Agent OS Cloud as is. To the extent the law allows, we don't promise that they will be uninterrupted or error-free, that they fit a particular purpose, or that AI output is accurate." },
        ],
      },
      {
        id: "liability",
        heading: "Limitation of liability",
        blocks: [
          { kind: "ul", items: [
            "To the extent the law allows, we aren't liable for indirect, special or consequential damages, or for lost profits or data.",
            "Subject to the exceptions below, our total liability is limited to the fees you paid us for Agent OS in the 12 months before the claim. If you paid no fees during that period, for example because you use only the free Mac app, this contractual cap is zero; it does not exclude liability that cannot lawfully be excluded.",
            "These limits don't apply to damage we cause intentionally or through gross negligence, or where the law doesn't allow them, for example under Japan's Consumer Contract Act.",
          ] },
        ],
      },
      {
        id: "changes",
        heading: "Changes to these terms",
        blocks: [
          { kind: "p", text: "We may change these terms as permitted by applicable law, including when changes benefit users generally or are reasonable in light of the contract’s purpose, the need for the change and its effects. We will publish the changes and effective date, and notify you in Agent OS or by email before they take effect. Where your agreement is required, we will ask for it; continued use alone does not replace legally required agreement." },
        ],
      },
      {
        id: "governing-law",
        heading: "Governing law and disputes",
        blocks: [
          { kind: "p", text: "These terms are governed by the laws of Japan. The Kyoto District Court has exclusive jurisdiction in the first instance over any dispute about them." },
          { kind: "p", text: "These terms are available in English, Japanese and Chinese. If they differ, the Japanese version prevails." },
        ],
      },
      {
        id: "contact",
        heading: "Contact",
        blocks: [
          { kind: "ul", items: [
            "Funfo Inc. (ファンフォ株式会社)",
            "**Email:** {email}",
            "**Address:** {address}",
          ] },
        ],
      },
    ],
  },

  ja: {
    title: "利用規約",
    description: "無料のMacアプリと有料のAgent OS Cloudからなる、Agent OSの利用規約です。",
    sections: [
      {
        id: "agreement",
        heading: "この規約について",
        blocks: [
          { kind: "p", text: "この規約は、あなたと、Agent OSを提供するファンフォ株式会社（Funfo Inc.、以下「当社」）との間の取り決めです。Agent OS Macアプリ、Agent OS Cloud、当社のWebサイト、当社が公開するダウンロードに適用されます。これらのいずれかを利用するか、アカウントを作成することで、この規約に同意したものとみなされます。" },
          { kind: "p", text: "会社その他の団体のためにAgent OSを利用する場合、あなたはその団体のためにこの規約に同意し、その権限があることを表明します。" },
          { kind: "p", text: "個人情報の扱いについては[プライバシーポリシー](/privacy)をご覧ください。" },
        ],
      },
      {
        id: "service",
        heading: "サービスの内容",
        blocks: [
          { kind: "p", text: "Agent OSは、人とAIエージェントがともに働くエージェントコンピューターを提供します。エージェントは、チャット、ブラウザーやファイルの利用、タスクの実行、あなたが接続したツールやチャネルでの作業ができます。次の2つの形で提供します。" },
          { kind: "ul", items: [
            "**Agent OS Macアプリ**は無料です。ご自身のAIアカウントやAPIキーを使い、すべてあなたのMacで動きます。[Macアプリ](#mac-app)をご覧ください。",
            "**Agent OS Cloud**は有料サービスです。当社が運用し24時間動き続けるエージェントコンピューターと、エージェントを他の人と共有する機能が加わります。事業者も個人も契約できます。[料金](#fees)をご覧ください。",
          ] },
          { kind: "p", text: "Agent OSはアーリーアクセス中です。機能は変わることがあり、追加や廃止をすることもあります。重要な変更はお知らせします。" },
        ],
      },
      {
        id: "mac-app",
        heading: "Macアプリ",
        blocks: [
          { kind: "ul", items: [
            "Macアプリのソースコードはオープンソースです。そのコードの利用、複製、変更、共有は、この規約ではなく、コードとともに公開しているライセンスに従います。この規約は、当社が公開するアプリ、当社のWebサイトとサービス、Agent OSの名称とロゴに適用されます。ライセンスは当社の名称やロゴを使う権利を与えるものではありません。",
            "アプリとその中のものはすべてあなたのMacにあります。Mac、そのセキュリティ、バックアップはあなたが管理してください。当社はアプリ内のものを見ることも、復元することも、削除することもできません。",
            "当社はアップデートを公開することがあります。Googleなど当社のアプリを通じてサインインする接続を含め、一部の機能は新しいバージョンが必要になったり、変更・終了したりすることがあります。",
            "アプリをAgent OS Cloudに接続した場合、その利用にはこの規約のAgent OS Cloudに関する部分が適用されます。",
          ] },
        ],
      },
      {
        id: "accounts",
        heading: "アカウントとエージェントコンピューター",
        blocks: [
          { kind: "ul", items: [
            "MacアプリにはAgent OSのアカウントは不要で、Macの所有者として利用します。あなたのMacのアカウントを使える人は誰でもアプリを開けます。",
            "Agent OS Cloudでは、サインインにメールアドレスを使います。メールアカウントを安全に管理してください。あなたのアカウントで行われたことには、あなたが責任を負います。",
            "エージェントコンピューターのオーナーは、誰が参加できるかを決め、その設定、エージェント、データを管理します。メンバーもこの規約に従う必要があります。",
            "正確な情報を登録し、最新の状態に保ってください。",
          ] },
        ],
      },
      {
        id: "your-content",
        heading: "コンテンツ",
        blocks: [
          { kind: "ul", items: [
            "あなたがアップロード・提供するコンテンツについて、すでに有する権利はあなたに残ります。Agent OSの利用によって、他の人の権利があなたに移ることはありません。",
            "あなたと当社の間では、あなたのためにエージェントが生成する出力の所有権を当社は主張しません。当社がその出力について譲渡可能な権利を有する範囲で、あなたに譲渡します。出力が独自であること、著作権で保護されること、第三者の権利を侵害しないことを保証するものではありません。",
            "あなたは、[プライバシーポリシー](/privacy)に記載する業務委託先の利用を含め、あなたのためにAgent OS Cloudを運営するのに必要な範囲でのみ、当社がコンテンツを保管・複製・処理・送信することを許諾します。Macアプリに保存したものを当社は受け取りません。当社はあなたのコンテンツを汎用的なAIモデルの学習に使いません。",
            "提供するコンテンツと指示する利用について、必要な権利や許可を得てください。生成された出力は、公開・利用する前に確認してください。",
          ] },
        ],
      },
      {
        id: "your-agents",
        heading: "エージェントとその行動",
        blocks: [
          { kind: "ul", items: [
            "エージェントの指示、接続するアカウント、権限、実行予定はあなたが選びます。利用する権限のあるサービスやデータに限ってアクセスを与えてください。",
            "予定されたタスク、受信メッセージへの応答、別のエージェントへの委任を含め、エージェントは各手順で承認を求めずに動く場合があります。承認が必要なツールもありますが、すべての操作で求められるとは限りません。権限を確認し、不要なタスクを停止したり接続を解除したりしてください。",
            "指示、権限の付与、承認、サービスの適法な利用については、あなたが責任を負います。当社による規約違反の責任をあなたに負わせたり、当社の法令上の義務を免除したりするものではありません。当社の責任については[責任の制限](#liability)をご覧ください。",
            "AIは間違えることがあります。重要な出力や操作は、とくに公開、支出、法務・財務・医療・安全に関わる情報への依拠の前に確認してください。",
          ] },
        ],
      },
      {
        id: "ai-accounts",
        heading: "AIアカウントとキー",
        blocks: [
          { kind: "ul", items: [
            "エージェントはAI提供者のAIモデルで動きます。ChatGPTのプランなどご自身のAIアカウントでサインインするか、ご自身のAPIキーを使います。",
            "そのアカウントやキーはあなたのものです。提供者の規約、利用上限、料金が適用され、提供者があなたに直接請求します。Agent OSはその契約の当事者ではありません。",
            "Agent OSは、個人向けのAIプランを、サインインした本人のためにだけ使います。Agent OSを使って、他の人にあなたの個人プランを使わせないでください。",
            "他の人と共有するエージェントはAPIキーで動きます。キーの利用と料金については、提供者の規約に基づきキーの保有者が責任を負います。",
          ] },
        ],
      },
      {
        id: "sharing-agents",
        heading: "エージェントの共有",
        blocks: [
          { kind: "ul", items: [
            "Agent OS Cloudでは、エージェントのオーナーが、共有するかどうかと共有先を決め、いつでも共有をやめられます。",
            "エージェントを共有した相手は、あなたが設定した指示、接続したアカウント、ツールを使ってそのエージェントを利用できます。つまり、エージェントがあなたのアカウントを通じてその人のために行動することがあります。そのアクセスを与えてよい相手にだけ共有し、事前にエージェントができることを確認してください。",
            "その人たちによる利用は、[料金](#fees)で説明するとおり、あなたの利用量と請求に含まれます。",
            "エージェントの設定と共有については、あなたが責任を負います。共有エージェントを使う人は、エージェントに依頼する内容に責任を負い、この規約に従う必要があります。",
          ] },
        ],
      },
      {
        id: "acceptable-use",
        heading: "禁止事項",
        blocks: [
          { kind: "p", text: "Agent OSを、またはエージェントに、次の目的で使わせないでください。" },
          { kind: "ul", items: [
            "法令や、プライバシー・知的財産権を含む他人の権利を侵害すること",
            "スパムや、相手が望んでいない大量のメッセージを送ること",
            "他のプラットフォームの規約、APIポリシー、レート制限などのルールに違反し、またはその制限を回避すること",
            "他人になりすますこと、または相手が誰（何）と話しているかについて誤解させること",
            "人への嫌がらせ、脅迫、加害、または児童を性的に扱うコンテンツの作成",
            "マルウェアの拡散や、許可のないシステムへの攻撃・調査",
            "Agent OSのセキュリティ、制限、承認の手順を回避すること、または他のお客様の利用を妨げること",
            "個人向けのAIプランや、共有を想定していないアカウントを他の人に使わせること",
            "当社との書面による合意なく、Agent OS Cloudを再販すること、または当社のサービスを競合するサービスの構築に使うこと",
          ] },
          { kind: "p", text: "これらに違反するコンテンツの削除や、エージェントの停止を行うことがあります。" },
        ],
      },
      {
        id: "third-party-services",
        heading: "外部サービス",
        blocks: [
          { kind: "ul", items: [
            "Agent OSは、Google、YouTube、X、LinkedIn、Slack、Lark、LINE、Microsoft Teams、AI提供者など、他社のサービスと連携します。それぞれに独自の規約やポリシーがあります。接続するときは、それらに従うことに同意したものとみなされます。",
            "当社はこれらのサービスを管理していません。各サービスは機能を変更・終了することがあり、当社はそれらについて責任を負いません。",
            "AIアカウントやAPIキー、電話サービスなど、あなた自身のアカウントで接続するサービスは、その提供者から直接請求されることがあります。",
          ] },
          { kind: "p", text: "Agent OSのYouTube機能を利用することで、あなたは[YouTube利用規約](https://www.youtube.com/t/terms)に拘束されることに同意します。Googleによる情報の扱いは、[Googleプライバシーポリシー](https://policies.google.com/privacy)で説明されています。" },
        ],
      },
      {
        id: "fees",
        heading: "料金",
        blocks: [
          { kind: "p", text: "Macアプリは無料です。AIアカウントやAPIキーなど、Macアプリに接続するサービスは、それぞれの規約に基づいて直接料金を請求することがあります。" },
          { kind: "p", text: "Agent OS Cloudは有料の定期契約です。購入の前に、金額、適用される税、プランの内容と利用量に含まれるもの、請求期間、更新の方法、解約と返金の条件をお示しします。有料プランはその条件をあなたが受け入れた場合にのみ開始します。" },
          { kind: "ul", items: [
            "**利用量。**エージェントのオーナーとして、あなたが共有したエージェントを他の人が使った分は、プランに別段の定めがない限り、あなたのプランの利用量、上限、料金に含まれます。",
            "**更新。**定期契約は、条件に別段の定めがない限り、解約するまで同じ期間で自動的に更新されます。",
            "**解約。**いつでも解約できます。解約は現在の請求期間の終了時に効力を生じ、それまではAgent OS Cloudを利用できます。",
            "**返金。**支払済みの料金は返金しません。ただし、条件に定めがある場合や法令で求められる場合を除きます。",
            "**料金の変更。**料金を変更する場合は、適用の少なくとも30日前にお知らせします。変更はその後の次の請求期間から適用され、それまでに解約できます。",
            "**支払いの失敗。**支払いができなかった場合はお知らせします。解消されない場合、解消されるまでAgent OS Cloudを停止することがあります。",
          ] },
          { kind: "p", text: "アーリーアクセス期間中、Agent OS Cloudは招待制で提供することがあり、Webサイトに掲載している料金は案であり、変わることがあります。アーリーアクセスの利用だけで請求に同意したことにはなりません。接続する外部サービスの料金には、そのサービスの規約が適用されます。" },
        ],
      },
      {
        id: "suspension",
        heading: "利用の停止と終了",
        blocks: [
          { kind: "ul", items: [
            "あなたはいつでもAgent OSの利用をやめられます。Macアプリとそのデータは、いつでもMacから削除できます。Agent OS Cloudは定期契約を解約してください。オーナーは「設定」からエージェントコンピューターを削除できます。",
            "Agent OS Cloudの契約が終了するときは、エージェントコンピューターのデータを削除するまでの保存期間をお知らせし、書き出しや再契約のための時間を設けます。",
            "この規約への違反、料金の未払い、Agent OSや他者を危険にさらす行為があった場合、当社はAgent OS Cloudや当社のサービスの利用を停止または終了することがあります。可能な場合は事前にお知らせし、問題を解消する機会を設けます。",
            "当社がAgent OS Cloudの提供を終了する場合は、少なくとも30日前にお知らせし、データをエクスポートする時間を設けます。お手元のMacアプリは引き続き使えますが、当社のサービスに依存する機能は動かなくなることがあります。",
          ] },
        ],
      },
      {
        id: "disclaimers",
        heading: "免責",
        blocks: [
          { kind: "p", text: "当社はAgent OSが利用でき、正しく動くよう努めますが、MacアプリとAgent OS Cloudを現状有姿で提供します。法令で認められる範囲で、中断やエラーがないこと、特定の目的に適合すること、AIの出力が正確であることを保証しません。" },
        ],
      },
      {
        id: "liability",
        heading: "責任の制限",
        blocks: [
          { kind: "ul", items: [
            "法令で認められる範囲で、当社は間接損害、特別損害、結果損害、逸失利益、データの喪失について責任を負いません。",
            "以下の例外を除き、当社の責任の総額は、請求の前12か月間にあなたがAgent OSについて当社に支払った料金を上限とします。その期間に支払いがない場合（無料のMacアプリだけを使っている場合など）、契約上の上限はゼロとなりますが、法令上免除できない責任を免除するものではありません。",
            "これらの制限は、当社の故意または重大な過失による損害や、消費者契約法など法令で制限が認められない場合には適用されません。",
          ] },
        ],
      },
      {
        id: "changes",
        heading: "規約の変更",
        blocks: [
          { kind: "p", text: "当社は、利用者一般の利益に適合する場合や、契約の目的、変更の必要性、内容と影響などに照らして合理的である場合など、適用法令で認められる範囲でこの規約を変更できます。変更内容と効力発生日を公表し、効力発生前にAgent OS上またはメールで通知します。あなたの同意が必要な場合は同意を求め、利用の継続だけをもって法令上必要な同意に代えることはありません。" },
        ],
      },
      {
        id: "governing-law",
        heading: "準拠法と紛争",
        blocks: [
          { kind: "p", text: "この規約は日本法に準拠します。この規約に関する紛争は、京都地方裁判所を第一審の専属的合意管轄裁判所とします。" },
          { kind: "p", text: "この規約は日本語、英語、中国語で提供しています。内容に相違がある場合は、日本語版が優先します。" },
        ],
      },
      {
        id: "contact",
        heading: "お問い合わせ",
        blocks: [
          { kind: "ul", items: [
            "ファンフォ株式会社（Funfo Inc.）",
            "**メール：**{email}",
            "**住所：**{address}",
          ] },
        ],
      },
    ],
  },

  "zh-CN": {
    title: "服务条款",
    description: "使用 Agent OS（免费的 Mac 应用和付费的 Agent OS Cloud）的条款。",
    sections: [
      {
        id: "agreement",
        heading: "关于本条款",
        blocks: [
          { kind: "p", text: "本条款是你与提供 Agent OS 的 Funfo Inc.（ファンフォ株式会社，以下称“我们”）之间的协议。本条款适用于 Agent OS Mac 应用、Agent OS Cloud、我们的网站以及我们发布的下载内容。使用其中任何一项，或创建账号，即表示你同意本条款。" },
          { kind: "p", text: "如果你代表公司或其他组织使用 Agent OS，即表示你代表该组织同意本条款，并确认你有权这样做。" },
          { kind: "p", text: "我们如何处理个人信息，请参阅[隐私政策](/privacy)。" },
        ],
      },
      {
        id: "service",
        heading: "服务内容",
        blocks: [
          { kind: "p", text: "Agent OS 为你提供一台智能体电脑，让人与 AI 智能体共同工作。智能体可以聊天、使用浏览器和文件、运行任务，并在你连接的工具和渠道中工作。它有两种形式：" },
          { kind: "ul", items: [
            "**Agent OS Mac 应用**免费。它完全运行在你的 Mac 上，使用你自己的 AI 账号或 API 密钥。请参阅 [Mac 应用](#mac-app)。",
            "**Agent OS Cloud** 是付费服务。它增加了一台由我们为你运行、全天 24 小时在线的智能体电脑，以及与他人共享智能体的功能。企业和个人都可以订阅。请参阅[费用](#fees)。",
          ] },
          { kind: "p", text: "Agent OS 目前处于抢先体验阶段。功能可能会变化，我们也可能增加或移除功能。重要变更会通知你。" },
        ],
      },
      {
        id: "mac-app",
        heading: "Mac 应用",
        blocks: [
          { kind: "ul", items: [
            "Mac 应用的源代码是开源的。你使用、复制、修改和分享这些代码的权利，由随代码发布的许可证决定，而不是本条款。本条款适用于我们发布的应用、我们的网站和服务，以及 Agent OS 的名称和标志。该许可证不授予使用我们名称或标志的权利。",
            "应用及其中的一切都在你的 Mac 上。你需要负责你的 Mac、它的安全和备份。我们无法查看、恢复或删除应用中的内容。",
            "我们可能会发布更新。部分功能，包括通过我们的应用登录的连接（例如 Google），可能需要较新的版本，也可能变更或停止。",
            "如果你将应用连接到 Agent OS Cloud，本条款中关于 Agent OS Cloud 的部分适用于该使用。",
          ] },
        ],
      },
      {
        id: "accounts",
        heading: "账号与智能体电脑",
        blocks: [
          { kind: "ul", items: [
            "Mac 应用不需要 Agent OS 账号：你以 Mac 所有者的身份使用它。任何能使用你 Mac 账户的人都可以打开它。",
            "使用 Agent OS Cloud 时，你使用邮箱地址登录。请妥善保管你的邮箱。你需要对在你的账号下发生的一切负责。",
            "智能体电脑的所有者决定谁可以加入，并管理其设置、智能体和数据。成员同样必须遵守本条款。",
            "请向我们提供准确的信息，并保持更新。",
          ] },
        ],
      },
      {
        id: "your-content",
        heading: "你的内容",
        blocks: [
          { kind: "ul", items: [
            "你保留对上传或提供的内容原本享有的权利。使用 Agent OS 不会将他人的权利转移给你。",
            "在你与我们之间，我们不主张你的智能体为你生成的输出的所有权。我们对输出享有可转让权利的，在该范围内将权利转让给你。这不保证输出独一无二、受到版权保护或不涉及第三方权利。",
            "你允许我们仅在为你运行 Agent OS Cloud 所需的范围内托管、复制、处理和发送内容，包括使用[隐私政策](/privacy)中所述的服务提供商。你保存在 Mac 应用中的内容，我们不会收到。我们不会用你的内容训练通用 AI 模型。",
            "你必须取得提供内容和指示使用方式所需的权利及许可。发布或使用生成的输出之前，请先检查。",
          ] },
        ],
      },
      {
        id: "your-agents",
        heading: "你的智能体及其行为",
        blocks: [
          { kind: "ul", items: [
            "你选择智能体的指令、连接账号、权限和执行计划。请仅授予你有权使用的服务和数据的访问权限。",
            "智能体可能不会在每一步都请求批准，包括定时任务、回复收到的消息以及委派给其他智能体的工作。部分工具要求批准，但不要假定所有操作都需要批准。请检查权限，并停止不再需要的任务或断开相应访问。",
            "你对自己的指令、权限授予、批准及合法使用服务负责。这并不意味着你须为我们违反本条款承担责任，也不免除我们依法承担的义务。我们的责任见[责任限制](#liability)。",
            "AI 可能出错。请检查重要输出和操作，尤其是在发布、花钱或依赖法律、财务、医疗、安全信息之前。",
          ] },
        ],
      },
      {
        id: "ai-accounts",
        heading: "你的 AI 账号和密钥",
        blocks: [
          { kind: "ul", items: [
            "智能体使用 AI 提供商的 AI 模型运行。你可以用自己的 AI 账号登录（例如 ChatGPT 套餐），或使用你自己的 API 密钥。",
            "该账号或密钥属于你。其提供商的条款、用量限制和费用适用，并由提供商直接向你收费。Agent OS 不是该协议的当事方。",
            "Agent OS 只为登录个人 AI 套餐的本人使用该套餐。请勿通过 Agent OS 让他人使用你的个人套餐。",
            "与他人共享的智能体使用 API 密钥运行。密钥持有人须按照提供商的条款，对密钥的使用和费用负责。",
          ] },
        ],
      },
      {
        id: "sharing-agents",
        heading: "共享智能体",
        blocks: [
          { kind: "ul", items: [
            "在 Agent OS Cloud 中，智能体的所有者决定是否共享以及与谁共享，并可以随时停止共享。",
            "与你共享智能体的人，可以在你设置的指令、已连接账号和工具下使用它，因此它可能会通过你的账号为他们行事。请只与你有权给予这种访问的人共享智能体，并事先检查它能做什么。",
            "他们对智能体的使用，按照[费用](#fees)中的说明计入你的使用量和账单。",
            "你对如何设置和共享你的智能体负责。使用共享智能体的人，须对他们要求智能体做的事负责，并遵守本条款。",
          ] },
        ],
      },
      {
        id: "acceptable-use",
        heading: "使用规范",
        blocks: [
          { kind: "p", text: "请勿使用 Agent OS，或让你的智能体使用它来：" },
          { kind: "ul", items: [
            "违反法律或侵犯他人的权利，包括隐私和知识产权；",
            "发送垃圾信息，或对方没有要求的大量消息；",
            "违反其他平台的规则（例如其条款、API 政策或速率限制），或绕过其限制；",
            "冒充他人，或在对方与谁（或什么）交谈这一点上误导他人；",
            "骚扰、威胁或伤害他人，或制作涉及儿童色情的内容；",
            "传播恶意软件，或攻击、探测你无权访问的系统；",
            "绕过 Agent OS 的安全措施、限制或确认步骤，或干扰其他客户；",
            "让他人使用个人 AI 套餐，或不允许共享的账号；",
            "未经我们书面同意，转售 Agent OS Cloud 或用我们的服务构建竞争性服务。",
          ] },
          { kind: "p", text: "对于违反这些规则的内容或智能体，我们可能会删除内容或停止该智能体。" },
        ],
      },
      {
        id: "third-party-services",
        heading: "第三方服务",
        blocks: [
          { kind: "ul", items: [
            "Agent OS 可与其他公司的服务配合使用，例如 Google、YouTube、X、LinkedIn、Slack、Lark、LINE、Microsoft Teams 以及 AI 提供商。它们各有自己的条款和政策。连接某项服务时，即表示你同意遵守其条款和政策。",
            "我们无法控制这些服务。它们可能更改或停止其功能，我们不对其负责。",
            "部分服务会直接向你收费，例如 AI 账号或 API 密钥，或你用自己的账号连接的电话服务商。",
          ] },
          { kind: "p", text: "使用 Agent OS 的 YouTube 功能，即表示你同意受 [YouTube 服务条款](https://www.youtube.com/t/terms)的约束。Google 如何处理你的信息，请参阅 [Google 隐私权政策](https://policies.google.com/privacy)。" },
        ],
      },
      {
        id: "fees",
        heading: "费用",
        blocks: [
          { kind: "p", text: "Mac 应用免费。你连接到它的服务，例如 AI 账号或 API 密钥，可能会按照各自的条款直接向你收费。" },
          { kind: "p", text: "Agent OS Cloud 是付费订阅。购买前，我们会展示价格、适用税费、方案包含的内容及计入用量的项目、计费周期、续费方式，以及取消和退款的规则。只有你接受该方案后，付费计划才会开始。" },
          { kind: "ul", items: [
            "**用量。**作为智能体的所有者，他人使用你共享的智能体，计入你方案的用量、限额和费用，除非你的方案另有规定。",
            "**续费。**除非方案另有说明，订阅会按相同周期自动续费，直到你取消。",
            "**取消。**你可以随时取消。取消在当前计费周期结束时生效，在此之前你仍可使用 Agent OS Cloud。",
            "**退款。**已支付的费用不予退还，但方案另有规定或法律要求的除外。",
            "**价格变更。**价格变更会在适用前至少 30 天通知你，并从此后的下一个计费周期开始适用，你可以在此之前取消。",
            "**付款失败。**付款失败时我们会通知你。如未解决，我们可能会暂停 Agent OS Cloud，直到问题解决。",
          ] },
          { kind: "p", text: "抢先体验期间，Agent OS Cloud 可能采用邀请制，我们网站上的价格为拟定价格，可能会变化。使用抢先体验本身并不授权收费。你连接的第三方服务所收取的费用仍受其自身条款约束。" },
        ],
      },
      {
        id: "suspension",
        heading: "暂停与终止",
        blocks: [
          { kind: "ul", items: [
            "你可以随时停止使用 Agent OS。你可以随时从 Mac 中删除 Mac 应用及其数据。对于 Agent OS Cloud，请取消订阅；所有者可以在“设置”中删除智能体电脑。",
            "Agent OS Cloud 订阅结束时，我们会告知你智能体电脑的数据在删除前保留多久，让你有时间导出数据或续订。",
            "如果你违反本条款、未付款，或使 Agent OS 或他人面临风险，我们可能会暂停或终止你对 Agent OS Cloud 或我们服务的使用。在可能的情况下，我们会事先通知你，并给你解决问题的机会。",
            "如果我们停止提供 Agent OS Cloud，会至少提前 30 天通知你，让你有时间导出数据。你可以继续使用已有的 Mac 应用，但依赖我们服务的功能可能会停止工作。",
          ] },
        ],
      },
      {
        id: "disclaimers",
        heading: "免责声明",
        blocks: [
          { kind: "p", text: "我们努力让 Agent OS 保持可用并正常运行，但 Mac 应用和 Agent OS Cloud 均按现状提供。在法律允许的范围内，我们不保证它们不会中断或没有错误，不保证它们适合特定用途，也不保证 AI 输出准确。" },
        ],
      },
      {
        id: "liability",
        heading: "责任限制",
        blocks: [
          { kind: "ul", items: [
            "在法律允许的范围内，我们不对间接、特殊或后果性损害，或利润、数据的损失承担责任。",
            "在下述例外之外，我们的责任总额以你在提出索赔前12个月内向我们支付的 Agent OS 费用为限。该期间未支付费用的（例如只使用免费的 Mac 应用），合同约定的上限为零；这不排除依法不得免除的责任。",
            "上述限制不适用于因我们的故意或重大过失造成的损害，也不适用于法律不允许限制的情形，例如日本《消费者合同法》规定的情形。",
          ] },
        ],
      },
      {
        id: "changes",
        heading: "条款的变更",
        blocks: [
          { kind: "p", text: "我们可以在适用法律允许的范围内修改本条款，包括修改符合用户整体利益，或结合合同目的、变更必要性及影响等因素属于合理的情形。我们会公布变更及生效日期，并在生效前通过 Agent OS 或邮件通知你。需要你的同意时，我们会征求同意；继续使用本身不能替代法律要求的同意。" },
        ],
      },
      {
        id: "governing-law",
        heading: "适用法律与争议",
        blocks: [
          { kind: "p", text: "本条款受日本法律管辖。与本条款有关的任何争议，以京都地方法院为第一审专属管辖法院。" },
          { kind: "p", text: "本条款提供英文、日文和中文版本。如各版本之间存在差异，以日文版本为准。" },
        ],
      },
      {
        id: "contact",
        heading: "联系我们",
        blocks: [
          { kind: "ul", items: [
            "Funfo Inc.（ファンフォ株式会社）",
            "**邮箱：**{email}",
            "**地址：**{address}",
          ] },
        ],
      },
    ],
  },
};
