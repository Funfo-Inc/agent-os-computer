import type { Locale } from "@/lib/i18n/locales";

import { GOOGLE_LIMITED_USE_EN, type LegalDocument } from "./legal-copy";

/**
 * The Privacy Policy at /privacy, one full variant per locale. English is the
 * draft the others were translated from; edit all three together
 * (legal-copy.test.ts keeps their sections, links and slots in step).
 *
 * Two editions (2026-11-17): the free Mac app, where everything stays on the
 * person's Mac and we receive none of it, and the paid Agent OS Cloud (an
 * always-on agent computer we run, and sharing agents). Every section says
 * which edition a sentence is about.
 *
 * What reviewers look for, so keep it when rewording (docs/legal-pages.md):
 * - #google-user-data: each Google connection's data, use only for what the
 *   person asks, where the tokens are kept, disconnect, no ads / no sale /
 *   no generalized AI training, limited human access, the Limited Use
 *   sentence. Every scope the verified Google app asks for (the Google
 *   Calendar & Docs list, Business Profile, YouTube) has its own line: Google
 *   compares this section with the requested scopes. Adding a scope to
 *   `calendar-docs` in src/lib/connections/gws-scope.ts means a line here.
 * - #youtube: "uses YouTube API Services", links to the YouTube Terms and the
 *   Google Privacy Policy, revocation at the Google security settings page
 *   (security.google.com/settings/security/permissions, the URL the YouTube
 *   Developer Policies name).
 * - #tiktok: what each TikTok permission reads or does, the posting screen
 *   (nothing sent before the person confirms; its record kept about a day),
 *   no sale / ads / training, where tokens and data are kept, the TikTok
 *   Terms and Privacy Policy, and disconnecting at both ends
 *   (docs/data-deletion.md, "TikTok").
 * - #data-deletion: Meta's data-deletion URL points here.
 * - APPI items: purposes (#how-we-use), third-party provision (#sharing),
 *   foreign third parties (#outside-japan), security measures (#security),
 *   disclosure requests (#your-requests).
 *
 * Product naming follows AGENTS.md: "Agent OS", "agent computer"; service
 * providers are named by category, never by vendor. One exception: #cookies
 * names Google Analytics, because Google's terms for it require the site's
 * policy to say so (the home page loads it: src/lib/landing/google-tag-manager.ts).
 */
export const PRIVACY_POLICY: Record<Locale, LegalDocument> = {
  en: {
    title: "Privacy Policy",
    description:
      "How Agent OS collects, uses, shares and protects personal information in the Mac app and Agent OS Cloud, including data from Google, YouTube and TikTok.",
    sections: [
      {
        id: "about",
        heading: "About this policy",
        blocks: [
          { kind: "p", text: "This policy explains what information Agent OS collects, how we use it, and the choices you have." },
          { kind: "p", text: "Agent OS comes in two forms. The Agent OS Mac app is free and runs on your own Mac. Agent OS Cloud is our paid service: an agent computer we run for you that stays on 24 hours a day, and sharing agents with other people. This policy covers both, our website and the downloads we publish. Our [Terms of Service](/terms) apply too." },
          { kind: "p", text: "In short: what you keep in the Mac app stays on your Mac, and we don't receive it. What you put in Agent OS Cloud, we store and process to provide the service. [The Mac app and Agent OS Cloud](#mac-app-and-cloud) explains the difference." },
          { kind: "p", text: "The Mac app isn't available yet. Until it is, only the parts of this policy about Agent OS Cloud and our website apply to you." },
          { kind: "p", text: "For content an organization puts in Agent OS Cloud, including messages from its customers, the organization decides why that content is used and who may access it. We process it to provide Agent OS under the organization’s instructions. We also handle account, billing and security information for our own service operations. The rights and responsibilities that apply depend on the data and applicable law." },
        ],
      },
      {
        id: "who-we-are",
        heading: "Who we are",
        blocks: [
          { kind: "p", text: "Agent OS is provided by Funfo Inc. (ファンフォ株式会社), a company in Japan. In this policy, “we” and “us” mean Funfo Inc." },
          { kind: "ul", items: [
            "**Address:** {address}",
            "**Representative:** {representative}",
            "**Contact:** {email}",
          ] },
        ],
      },
      {
        id: "mac-app-and-cloud",
        heading: "The Mac app and Agent OS Cloud",
        blocks: [
          { kind: "ul", items: [
            "**The Mac app.** The whole app runs on your Mac, in a small Linux virtual machine: the web app, its database and the agent computer. Your conversations, files, agent memory, saved keys and settings are stored there. You don't need an Agent OS account. The app is open source, so anyone can check what it does.",
            "**What we receive from the Mac app.** Nothing you keep in it, unless you connect it to Agent OS Cloud or send it to us yourself, for example in a support request. When your agents work, your Mac talks directly to the AI provider and the services you connected. That traffic doesn't pass through our servers.",
            "**Agent OS Cloud.** We run an agent computer for you on our servers. It stays on 24 hours a day, so your agents keep working when your Mac is off, and you can share agents with other people. To do this, we store and process your content, as described below. A business or an individual can subscribe.",
          ] },
          { kind: "p", text: "You can use the Mac app on its own or connect it to Agent OS Cloud. Once you connect, what goes to the cloud is handled as Agent OS Cloud information. The sections below say which applies where." },
        ],
      },
      {
        id: "information-we-collect",
        heading: "Information we handle and where it is kept",
        blocks: [
          { kind: "p", text: "**In the Mac app, on your Mac:**" },
          { kind: "ul", items: [
            "**Everything in the app.** Conversations, the files agents work on, their notes and memory, activity records, Keychain entries, connections and settings stay on your Mac. We don't receive them and can't see them.",
            "**What your Mac sends out.** When your agent works, your Mac sends what the task needs straight to the AI provider you signed in to and to the services you connected, such as Google or a chat app. They handle it under your account and their own terms.",
            "**Downloads and updates.** When you download the Mac app, or it downloads updates or add-ons from us, our servers receive ordinary technical information, such as your IP address, the app version and the time. The Mac app doesn't send us usage analytics or error reports.",
          ] },
          { kind: "p", text: "**In Agent OS Cloud:** we host and process your content to provide the service. Conversations, working files and agent memory are primarily stored on your dedicated agent computer, which we operate for you. Account information and some shared content are stored in our central systems. Information needed for a task is also sent to the AI providers and connected services involved." },
          { kind: "p", text: "**Primarily stored on your cloud agent computer:**" },
          { kind: "ul", items: [
            "**Conversations and work.** Your full conversations with agents, the files agents work on, their notes and memory, and the work they produce.",
            "**Messages from your channels.** If you connect a channel such as Slack, Lark, LINE, Microsoft Teams, email or phone calls, the messages and calls that reach your agents through it, including from people outside your team.",
            "**Data from connected accounts.** What your agent reads from an account you connected, such as Google, YouTube, TikTok, X or LinkedIn, to do a task. See [Google user data](#google-user-data) and [TikTok](#tiktok).",
            "**Keychain.** Passwords and API keys you save so your agents can sign in to services, stored encrypted.",
            "**Detailed activity records.** What your agents did, step by step, so you can review their work. Older records are compressed and moved to cloud storage.",
          ] },
          { kind: "p", text: "Your cloud agent computer is hosted as part of Agent OS and is separate from other customers’ agent computers. Copies can also exist in cloud storage, shared content and activity archives, as described below. See [How long we keep information](#retention) and [Deleting your data](#data-deletion)." },
          { kind: "p", text: "**Stored in our central systems and cloud storage:**" },
          { kind: "ul", items: [
            "**Account information.** Your name, email address, profile image and language setting, sign-in records, and the version, language and time of your agreement to our terms and privacy policy.",
            "**Agent computer information.** Who owns each agent computer, its members and their roles, its settings and its plan.",
            "**What the app needs to show your work.** The list of your agents, their settings and who they are shared with, conversation titles, tasks and their schedules, messages in groups and in Project and task discussions, requests waiting for your approval with a preview of the action, and notifications.",
            "**Messages being delivered.** A message sent to an agent from a channel, a group or a task passes through our systems on its way to your agent computer.",
            "**Files in cloud storage.** Files you or your agents save to Drive, and pages or files shared with a link.",
            "**Connections.** Which accounts and channels are connected to which agent, and the tokens that let the agent use them, such as a Google or AI account sign-in, stored encrypted.",
            "**Usage and summaries.** Usage amounts such as runs, AI model use and storage, including the use of agents you share with others, and a summary record of what agents did.",
            "**Billing information.** When you buy a plan: the payer’s name, organization, billing address and email, the plan, invoices and payment status. Card details are handled by our payment provider; we don't store full card numbers.",
            "**Technical information.** IP address, browser and device type, the pages you visit and error reports, which we use to keep our website and Agent OS Cloud working and secure.",
          ] },
          { kind: "p", text: "**When you contact us:** what you send us, such as an email or a support request, and anything you choose to attach." },
          { kind: "p", text: "We don't ask for sensitive personal information, such as health information. Please don't put it in Agent OS unless your work needs it." },
        ],
      },
      {
        id: "how-agents-work",
        heading: "How your agents handle information",
        blocks: [
          { kind: "ul", items: [
            "In the Mac app, your agents run on the agent computer on your Mac. In Agent OS Cloud, each customer's agents run on that customer's own agent computer: a separate cloud computer with its own storage. Other customers' agents can't reach it.",
            "When you send a message to an agent, the agent sends the conversation, and what it needs from files, connected accounts and tools, to an AI model provider. The provider returns the answer. This is how agents read, write and act.",
            "We do not use your content to train generalized AI models. AI providers process the information sent to them under the terms and data controls of the account used; see [Your AI accounts and keys](#ai-accounts). The restrictions in [Google user data](#google-user-data) still apply when Google data is involved.",
            "Agents act only through the accounts you connect, with the permissions you grant. Some agents ask you to approve a post or message before they send it.",
            "Agents keep notes on their agent computer so they can remember and continue their work.",
          ] },
        ],
      },
      {
        id: "ai-accounts",
        heading: "Your AI accounts and keys",
        blocks: [
          { kind: "ul", items: [
            "Agents need an AI model to read, write and act. You choose which one: sign in with your own AI account, such as a ChatGPT plan, or save your own API key from an AI provider.",
            "Your agent sends its requests straight to that provider under your account: from your Mac in the Mac app, or from your cloud agent computer in Agent OS Cloud. The provider handles them under its own terms and privacy policy. Your account’s data settings decide whether the provider may keep them or use them to improve its models. Check those settings before you send personal, confidential or Google data.",
            "A personal AI plan answers only the person who signed in to it. An agent on your personal plan works only for you and is never shared with other people.",
            "An agent shared with other people runs on an API key, never on anyone's personal plan. See [Shared agents](#shared-agents).",
            "In the Mac app, your AI sign-ins and keys stay on your Mac. In Agent OS Cloud, we store them encrypted and use them only for the agents you choose.",
          ] },
        ],
      },
      {
        id: "shared-agents",
        heading: "Shared agents",
        blocks: [
          { kind: "p", text: "In Agent OS Cloud, an agent’s owner chooses whether to share it, and with whom. The owner can stop sharing at any time. When an agent is shared:" },
          { kind: "ul", items: [
            "People it is shared with can talk to it and give it tasks. What they send, and the work the agent does for them, is stored on the agent computer where the agent runs.",
            "The agent works with the instructions, connected accounts and tools its owner set up, for everyone who uses it. It keeps its notes about each person separately, but files and information you give it may also be used when it works for others. Think about who else uses a shared agent before you give it confidential information.",
            "The agent runs on an API key, so what people send it goes to that key’s AI provider, under the key holder’s account.",
            "Use by other people counts toward the owner’s usage and bill, so the owner’s usage records include it.",
          ] },
        ],
      },
      {
        id: "how-we-use",
        heading: "How we use information",
        blocks: [
          { kind: "p", text: "We use personal information to:" },
          { kind: "ul", items: [
            "provide Agent OS Cloud: run your agent computer and agents, and do what you and your agents ask;",
            "deliver the Mac app and its updates, and keep those downloads secure;",
            "create your Agent OS Cloud account and sign you in;",
            "keep Agent OS safe: find and stop abuse, fraud and security threats;",
            "fix problems and improve how Agent OS works;",
            "answer your questions and support requests;",
            "tell you about important changes, new features and notices about the service;",
            "bill you or your organization for Agent OS Cloud, including the use of agents you share;",
            "meet our legal obligations.",
          ] },
          { kind: "p", text: "We don't sell personal information. We don't use your content for advertising, and we don't use it to train generalized AI models. Content in the Mac app stays on your Mac, and we don't use it for any of these purposes. If we want to use personal information for a new purpose, we will tell you first, and ask for your consent where the law requires it." },
        ],
      },
      {
        id: "google-user-data",
        heading: "Google user data",
        blocks: [
          { kind: "p", text: "You can connect Google accounts to your agents, in the Mac app and in Agent OS Cloud. Each connection asks for your permission on Google's own screen, which lists what it covers. Agent OS signs in with two Google apps: the Agent OS app, used by Google Calendar & Docs, YouTube and Google Business Profile; and a separate app for the Google Workspace connection, which an organization’s Google Workspace administrator allows for its own users. Google Ads and Google Analytics and Search Console sign in instead through a Google app your team makes in its own Google Cloud project." },
          { kind: "p", text: "**Google Calendar & Docs** asks for these permissions. This is what each one lets your agent read or change:" },
          { kind: "ul", items: [
            "**Google Calendar:** see, create, change and delete events on the calendars you can access, and manage those calendars and their sharing settings.",
            "**Google Docs:** see, create, edit and delete your documents.",
            "**Google Sheets:** see, create, edit and delete your spreadsheets.",
            "**Google Slides:** see, create, edit and delete your presentations.",
            "**Google Tasks:** see, create, change, organize and delete your tasks and task lists.",
            "**Google Contacts:** see, create, change and delete your contacts.",
            "**Google Forms:** see, create, change and delete your forms, and read the responses people submit to them.",
            "**Google Drive, only files used with Agent OS:** see, change and delete only the files the agent created or that you open with Agent OS, for example to share or export a document the agent made. It can't browse, list or search the rest of your Drive.",
            "**Your Google account:** your email address and basic account information, to show which account is connected.",
          ] },
          { kind: "p", text: "The agent opens an existing document, spreadsheet, presentation or form when you give it the link, or when it made the file itself. It doesn't search your Drive for files, and it can't read your Gmail." },
          { kind: "p", text: "**Other Google connections:**" },
          { kind: "ul", items: [
            "**Google Workspace:** the separate connection for organizations. Gmail (read, search, draft, send and organize email), Google Drive (find, read, create, edit and organize all files), and Calendar, Docs, Sheets, Slides, Tasks, Contacts and Forms as above, without reading form responses.",
            "**Google Business Profile:** your business locations and their details, and their reviews. Your agent can post or update replies to reviews.",
            "**YouTube:** upload videos and edit their details; read, reply to and moderate comments; and read your channel's analytics. See [YouTube API Services](#youtube).",
            "**Google Ads:** your ad accounts, their campaigns, keywords, budgets and performance reports, and Google's recommendations. Your agent reads them, and makes only the changes you confirm in chat: pausing and resuming, budgets, manual bids, adding keywords and negative keywords, and applying or dismissing Google's recommendations. It doesn't create campaigns or remove anything.",
            "**Google Analytics and Search Console:** your Google Analytics accounts and properties, their settings and reports, including real-time reports; and your Search Console sites, their Google Search performance, whether their pages are indexed, and their sitemaps. Your agent only reads them; it doesn't change anything in either.",
          ] },
          { kind: "p", text: "How we use Google user data:" },
          { kind: "ul", items: [
            "Your agent uses Google data only to do what you, or a teammate allowed to use that agent, ask it to do: for example, add a meeting to your calendar, update a spreadsheet, reply to a review, or upload a video.",
            "To do that, the parts the agent needs are sent to the AI model provider that runs the agent, only to produce that answer.",
            "We don't use Google data for advertising, we don't sell it, and we don't use it to decide credit or lending.",
            "We don't use Google data to develop, improve or train generalized AI or machine-learning models.",
            "We don't transfer Google data to others, except as needed to provide the features you use, for security, to comply with the law, or as part of a merger or acquisition with your consent first.",
            "Our staff don't read your Google data unless you ask us to for specific items (for example, in a support request), it is needed to investigate security issues or abuse, or the law requires it. We may use aggregated, anonymized data for our internal operations.",
          ] },
          { kind: "p", text: "**Where the tokens are kept.** In the Mac app, Google sign-in happens on your Mac: the tokens stay on your Mac, and we never receive them or your Google data. You can instead choose to connect through Agent OS Cloud; then our servers keep the tokens, encrypted, as they do for the cloud. In Agent OS Cloud, the tokens from each connection belong to the agent you connected, and refresh tokens are stored encrypted. A copy of an agent starts with no connections." },
          { kind: "p", text: "Google data may appear in conversations, working files, shared content and activity records, including their archives. The storage and deletion sections below apply to those copies too." },
          { kind: "p", text: "You can disconnect at any time: open the agent, go to Connections and choose Disconnect. This deletes the stored tokens, on your Mac in the Mac app and on our servers in Agent OS Cloud. You can also remove Agent OS's access in your [Google Account permissions](https://myaccount.google.com/permissions)." },
          { kind: "p", text: "Google data must not be sent to an AI account or service that uses it to train or improve generalized models. Connecting your own AI account does not remove this restriction. When an agent runs on a personal ChatGPT plan, Agent OS asks you to confirm that model training is off for that account before you connect a Google account, and doesn't connect it until you do. Keep that setting off while Google is connected, and don't switch an agent with a Google connection to an AI account that trains on conversations." },
          { kind: "quote", text: GOOGLE_LIMITED_USE_EN },
        ],
      },
      {
        id: "youtube",
        heading: "YouTube API Services",
        blocks: [
          { kind: "p", text: "Agent OS uses YouTube API Services. When you connect YouTube, your agent uses them to do what you ask, as described in [Google user data](#google-user-data)." },
          { kind: "p", text: "By using the YouTube features of Agent OS, you agree to the [YouTube Terms of Service](https://www.youtube.com/t/terms). How Google handles your information is described in the [Google Privacy Policy](https://policies.google.com/privacy)." },
          { kind: "p", text: "Your agent reads the YouTube data it needs for your task, such as video details, comments and channel analytics. It is processed on your behalf by the service providers described under [Who we share information with](#sharing), including the AI model provider. Copies may appear in conversations, files and activity records." },
          { kind: "p", text: "You can revoke Agent OS’s access in [Google’s security settings](https://security.google.com/settings/security/permissions), as well as disconnecting YouTube in Agent OS. To request deletion of YouTube data stored in Agent OS Cloud, email {email}. We complete deletion of the requested stored YouTube data within seven calendar days. Deleting data from Agent OS does not delete your videos or other data on YouTube; manage those on YouTube itself." },
          { kind: "p", text: "In the Mac app, the YouTube data your agent reads is kept on your Mac, not by us. The same deadlines apply there, and you can delete it yourself at any time." },
          { kind: "p", text: "YouTube’s rules require deletion of data obtained under a consent within seven calendar days when that consent is revoked through Agent OS or you delete your Agent OS account. Revocation through Google’s security settings requires deletion as soon as possible and within 30 calendar days. Other stored API data generally must be refreshed or deleted within 30 days; certain authorized analytics and statistics may be kept longer with continuing authorization checks. These shorter limits take precedence over our general retention periods. See the [YouTube Developer Policies](https://developers.google.com/youtube/terms/developer-policies) and [Deleting your data](#data-deletion)." },
          { kind: "p", text: "Agent OS does not serve advertising. Content you or your agents embed or open from other services may be served by those services, which may receive information when it loads. Our use of cookies is described under [Cookies](#cookies)." },
        ],
      },
      {
        id: "tiktok",
        heading: "TikTok",
        blocks: [
          { kind: "p", text: "In Agent OS Cloud, you can connect a TikTok account to an agent. You sign in on TikTok’s own screen, which lists what Agent OS asks to do. Once connected, your agent can:" },
          { kind: "ul", items: [
            "**Read your profile:** your display name, username, profile photo, bio and profile link, whether the account is verified, and its follower, following, like and video counts.",
            "**Read your public videos:** their titles, descriptions, links and length, and their view, like, comment and share counts.",
            "**Post a video,** or send it to your TikTok inbox as a draft that you finish in the TikTok app. It posts only what you confirm on the posting screen described below.",
          ] },
          { kind: "p", text: "Before a video is posted, you see it on a posting screen that shows the name of your TikTok account. There you choose who can see the post, whether others may comment, Duet or Stitch, and whether it promotes you, a brand or a product. Nothing is sent to TikTok until you confirm. The posting screen and the choices you make on it are kept on our servers for about a day, then deleted." },
          { kind: "p", text: "Your agent uses TikTok data only to do what you ask, such as posting a video or reporting how your videos perform. We don’t sell TikTok data, use it for advertising or use it to train AI models. The sign-in tokens are stored encrypted on our servers. What the agent reads from TikTok is kept with its conversations and activity records on your agent computer, and is processed for you by the service providers described under [Who we share information with](#sharing), including the AI model provider. The videos you post, and their details, go to TikTok." },
          { kind: "p", text: "TikTok handles what you post under its [Terms of Service](https://www.tiktok.com/legal/terms-of-service) and [Privacy Policy](https://www.tiktok.com/legal/privacy-policy)." },
          { kind: "p", text: "To end the connection, open the agent, go to Connections and disconnect TikTok, or remove Agent OS from the apps allowed on your account in TikTok’s settings. Either way, we delete the stored tokens and what the agent’s TikTok tools saved. Disconnecting in Agent OS also ends Agent OS’s access at TikTok, unless another agent is still connected to the same TikTok account. What the agent wrote using that data, such as a report in a conversation or file, stays until you delete it or ask us to. Deleting data in Agent OS doesn’t delete your posts on TikTok; manage those on TikTok. To ask us to delete TikTok data, email {email}; see [Deleting your data](#data-deletion)." },
        ],
      },
      {
        id: "sharing",
        heading: "Who we share information with",
        blocks: [
          { kind: "p", text: "We don't sell personal information, and we don't give it to third parties without your consent, except in these cases:" },
          { kind: "ul", items: [
            "**Inside your agent computer.** In Agent OS Cloud, members of an agent computer see what is shared with them there. The owner decides who can join.",
            "**People you share an agent with.** They can use the agent as described in [Shared agents](#shared-agents).",
            "**Service providers.** Companies that provide AI processing, hosting, databases, file storage, email delivery, payment processing, error monitoring and web analytics for Agent OS. We send the information needed for their part of the service. Their handling is subject to the applicable service terms and data-protection arrangements; the restrictions in [Google user data](#google-user-data) also apply to that data.",
            "**AI providers and services you connect.** When you or your agents use an AI account or key, or a connected service such as Google, YouTube, TikTok, X, LinkedIn, Slack, Lark or LINE, it receives what is needed for the task, such as a post you approved. In the Mac app, this goes straight from your Mac.",
            "**Public links.** If you or your agent publish a page or file with a public link, anyone with the link can see it.",
            "**When the law allows.** For example, when the law requires it, or to protect someone's life, health or property when it is difficult to get consent.",
            "**Business transfers.** If Funfo Inc. merges, is acquired or transfers the Agent OS business, information may pass to the new owner under this policy. We will tell you before that happens, and we will ask for your consent before any Google user data passes to the new owner.",
          ] },
          { kind: "p", text: "We don't share what you keep in the Mac app, because we don't receive it." },
        ],
      },
      {
        id: "outside-japan",
        heading: "Information handled outside Japan",
        blocks: [
          { kind: "p", text: "Agent OS Cloud, and the AI and connected services involved, may store or process information outside Japan. In the Mac app, what your Mac sends to an AI provider or connected service goes there directly under your own account; we don't transfer it." },
          { kind: "p", text: "Processing locations depend on the hosting, storage and other services involved, including the services you connect. Contact {email} for information about our providers, locations and safeguards. Where Japanese law requires consent or information about a foreign transfer, that must be provided for the relevant transfer; agreeing to this policy is not a substitute. Japan’s [Personal Information Protection Commission](https://www.ppc.go.jp/) publishes information about foreign privacy systems." },
        ],
      },
      {
        id: "retention",
        heading: "How long we keep information",
        blocks: [
          { kind: "ul", items: [
            "**Mac app.** Information in the Mac app stays on your Mac until you delete it. We keep technical information from downloads and updates only as long as we need it to deliver them and keep them secure.",
            "**Active content.** In Agent OS Cloud, conversations, working files and agent memory are generally kept while the agent computer exists, until you delete them or request deletion. Shared content and cloud files can have separate copies and deletion controls.",
            "**Activity archives.** Depending on the agent computer’s data-retention settings, older detailed activity records move from local storage to cloud storage. Moving a record to an archive does not delete it. An agent’s records leave the archives when the agent is deleted; the rest remain until the agent computer is deleted or you request their deletion.",
            "**Database backups.** Deleted database records can remain in routine backups for up to 30 days as those backups expire. Activity archives are separate from these backups.",
            "**After a Cloud subscription ends.** We tell you how long we keep the agent computer’s data before deleting it, so you have time to export it or renew.",
            "**Required records.** We retain records longer where legally required, such as billing records, and explain any applicable exception when handling a deletion request.",
          ] },
          { kind: "p", text: "The shorter deadlines for [YouTube API Services](#youtube) take precedence for that data. Data already sent to an external service is also subject to that service’s retention rules." },
        ],
      },
      {
        id: "data-deletion",
        heading: "Deleting your data",
        blocks: [
          { kind: "p", text: "You can remove content yourself, or contact us for deletion across the places we store it." },
          { kind: "ul", items: [
            "**In the Mac app.** Your data is on your Mac, so you delete it there: delete conversations, files or agents in the app, or delete the app together with its data. We can't delete it for you, because we don't have it. Disconnecting a Google account in the app deletes its tokens from your Mac.",
            "**Disconnect an account.** Open the agent, go to Connections and choose Disconnect to remove the stored connection tokens. Disconnecting does not by itself erase copies already in conversations, files or activity records. For Google and YouTube, also use [Google Account permissions](https://myaccount.google.com/permissions) to revoke access on Google’s side; the special [YouTube deadlines](#youtube) apply. For TikTok, see [TikTok](#tiktok).",
            "**Delete an agent.** In the agent’s settings, choose Delete agent. This deletes the agent together with its conversations, the notes it kept, its files, its run logs and activity records (archived copies included) and its connections. If part of this cannot finish right away, it continues in the background until a check finds nothing left. What the agent shared with others stays: messages in groups and Projects, files saved to Drive, and links it made to files. Contact us to have those removed too.",
            "**Delete a cloud agent computer.** In Agent OS Cloud, the owner can start permanent deletion in Settings → Overview. This deletes the agent computer and its data in our systems and cloud storage, and we check afterwards that its cloud storage is empty. It cannot be undone. Contact us if you need confirmation that it is complete.",
            "**Request deletion, including your Agent OS Cloud account.** Email {email} from the address you sign in with. Tell us whether you want particular content, archived copies or your account deleted. We confirm your identity and authority, handle the request within 30 days, and tell you the outcome and any records that must remain. Requests for stored YouTube data follow the shorter deadlines above.",
          ] },
          { kind: "p", text: "Removing a conversation or file does not automatically erase copies shared in groups, Projects, Drive or external services. Deletion may also be subject to the backup period in [How long we keep information](#retention)." },
          { kind: "p", text: "If content belongs to an organization’s agent computer or includes other people’s records, we may need to coordinate with that organization. This does not remove your rights under applicable law. If you contacted a business’s agent, ask the business first; you can also contact us." },
        ],
      },
      {
        id: "security",
        heading: "How we protect information",
        blocks: [
          { kind: "p", text: "In the Mac app, your information is protected by your Mac. Keep it locked, up to date and backed up. The app runs in its own virtual machine, and keys you save in Keychain are encrypted." },
          { kind: "p", text: "In Agent OS Cloud, we use access controls, encryption and separation between customers to protect information, including:" },
          { kind: "ul", items: [
            "Separate agent computers and local storage for each customer.",
            "Encrypted network connections, and encryption for connection tokens and credentials saved through Keychain.",
            "Account authentication, membership checks and sharing permissions to restrict access to content.",
            "Controls on which agents can use saved credentials. A connected account, browser session or key gives the permitted agent access to that service.",
          ] },
          { kind: "p", text: "These controls do not make the service end-to-end encrypted: Agent OS and the providers involved must process information to carry out your requests. For questions about access and safeguards, including [processing outside Japan](#outside-japan), contact {email}." },
          { kind: "p", text: "No system is perfectly secure. If a breach affects your information, we will notify you and the authorities as required by law." },
        ],
      },
      {
        id: "your-requests",
        heading: "Your requests",
        blocks: [
          { kind: "p", text: "You can ask us to disclose the personal information we hold about you, to correct, add to or delete it, to stop using it or providing it to third parties, and to show records of what we provided to third parties. You can also ask questions or make a complaint." },
          { kind: "p", text: "Email {email}. We will confirm your identity and reply without undue delay, as Japanese law requires. We don't charge for these requests." },
          { kind: "p", text: "You can change much of this yourself in Agent OS: your profile, your connections, your agents and your content. We don't hold what you keep in the Mac app; you can see, change and delete it on your Mac. If you live outside Japan, you may have other rights under local law; write to us and we will help." },
        ],
      },
      {
        id: "cookies",
        heading: "Cookies",
        blocks: [
          { kind: "p", text: "Our website and Agent OS Cloud use a few cookies and similar technologies:" },
          { kind: "ul", items: [
            "**Sign-in.** Keeps you signed in. Agent OS can't work without it.",
            "**Preferences.** Remembers your language and the agent computer you last opened.",
            "**Web analytics.** Counts page visits in aggregate, without cookies, so we can see how the website is used.",
            "**Google Analytics.** Our website's home page uses Google Analytics, through Google Tag Manager, to see how visitors find and use the website. It sets cookies in your browser and sends Google information about your visit, such as the pages you view, the page you came from, your browser and device, and an approximate location from your IP address. Google handles this information under the [Google Privacy Policy](https://policies.google.com/privacy); see [how Google uses information from sites that use its services](https://policies.google.com/technologies/partner-sites). You can block these cookies in your browser, or install the [Google Analytics opt-out browser add-on](https://tools.google.com/dlpage/gaoptout).",
            "**Error monitoring.** When something fails in your browser, an error report with technical details, such as the page and browser, is sent to our error monitoring provider.",
          ] },
          { kind: "p", text: "We don't use advertising cookies. The Mac app keeps its sign-in and preference cookies on your Mac, and doesn't send us analytics or error reports." },
        ],
      },
      {
        id: "children",
        heading: "Children",
        blocks: [
          { kind: "p", text: "Agent OS is for adults and organizations. It is not meant for anyone under 18, and we don't knowingly collect information from children. If you think a child has given us information, contact us and we will delete it." },
        ],
      },
      {
        id: "changes",
        heading: "Changes to this policy",
        blocks: [
          { kind: "p", text: "We may update this policy. We will post the new version here with its effective date. If a change is significant, we will tell you in Agent OS or by email before it takes effect." },
          { kind: "p", text: "This policy is available in English, Japanese and Chinese. If they differ, the Japanese version prevails." },
        ],
      },
      {
        id: "contact",
        heading: "Contact",
        blocks: [
          { kind: "p", text: "For questions, requests or complaints about personal information:" },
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
    title: "プライバシーポリシー",
    description:
      "MacアプリとAgent OS Cloudで、Agent OSがGoogle、YouTube、TikTokのデータを含む個人情報をどのように取得・利用・共有・保護するかを説明します。",
    sections: [
      {
        id: "about",
        heading: "このポリシーについて",
        blocks: [
          { kind: "p", text: "このポリシーでは、Agent OSがどのような情報を取得し、どのように利用するか、また、あなたが選べることを説明します。" },
          { kind: "p", text: "Agent OSには2つの形があります。Agent OS Macアプリは無料で、あなた自身のMacで動きます。Agent OS Cloudは当社の有料サービスで、当社が運用し24時間動き続けるエージェントコンピューターと、エージェントを他の人と共有する機能を提供します。このポリシーは、その両方と、当社のWebサイト、当社が公開するダウンロードに適用されます。あわせて[利用規約](/terms)も適用されます。" },
          { kind: "p", text: "要点：Macアプリに保存したものはあなたのMacにとどまり、当社は受け取りません。Agent OS Cloudに入れたものは、サービスを提供するために当社が保管・処理します。違いは[MacアプリとAgent OS Cloud](#mac-app-and-cloud)で説明します。" },
          { kind: "p", text: "Macアプリはまだ提供を開始していません。提供開始までは、このポリシーのうちAgent OS Cloudと当社のWebサイトに関する部分が適用されます。" },
          { kind: "p", text: "組織がAgent OS Cloudに入れるコンテンツ（顧客からのメッセージを含みます）については、その組織が利用目的とアクセスできる人を決めます。当社は、組織の指示に従ってAgent OSを提供するために処理します。また、当社自身のサービス運営のため、アカウント・請求・セキュリティに関する情報を取り扱います。適用される権利と責任は、情報の内容と適用法令により異なります。" },
        ],
      },
      {
        id: "who-we-are",
        heading: "事業者について",
        blocks: [
          { kind: "p", text: "Agent OSは、日本の会社であるファンフォ株式会社（Funfo Inc.）が提供しています。このポリシーで「当社」とは、ファンフォ株式会社をいいます。" },
          { kind: "ul", items: [
            "**住所：**{address}",
            "**代表者：**{representative}",
            "**お問い合わせ：**{email}",
          ] },
        ],
      },
      {
        id: "mac-app-and-cloud",
        heading: "MacアプリとAgent OS Cloud",
        blocks: [
          { kind: "ul", items: [
            "**Macアプリ。**アプリ全体が、あなたのMac上の小さなLinux仮想マシンで動きます。Webアプリ、そのデータベース、エージェントコンピューターです。会話、ファイル、エージェントの記憶、保存したキー、設定はそこに保存されます。Agent OSのアカウントは不要です。アプリはオープンソースなので、誰でも動作を確認できます。",
            "**Macアプリから当社が受け取るもの。**アプリに保存したものは、Agent OS Cloudに接続するか、サポートのご依頼などであなた自身が送らない限り、何も受け取りません。エージェントが働くとき、MacはAI提供者や接続したサービスと直接通信します。その通信は当社のサーバーを通りません。",
            "**Agent OS Cloud。**当社のサーバーで、あなたのためにエージェントコンピューターを運用します。24時間動き続けるので、Macの電源が切れていてもエージェントは働き続け、エージェントを他の人と共有できます。そのために、以下で説明するとおり、当社があなたのコンテンツを保管・処理します。事業者も個人も契約できます。",
          ] },
          { kind: "p", text: "Macアプリは単独でも、Agent OS Cloudに接続しても使えます。接続すると、クラウドに送られたものはAgent OS Cloudの情報として扱います。以下の各項目で、どちらに当てはまるかを説明します。" },
        ],
      },
      {
        id: "information-we-collect",
        heading: "取り扱う情報と保存場所",
        blocks: [
          { kind: "p", text: "**Macアプリ（あなたのMac上）：**" },
          { kind: "ul", items: [
            "**アプリ内のすべて。**会話、エージェントが扱うファイル、エージェントのメモと記憶、作業の記録、キーチェーン、接続、設定は、あなたのMacにとどまります。当社はこれらを受け取らず、見ることもできません。",
            "**Macから送られるもの。**エージェントが働くとき、Macはタスクに必要なものを、あなたがサインインしたAI提供者や、Google・チャットアプリなどの接続したサービスへ直接送ります。それらのサービスは、あなたのアカウントとそれぞれの規約に基づいて取り扱います。",
            "**ダウンロードとアップデート。**Macアプリをダウンロードしたとき、またはアプリが当社からアップデートや追加機能をダウンロードするとき、当社のサーバーはIPアドレス、アプリのバージョン、日時などの一般的な技術情報を受け取ります。Macアプリは、利用状況の解析データやエラーレポートを当社に送りません。",
          ] },
          { kind: "p", text: "**Agent OS Cloud：**当社は、サービスを提供するためにあなたのコンテンツを保管・処理します。会話、作業用ファイル、エージェントの記憶は、主に当社があなたのために運用する専用のエージェントコンピューターに保存されます。アカウント情報や一部の共有コンテンツは、当社の中央システムに保存されます。タスクに必要な情報は、関係するAI提供者や接続したサービスにも送られます。" },
          { kind: "p", text: "**主にクラウドのエージェントコンピューターに保存する情報：**" },
          { kind: "ul", items: [
            "**会話と成果物。**エージェントとの会話の全文、エージェントが扱うファイル、エージェントのメモと記憶、そしてエージェントが作成した成果物。",
            "**チャネルからのメッセージ。**Slack、Lark、LINE、Microsoft Teams、メール、電話などのチャネルを接続した場合、そのチャネルを通じてエージェントに届くメッセージや通話（チーム外の人からのものを含みます）。",
            "**接続したアカウントのデータ。**Google、YouTube、TikTok、X、LinkedInなど、あなたが接続したアカウントから、タスクのためにエージェントが読み取るデータ。詳しくは[Googleユーザーデータ](#google-user-data)と[TikTok](#tiktok)をご覧ください。",
            "**キーチェーン。**エージェントがサービスにサインインできるよう、あなたが保存したパスワードやAPIキー。暗号化して保存します。",
            "**詳細な作業の記録。**エージェントの仕事を振り返れるよう、エージェントが行ったことの一つひとつの記録。古い記録は圧縮してクラウドストレージに移します。",
          ] },
          { kind: "p", text: "クラウドのエージェントコンピューターはAgent OSの一部として当社が運用し、他のお客様のものとは分離されています。以下で説明するクラウドストレージ、共有コンテンツ、作業記録のアーカイブにもコピーが保存される場合があります。[保存期間](#retention)と[データの削除](#data-deletion)もご覧ください。" },
          { kind: "p", text: "**当社の中央システムやクラウドストレージに保存する情報：**" },
          { kind: "ul", items: [
            "**アカウント情報。**氏名、メールアドレス、プロフィール画像、言語設定、サインインの記録、および利用規約とプライバシーポリシーに同意した版・言語・日時。",
            "**エージェントコンピューターの情報。**各エージェントコンピューターのオーナー、メンバーとその役割、設定、プラン。",
            "**作業内容の表示にアプリが必要とするもの。**エージェントの一覧とその設定・共有先、会話のタイトル、タスクとそのスケジュール、グループやプロジェクト・タスクのディスカッションのメッセージ、承認待ちの依頼とその操作のプレビュー、通知。",
            "**配信中のメッセージ。**チャネル、グループ、タスクからエージェントに送られたメッセージは、エージェントコンピューターに届く途中で当社のシステムを通ります。",
            "**クラウドストレージのファイル。**あなたやエージェントがドライブに保存したファイル、リンクで共有したページやファイル。",
            "**接続。**どのアカウントやチャネルがどのエージェントに接続されているか、およびエージェントがそれを使うためのトークン（GoogleやAIアカウントのサインインなど）。トークンは暗号化して保存します。",
            "**利用量と要約。**実行回数、AIモデルの利用量、ストレージなどの利用量（他の人と共有したエージェントの利用を含みます）と、エージェントが行ったことの要約の記録。",
            "**請求情報。**プランを購入した場合：支払者の氏名、組織、請求先住所とメールアドレス、プラン、請求書、支払状況。カード情報は決済代行事業者が取り扱い、当社はカード番号の全体を保存しません。",
            "**技術情報。**IPアドレス、ブラウザーと端末の種類、閲覧したページ、エラーレポート。WebサイトとAgent OS Cloudを正常かつ安全に動かすために利用します。",
          ] },
          { kind: "p", text: "**お問い合わせいただいたとき：**メールやサポートのご依頼など、あなたが送った内容と、添付したもの。" },
          { kind: "p", text: "当社は、健康に関する情報などの要配慮個人情報の提供を求めません。業務上必要な場合を除き、Agent OSに入力しないでください。" },
        ],
      },
      {
        id: "how-agents-work",
        heading: "エージェントによる情報の扱い",
        blocks: [
          { kind: "ul", items: [
            "Macアプリでは、エージェントはあなたのMac上のエージェントコンピューターで動きます。Agent OS Cloudでは、各お客様のエージェントは、そのお客様専用のエージェントコンピューターで動きます。独自のストレージを持つ、独立したクラウド上のコンピューターです。他のお客様のエージェントはアクセスできません。",
            "エージェントにメッセージを送ると、エージェントは会話の内容と、ファイル・接続したアカウント・ツールから必要な情報をAIモデル提供者に送ります。AIモデル提供者が回答を返します。エージェントはこの仕組みで読み、書き、行動します。",
            "当社は、あなたのコンテンツを汎用的なAIモデルの学習に使いません。AI提供者は、利用するアカウントの規約とデータ設定に従って送信された情報を処理します。[AIアカウントとキー](#ai-accounts)をご覧ください。Googleデータを扱う場合は、[Googleユーザーデータ](#google-user-data)の制限が引き続き適用されます。",
            "エージェントは、あなたが接続したアカウントを通じて、あなたが許可した範囲でのみ行動します。投稿やメッセージを送る前に、あなたの承認を求めるエージェントもあります。",
            "エージェントは、仕事を覚えて続けられるよう、エージェントコンピューター上にメモを残します。",
          ] },
        ],
      },
      {
        id: "ai-accounts",
        heading: "AIアカウントとキー",
        blocks: [
          { kind: "ul", items: [
            "エージェントが読み、書き、行動するにはAIモデルが必要です。どれを使うかはあなたが選びます。ChatGPTのプランなどご自身のAIアカウントでサインインするか、AI提供者から取得したご自身のAPIキーを保存します。",
            "エージェントは、あなたのアカウントでその提供者に直接リクエストを送ります。MacアプリではMacから、Agent OS Cloudではクラウドのエージェントコンピューターから送ります。提供者は自社の規約とプライバシーポリシーに従って取り扱います。提供者がそれを保存したり、モデルの改善に使ったりできるかは、あなたのアカウントのデータ設定で決まります。個人情報、機密情報、Googleデータを送る前に、その設定をご確認ください。",
            "個人向けのAIプランは、サインインした本人にだけ応答します。あなたの個人プランで動くエージェントはあなただけのために働き、他の人と共有されることはありません。",
            "他の人と共有するエージェントはAPIキーで動き、誰かの個人プランで動くことはありません。[共有エージェント](#shared-agents)をご覧ください。",
            "Macアプリでは、AIアカウントのサインインやキーはあなたのMacにとどまります。Agent OS Cloudでは、当社が暗号化して保存し、あなたが選んだエージェントにだけ使います。",
          ] },
        ],
      },
      {
        id: "shared-agents",
        heading: "共有エージェント",
        blocks: [
          { kind: "p", text: "Agent OS Cloudでは、エージェントのオーナーが、共有するかどうかと共有先を決めます。オーナーはいつでも共有をやめられます。エージェントを共有すると：" },
          { kind: "ul", items: [
            "共有された人は、そのエージェントと話し、タスクを依頼できます。送った内容と、エージェントがその人のために行った作業は、エージェントが動くエージェントコンピューターに保存されます。",
            "エージェントは、オーナーが設定した指示、接続したアカウント、ツールを使って、利用する全員のために働きます。各人についてのメモは人ごとに分けて保存しますが、あなたが渡したファイルや情報は、他の人のために働くときにも使われる場合があります。機密情報を渡す前に、そのエージェントを誰が使うかを考えてください。",
            "エージェントはAPIキーで動くため、送った内容はそのキーのAI提供者に、キーの保有者のアカウントで送られます。",
            "他の人による利用は、オーナーの利用量と請求に含まれるため、オーナーの利用記録に表示されます。",
          ] },
        ],
      },
      {
        id: "how-we-use",
        heading: "利用目的",
        blocks: [
          { kind: "p", text: "当社は、個人情報を次の目的で利用します。" },
          { kind: "ul", items: [
            "Agent OS Cloudを提供するため：エージェントコンピューターとエージェントを動かし、あなたとエージェントの依頼を実行するため",
            "Macアプリとそのアップデートを届け、ダウンロードの安全を守るため",
            "Agent OS Cloudのアカウントを作成し、サインインできるようにするため",
            "Agent OSの安全を守るため：不正利用、詐欺、セキュリティ上の脅威を見つけて防ぐため",
            "不具合を直し、Agent OSを改善するため",
            "お問い合わせやサポートのご依頼に対応するため",
            "重要な変更、新機能、サービスに関するお知らせを届けるため",
            "Agent OS Cloudの料金（共有したエージェントの利用分を含みます）を、あなたまたはあなたの組織に請求するため",
            "法令上の義務を果たすため",
          ] },
          { kind: "p", text: "当社は個人情報を販売しません。あなたのコンテンツを広告に使うことも、汎用的なAIモデルの学習に使うこともありません。Macアプリ内のコンテンツはあなたのMacにとどまり、当社がこれらの目的に使うことはありません。新しい目的で個人情報を利用する場合は、事前にお知らせし、法令で必要な場合は同意をいただきます。" },
        ],
      },
      {
        id: "google-user-data",
        heading: "Googleユーザーデータ",
        blocks: [
          { kind: "p", text: "MacアプリでもAgent OS Cloudでも、エージェントにGoogleアカウントを接続できます。接続のたびにGoogle自身の画面で許可を求め、その画面に対象の範囲が表示されます。Agent OSは2つのGoogleアプリでサインインします。Google カレンダー & ドキュメント、YouTube、Googleビジネスプロフィールが使うAgent OSアプリと、組織のGoogle Workspace管理者が自組織のユーザーに許可する、Google Workspace接続用の別のアプリです。Google広告とGoogleアナリティクス・Search Consoleは、代わりに、あなたのチームが自身のGoogle Cloudプロジェクトで作るGoogleアプリでサインインします。" },
          { kind: "p", text: "**Google カレンダー & ドキュメント**は、次の権限を求めます。それぞれで、エージェントが読み取り・変更できるものは次のとおりです。" },
          { kind: "ul", items: [
            "**Googleカレンダー：**アクセスできるカレンダーの予定の閲覧、作成、変更、削除、およびそのカレンダーと共有設定の管理。",
            "**Googleドキュメント：**ドキュメントの閲覧、作成、編集、削除。",
            "**Googleスプレッドシート：**スプレッドシートの閲覧、作成、編集、削除。",
            "**Googleスライド：**プレゼンテーションの閲覧、作成、編集、削除。",
            "**Google ToDoリスト：**タスクとリストの閲覧、作成、変更、整理、削除。",
            "**Googleコンタクト：**連絡先の閲覧、作成、変更、削除。",
            "**Googleフォーム：**フォームの閲覧、作成、変更、削除、およびフォームに送信された回答の閲覧。",
            "**Googleドライブ（Agent OSで使うファイルのみ）：**エージェントが作成したファイル、またはあなたがAgent OSで開いたファイルだけの閲覧、変更、削除。たとえば、エージェントが作ったドキュメントの共有や書き出しに使います。ドライブのそれ以外のファイルを閲覧・一覧表示・検索することはできません。",
            "**Googleアカウント：**接続したアカウントを表示するための、メールアドレスと基本的なアカウント情報。",
          ] },
          { kind: "p", text: "既存のドキュメント、スプレッドシート、プレゼンテーション、フォームは、あなたがリンクを渡したとき、またはエージェント自身が作ったときに開きます。ドライブでファイルを検索することはなく、Gmailを読むこともできません。" },
          { kind: "p", text: "**その他のGoogle接続：**" },
          { kind: "ul", items: [
            "**Google Workspace：**組織向けの別の接続です。Gmail（メールの閲覧、検索、下書き、送信、整理）、Googleドライブ（すべてのファイルの検索、閲覧、作成、編集、整理）、および上記のカレンダー、ドキュメント、スプレッドシート、スライド、ToDoリスト、コンタクト、フォーム（フォームの回答の閲覧を除きます）。",
            "**Googleビジネスプロフィール：**ビジネスの拠点とその情報、そのクチコミ。エージェントはクチコミへの返信を投稿・更新できます。",
            "**YouTube：**動画のアップロードと詳細の編集、コメントの閲覧・返信・管理、チャンネルのアナリティクスの閲覧。詳しくは[YouTube APIサービス](#youtube)をご覧ください。",
            "**Google広告：**広告アカウント、そのキャンペーン、キーワード、予算、成果のレポート、Googleの最適化案。エージェントはこれらを閲覧し、あなたがチャットで確認した変更（一時停止と再開、予算、手動入札、キーワードと除外キーワードの追加、Googleの最適化案の適用と却下）だけを行います。キャンペーンを作成したり、何かを削除したりはしません。",
            "**GoogleアナリティクスとSearch Console：**Googleアナリティクスのアカウントとプロパティ、その設定とレポート（リアルタイムのレポートを含みます）、Search Consoleのサイト、そのGoogle検索でのパフォーマンス、ページがインデックスされているかどうか、サイトマップ。エージェントは閲覧のみを行い、どちらも変更しません。",
          ] },
          { kind: "p", text: "Googleユーザーデータの利用について：" },
          { kind: "ul", items: [
            "エージェントは、あなた、またはそのエージェントの利用を許可されたチームメンバーが依頼したことを行うためにのみ、Googleのデータを使います。たとえば、カレンダーへの会議の追加、スプレッドシートの更新、クチコミへの返信、動画のアップロードなどです。",
            "そのために、エージェントが必要とする部分だけが、エージェントを動かすAIモデル提供者に送られます。目的はその回答を作ることに限られます。",
            "Googleのデータを広告に使わず、販売せず、与信や融資の判断にも使いません。",
            "Googleのデータを、汎用的なAIや機械学習モデルの開発・改善・学習に使いません。",
            "ご利用の機能の提供に必要な場合、セキュリティのため、法令を守るため、または事前にあなたの同意を得た上での合併・買収の場合を除き、Googleのデータを第三者に移転しません。",
            "あなたが特定のデータについて依頼した場合（サポートのご依頼など）、セキュリティ上の問題や不正利用の調査に必要な場合、法令で求められる場合を除き、当社のスタッフがGoogleのデータを読むことはありません。社内の運営のために、集計・匿名化したデータを使うことがあります。",
          ] },
          { kind: "p", text: "**トークンの保存場所。**Macアプリでは、GoogleへのサインインはあなたのMac上で行われます。トークンはMacにとどまり、当社はトークンもGoogleデータも受け取りません。代わりにAgent OS Cloud経由で接続することも選べます。その場合は、クラウドと同じく、当社のサーバーがトークンを暗号化して保存します。Agent OS Cloudでは、各接続のトークンは接続先のエージェントに紐づきます。更新トークンは暗号化して保存し、コピーしたエージェントには接続を引き継ぎません。" },
          { kind: "p", text: "Googleデータは、会話、作業用ファイル、共有コンテンツ、作業記録やそのアーカイブに含まれる場合があります。これらのコピーにも、以下の保存・削除に関する説明が適用されます。" },
          { kind: "p", text: "接続はいつでも解除できます。エージェントを開き、「接続」から「切断」を選んでください。保存されたトークンが、MacアプリではMacから、Agent OS Cloudでは当社のサーバーから削除されます。[Googleアカウントの権限設定](https://myaccount.google.com/permissions)から、Agent OSのアクセスを削除することもできます。" },
          { kind: "p", text: "Googleのデータを、汎用モデルの学習や改善に利用するAIアカウントやサービスへ送ってはいけません。ご自身のAIアカウントを接続しても、この制限はなくなりません。エージェントが個人のChatGPTプランで動く場合、Agent OSはGoogleアカウントを接続する前に、そのアカウントのモデル学習がオフになっていることの確認を求め、確認されるまで接続しません。Googleを接続している間はその設定をオフのままにし、Googleを接続したエージェントを、会話を学習に使うAIアカウントに切り替えないでください。" },
          { kind: "quote", text: "Agent OSによるGoogle APIから受け取った情報の利用、および他のアプリへの転送は、限定使用の要件を含め、[Google API サービスのユーザーデータに関するポリシー](https://developers.google.com/terms/api-services-user-data-policy)に従います。" },
          { kind: "quote", text: GOOGLE_LIMITED_USE_EN, lang: "en" },
        ],
      },
      {
        id: "youtube",
        heading: "YouTube APIサービス",
        blocks: [
          { kind: "p", text: "Agent OSは、YouTube APIサービスを利用しています。YouTubeを接続すると、エージェントは[Googleユーザーデータ](#google-user-data)で説明したとおり、あなたの依頼を行うためにこれを使います。" },
          { kind: "p", text: "Agent OSのYouTube機能を利用することで、あなたは[YouTube利用規約](https://www.youtube.com/t/terms)に同意したものとみなされます。Googleによる情報の扱いは、[Googleプライバシーポリシー](https://policies.google.com/privacy)で説明されています。" },
          { kind: "p", text: "エージェントは、動画の詳細、コメント、チャンネルのアナリティクスなど、タスクに必要なYouTubeデータを読み取ります。[第三者への提供](#sharing)に記載した業務委託先（AIモデル提供者を含みます）が、あなたのために処理します。会話、ファイル、作業記録にコピーが残る場合があります。" },
          { kind: "p", text: "Agent OSでYouTubeの接続を解除するほか、[Googleのセキュリティ設定](https://security.google.com/settings/security/permissions)からアクセス権を取り消せます。Agent OS Cloudに保存されたYouTubeデータの削除は、{email}までご依頼ください。依頼された保存済みYouTubeデータの削除を7暦日以内に完了します。Agent OSからデータを削除しても、YouTube上の動画などは削除されません。それらはYouTubeで管理してください。" },
          { kind: "p", text: "Macアプリでは、エージェントが読み取ったYouTubeデータは、当社ではなくあなたのMacに保存されます。そこでも同じ期限が適用され、いつでもご自身で削除できます。" },
          { kind: "p", text: "YouTubeのルールでは、Agent OSで同意を撤回した場合やAgent OSのアカウントを削除した場合、その同意に基づいて取得したデータを7暦日以内に削除する必要があります。Googleのセキュリティ設定で撤回した場合は、できるだけ速やかに、遅くとも30暦日以内に削除する必要があります。その他の保存されたAPIデータは、原則30日以内に更新または削除する必要があります。一部の認可済みアナリティクスや統計は、継続して認可を確認する条件でより長く保存できます。これらの短い期限は、当社の一般的な保存期間に優先します。[YouTube Developer Policies](https://developers.google.com/youtube/terms/developer-policies)と[データの削除](#data-deletion)もご覧ください。" },
          { kind: "p", text: "Agent OSは広告を配信しません。あなたやエージェントが他のサービスから埋め込んだり開いたりするコンテンツは、そのサービスから配信され、読み込み時に情報が送られる場合があります。Cookieの利用は[Cookie](#cookies)で説明しています。" },
        ],
      },
      {
        id: "tiktok",
        heading: "TikTok",
        blocks: [
          { kind: "p", text: "Agent OS Cloudでは、エージェントにTikTokアカウントを接続できます。サインインはTikTok自身の画面で行い、その画面にAgent OSが求める権限が表示されます。接続すると、エージェントは次のことができます。" },
          { kind: "ul", items: [
            "**プロフィールの閲覧：**表示名、ユーザー名、プロフィール写真、自己紹介とプロフィールのリンク、認証済みアカウントかどうか、フォロワー数・フォロー数・いいね数・動画数。",
            "**公開動画の閲覧：**タイトル、説明、リンク、長さと、再生数・いいね数・コメント数・シェア数。",
            "**動画の投稿：**または、TikTokアプリで仕上げる下書きとして、TikTokの受信箱に送ること。投稿するのは、次に説明する投稿画面であなたが確認したものだけです。",
          ] },
          { kind: "p", text: "動画を投稿する前に、あなたのTikTokアカウント名が表示された投稿画面でその動画を確認します。そこで、投稿の公開範囲、コメント・デュエット・Stitchを許可するかどうか、あなた自身やブランド、商品を宣伝する投稿かどうかを選びます。あなたが確認するまで、TikTokには何も送信されません。投稿画面とそこでの選択は、当社のサーバーに約1日保存された後、削除されます。" },
          { kind: "p", text: "エージェントは、動画の投稿や動画の成果の報告など、あなたが依頼したことを行うためにだけTikTokのデータを使います。当社はTikTokのデータを販売せず、広告に使わず、AIモデルの学習にも使いません。サインインのトークンは、暗号化して当社のサーバーに保存します。エージェントがTikTokから読み取ったデータは、会話や作業記録とともにあなたのエージェントコンピューターに保存され、[第三者への提供](#sharing)に記載した業務委託先（AIモデル提供者を含みます）が、あなたのために処理します。投稿する動画とその詳細はTikTokに送られます。" },
          { kind: "p", text: "あなたが投稿したものは、TikTokの[利用規約](https://www.tiktok.com/legal/terms-of-service)と[プライバシーポリシー](https://www.tiktok.com/legal/privacy-policy)に従って扱われます。" },
          { kind: "p", text: "接続を終えるには、エージェントを開き、「接続」からTikTokを切断するか、TikTokの設定で、あなたのアカウントに許可しているアプリからAgent OSを削除してください。どちらの場合も、当社は保存されたトークンと、エージェントのTikTokツールが保存したデータを削除します。Agent OSで切断すると、同じTikTokアカウントに接続している別のエージェントがない限り、TikTok側のAgent OSのアクセスも終了します。エージェントがそのデータをもとに書いたもの（会話やファイル内のレポートなど）は、あなたが削除するか、当社に依頼するまで残ります。Agent OSでデータを削除しても、TikTok上の投稿は削除されません。それらはTikTokで管理してください。TikTokのデータの削除は、{email}までご依頼ください。[データの削除](#data-deletion)もご覧ください。" },
        ],
      },
      {
        id: "sharing",
        heading: "第三者への提供",
        blocks: [
          { kind: "p", text: "当社は個人情報を販売しません。また、次の場合を除き、あなたの同意なく第三者に提供しません。" },
          { kind: "ul", items: [
            "**エージェントコンピューター内での共有。**Agent OS Cloudでは、エージェントコンピューターのメンバーは、そこで自分に共有されたものを見られます。誰が参加できるかはオーナーが決めます。",
            "**エージェントを共有した相手。**[共有エージェント](#shared-agents)で説明したとおり、そのエージェントを使えます。",
            "**業務委託先。**Agent OSのAI処理、ホスティング、データベース、ファイルストレージ、メール配信、決済処理、エラー監視、Web解析を担う事業者です。その役割に必要な情報を送ります。取り扱いには該当するサービス規約やデータ保護の取り決めが適用され、Googleデータには[Googleユーザーデータ](#google-user-data)の制限も適用されます。",
            "**AI提供者とあなたが接続したサービス。**あなたやエージェントがAIアカウントやキー、またはGoogle、YouTube、TikTok、X、LinkedIn、Slack、Lark、LINEなどの接続したサービスを使うとき、あなたが承認した投稿など、タスクに必要なものがそのサービスに送られます。Macアプリでは、Macから直接送られます。",
            "**公開リンク。**あなたやエージェントがページやファイルを公開リンクで公開した場合、リンクを知っている人は誰でも見られます。",
            "**法令で認められる場合。**たとえば法令に基づく場合や、人の生命・身体・財産の保護のために必要で、同意を得ることが難しい場合です。",
            "**事業の承継。**当社が合併・買収され、またはAgent OSの事業を譲渡する場合、情報はこのポリシーのもとで新しい事業者に引き継がれることがあります。その前にお知らせします。Googleユーザーデータを引き継ぐ場合は、事前にあなたの同意をいただきます。",
          ] },
          { kind: "p", text: "Macアプリに保存したものは当社が受け取らないため、当社が第三者に提供することはありません。" },
        ],
      },
      {
        id: "outside-japan",
        heading: "外国にある第三者への提供",
        blocks: [
          { kind: "p", text: "Agent OS Cloud、および関係するAI提供者・接続先サービスは、日本国外で情報を保存・処理する場合があります。Macアプリでは、MacがAI提供者や接続先サービスに送るものは、あなた自身のアカウントで直接送られ、当社が提供するものではありません。" },
          { kind: "p", text: "処理場所は、ホスティング、ストレージ、接続先など関係するサービスによって異なります。委託先、処理場所、保護措置については{email}までお問い合わせください。外国への提供について日本法が同意取得や情報提供を求める場合は、対象となる提供についてそれを行う必要があり、このポリシーへの同意だけで代わりになるものではありません。各国の個人情報保護制度は[個人情報保護委員会](https://www.ppc.go.jp/)が情報を公表しています。" },
        ],
      },
      {
        id: "retention",
        heading: "保存期間",
        blocks: [
          { kind: "ul", items: [
            "**Macアプリ。**Macアプリ内の情報は、あなたが削除するまでMacに残ります。ダウンロードとアップデートの技術情報は、それらを届け、安全を守るために必要な間だけ保存します。",
            "**利用中のコンテンツ。**Agent OS Cloudでは、会話、作業用ファイル、エージェントの記憶は、通常、エージェントコンピューターが存在する間、あなたが削除するか削除を依頼するまで保存します。共有コンテンツやクラウド上のファイルには、別のコピーや削除方法がある場合があります。",
            "**作業記録のアーカイブ。**エージェントコンピューターのデータ保持設定に応じて、古い詳細な作業記録をローカルストレージからクラウドストレージへ移します。アーカイブへの移動は削除ではありません。エージェントを削除すると、そのエージェントの記録はアーカイブからも削除されます。それ以外は、エージェントコンピューターを削除するか、削除を依頼するまで残ります。",
            "**データベースのバックアップ。**削除したデータベースの記録は、通常のバックアップが期限切れになるまで、最長30日間残る場合があります。作業記録のアーカイブは、このバックアップとは別のものです。",
            "**Agent OS Cloudの契約終了後。**エージェントコンピューターのデータを削除するまでの保存期間をお知らせし、書き出しや再契約のための時間を設けます。",
            "**法令で必要な記録。**請求の記録など、法令で保存が必要な情報は、より長く保存します。削除依頼に対応するとき、該当する例外を説明します。",
          ] },
          { kind: "p", text: "[YouTube API Services](#youtube)のデータには、そこで説明する短い期限が優先します。外部サービスにすでに送ったデータには、そのサービスの保存ルールも適用されます。" },
        ],
      },
      {
        id: "data-deletion",
        heading: "データの削除",
        blocks: [
          { kind: "p", text: "ご自身でコンテンツを削除することも、保存先をまたいだ削除を当社に依頼することもできます。" },
          { kind: "ul", items: [
            "**Macアプリ。**データはあなたのMacにあるため、Mac上で削除します。アプリで会話、ファイル、エージェントを削除するか、アプリをそのデータごと削除してください。当社はそのデータを持っていないため、代わりに削除することはできません。アプリでGoogleアカウントの接続を解除すると、Mac上のトークンが削除されます。",
            "**アカウントの接続を解除する。**エージェントを開き、「接続」から「切断」を選ぶと、保存された接続トークンが削除されます。接続解除だけでは、会話・ファイル・作業記録に残るコピーは消えません。GoogleとYouTubeは、[Googleアカウントの権限設定](https://myaccount.google.com/permissions)でもGoogle側の権限を取り消してください。[YouTube固有の期限](#youtube)が適用されます。TikTokについては[TikTok](#tiktok)をご覧ください。",
            "**エージェントを削除する。**設定の「エージェントを削除」を選ぶと、エージェントとともに、その会話、エージェントが残したメモ、ファイル、実行ログ、作業記録（アーカイブ済みのコピーを含みます）、接続を削除します。すぐに完了できない部分は、確認で何も残っていない状態になるまでバックグラウンドで続けます。エージェントが他の人と共有したものは残ります。グループやプロジェクトのメッセージ、Driveに保存したファイル、ファイルへのリンクです。これらの削除もご希望の場合は当社にご連絡ください。",
            "**クラウドのエージェントコンピューターを削除する。**Agent OS Cloudでは、オーナーは「設定」→「概要」から完全削除を開始できます。エージェントコンピューターと、当社のシステムおよびクラウドストレージにあるそのデータを削除し、その後クラウドストレージが空になったことを確認します。元に戻せません。完了の確認が必要な場合はご連絡ください。",
            "**Agent OS Cloudのアカウントを含む削除を依頼する。**サインインに使うメールアドレスから{email}まで、特定のコンテンツ・アーカイブのコピー・アカウントのどれを削除したいかお知らせください。ご本人と権限を確認し、30日以内に対応して、結果と保存が必要な記録をお知らせします。保存されたYouTubeデータには、上記の短い期限が適用されます。",
          ] },
          { kind: "p", text: "会話やファイルを削除しても、グループ、プロジェクト、Drive、外部サービスに共有されたコピーが自動的に消えるわけではありません。[保存期間](#retention)に記載したバックアップの期間も適用される場合があります。" },
          { kind: "p", text: "組織のエージェントコンピューターにあるコンテンツや他の人の記録については、その組織との調整が必要な場合があります。適用法令に基づくあなたの権利を制限するものではありません。事業者のエージェントに連絡した場合は、まずその事業者にお問い合わせください。当社へのご相談も可能です。" },
        ],
      },
      {
        id: "security",
        heading: "安全管理措置",
        blocks: [
          { kind: "p", text: "Macアプリでは、情報はあなたのMacによって守られます。Macをロックし、最新の状態に保ち、バックアップを取ってください。アプリは独立した仮想マシンで動き、キーチェーンに保存したキーは暗号化されます。" },
          { kind: "p", text: "Agent OS Cloudでは、当社は、アクセス制御、暗号化、お客様ごとの分離により情報を保護しています。主な措置は次のとおりです。" },
          { kind: "ul", items: [
            "お客様ごとに分離したエージェントコンピューターとローカルストレージ。",
            "通信の暗号化、および接続トークンとKeychainを通じて保存する認証情報の暗号化。",
            "認証、メンバー確認、共有権限によるコンテンツへのアクセス制限。",
            "保存された認証情報を利用できるエージェントの制御。接続したアカウント、ブラウザーのセッション、キーは、許可されたエージェントにそのサービスへのアクセスを与えます。",
          ] },
          { kind: "p", text: "これらはエンドツーエンド暗号化を意味しません。依頼を実行するため、Agent OSや関係する提供者が情報を処理する必要があります。[国外での処理](#outside-japan)を含むアクセスや保護措置のご質問は、{email}までお寄せください。" },
          { kind: "p", text: "完全に安全なシステムはありません。漏えいなどがあなたの情報に影響する場合は、法令に従い、あなたと関係当局に通知します。" },
        ],
      },
      {
        id: "your-requests",
        heading: "開示等の請求",
        blocks: [
          { kind: "p", text: "当社が保有するあなたの個人情報について、開示、訂正・追加・削除、利用の停止・消去、第三者への提供の停止、第三者提供の記録の開示を請求できます。ご質問や苦情も受け付けています。" },
          { kind: "p", text: "{email}までご連絡ください。ご本人であることを確認した上で、個人情報保護法に従い、遅滞なく対応します。これらの請求に手数料はかかりません。" },
          { kind: "p", text: "プロフィール、接続、エージェント、コンテンツの多くは、Agent OS上でご自身で変更できます。Macアプリに保存したものは当社が保有していないため、Mac上でご自身で確認・変更・削除できます。日本国外にお住まいの場合、現地の法令に基づく別の権利があることもあります。当社までご連絡ください。" },
        ],
      },
      {
        id: "cookies",
        heading: "Cookie",
        blocks: [
          { kind: "p", text: "当社のWebサイトとAgent OS Cloudは、少数のCookieと類似の技術を使っています。" },
          { kind: "ul", items: [
            "**サインイン。**サインインした状態を保ちます。これがないとAgent OSは動きません。",
            "**設定。**言語と、最後に開いたエージェントコンピューターを記憶します。",
            "**Web解析。**Webサイトの使われ方を知るため、Cookieを使わずにページの閲覧数を集計します。",
            "**Googleアナリティクス。**当社Webサイトのトップページは、訪問者がWebサイトをどのように見つけ、使っているかを知るため、Googleタグマネージャーを通じてGoogleアナリティクスを使っています。GoogleアナリティクスはブラウザーにCookieを保存し、閲覧したページ、直前に見ていたページ、ブラウザーと端末、IPアドレスから推定したおおよその地域など、訪問に関する情報をGoogleに送ります。Googleはこの情報を[Googleプライバシーポリシー](https://policies.google.com/privacy)に従って取り扱います。[Google のサービスを使用するサイトやアプリから収集した情報の Google による使用](https://policies.google.com/technologies/partner-sites)もご覧ください。このCookieはブラウザーの設定で拒否できるほか、[Googleアナリティクス オプトアウト アドオン](https://tools.google.com/dlpage/gaoptout)でも止められます。",
            "**エラー監視。**ブラウザーで問題が起きたとき、ページやブラウザーなどの技術的な情報を含むエラーレポートを、エラー監視の委託先に送ります。",
          ] },
          { kind: "p", text: "広告用のCookieは使いません。Macアプリは、サインインと設定のCookieをMac上に保存し、解析データやエラーレポートを当社に送りません。" },
        ],
      },
      {
        id: "children",
        heading: "お子様の情報",
        blocks: [
          { kind: "p", text: "Agent OSは、成人と組織のためのサービスです。18歳未満の方の利用は想定しておらず、お子様の情報を意図して取得することはありません。お子様が情報を提供したと思われる場合はご連絡ください。削除します。" },
        ],
      },
      {
        id: "changes",
        heading: "このポリシーの変更",
        blocks: [
          { kind: "p", text: "当社はこのポリシーを改定することがあります。改定後のポリシーは施行日とともにこのページに掲載します。重要な変更は、施行前にAgent OS上またはメールでお知らせします。" },
          { kind: "p", text: "このポリシーは日本語、英語、中国語で提供しています。内容に相違がある場合は、日本語版が優先します。" },
        ],
      },
      {
        id: "contact",
        heading: "お問い合わせ窓口",
        blocks: [
          { kind: "p", text: "個人情報に関するご質問、ご請求、苦情は、次の窓口までご連絡ください。" },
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
    title: "隐私政策",
    description:
      "说明 Agent OS 在 Mac 应用和 Agent OS Cloud 中如何收集、使用、共享和保护个人信息，包括来自 Google、YouTube 和 TikTok 的数据。",
    sections: [
      {
        id: "about",
        heading: "关于本政策",
        blocks: [
          { kind: "p", text: "本政策说明 Agent OS 收集哪些信息、如何使用这些信息，以及你可以做出的选择。" },
          { kind: "p", text: "Agent OS 有两种形式。Agent OS Mac 应用免费，运行在你自己的 Mac 上。Agent OS Cloud 是我们的付费服务：一台由我们为你运行、全天 24 小时在线的智能体电脑，以及与他人共享智能体的功能。本政策适用于这两者、我们的网站以及我们发布的下载内容。我们的[服务条款](/terms)同样适用。" },
          { kind: "p", text: "简而言之：你保存在 Mac 应用中的内容留在你的 Mac 上，我们不会收到。你放入 Agent OS Cloud 的内容，由我们保存和处理以提供服务。两者的区别见 [Mac 应用与 Agent OS Cloud](#mac-app-and-cloud)。" },
          { kind: "p", text: "Mac 应用尚未推出。在推出之前，本政策中只有关于 Agent OS Cloud 和我们网站的部分适用于你。" },
          { kind: "p", text: "对于组织放入 Agent OS Cloud 的内容（包括其客户发来的消息），由该组织决定使用目的和访问权限。我们按照组织的指示处理这些内容，以提供 Agent OS 服务。我们也为自身的服务运营处理账号、账单和安全信息。具体权利和责任取决于数据及适用法律。" },
        ],
      },
      {
        id: "who-we-are",
        heading: "我们是谁",
        blocks: [
          { kind: "p", text: "Agent OS 由日本公司 Funfo Inc.（ファンフォ株式会社）提供。本政策中的“我们”指 Funfo Inc.。" },
          { kind: "ul", items: [
            "**地址：**{address}",
            "**代表人：**{representative}",
            "**联系方式：**{email}",
          ] },
        ],
      },
      {
        id: "mac-app-and-cloud",
        heading: "Mac 应用与 Agent OS Cloud",
        blocks: [
          { kind: "ul", items: [
            "**Mac 应用。**整个应用都在你 Mac 上的一台小型 Linux 虚拟机中运行：网页应用、它的数据库和智能体电脑。你的对话、文件、智能体记忆、保存的密钥和设置都保存在那里。你不需要 Agent OS 账号。该应用是开源的，任何人都可以查看它做了什么。",
            "**我们从 Mac 应用收到什么。**你保存在其中的任何内容我们都不会收到，除非你将它连接到 Agent OS Cloud，或者自己发给我们，例如在支持请求中。智能体工作时，你的 Mac 直接与 AI 提供商和你连接的服务通信，这些通信不经过我们的服务器。",
            "**Agent OS Cloud。**我们在自己的服务器上为你运行一台智能体电脑。它全天 24 小时在线，所以你的 Mac 关机时智能体也能继续工作，你还可以与他人共享智能体。为此，我们会按下文所述保存和处理你的内容。企业和个人都可以订阅。",
          ] },
          { kind: "p", text: "你可以单独使用 Mac 应用，也可以将它连接到 Agent OS Cloud。连接后，发送到云端的内容按 Agent OS Cloud 的信息处理。下文各节会说明哪些内容适用于哪种情况。" },
        ],
      },
      {
        id: "information-we-collect",
        heading: "我们处理的信息及其保存位置",
        blocks: [
          { kind: "p", text: "**Mac 应用中（在你的 Mac 上）：**" },
          { kind: "ul", items: [
            "**应用中的一切。**对话、智能体处理的文件、它们的笔记和记忆、活动记录、钥匙串条目、连接和设置都留在你的 Mac 上。我们不会收到，也无法查看。",
            "**你的 Mac 发出的内容。**智能体工作时，你的 Mac 会把任务所需的内容直接发送给你登录的 AI 提供商，以及你连接的服务（例如 Google 或聊天应用）。它们按照你的账号和各自的条款处理这些内容。",
            "**下载和更新。**当你下载 Mac 应用，或应用从我们这里下载更新或附加功能时，我们的服务器会收到普通的技术信息，例如你的 IP 地址、应用版本和时间。Mac 应用不会向我们发送使用情况分析或错误报告。",
          ] },
          { kind: "p", text: "**Agent OS Cloud 中：**我们为提供服务而托管和处理你的内容。对话、工作文件和智能体记忆主要保存在我们为你运行的专属智能体电脑上。账号信息和部分共享内容保存在我们的中央系统中。任务所需的信息也会发送给参与处理的 AI 提供商及已连接的服务。" },
          { kind: "p", text: "**主要保存在云端智能体电脑上的信息：**" },
          { kind: "ul", items: [
            "**对话和工作成果。**你与智能体的完整对话、智能体处理的文件、它们的笔记和记忆，以及它们产出的工作成果。",
            "**来自渠道的消息。**如果你接入 Slack、Lark、LINE、Microsoft Teams、电子邮件或电话等渠道，通过该渠道到达智能体的消息和通话，包括来自团队以外的人的消息。",
            "**已连接账号的数据。**智能体为完成任务，从你连接的 Google、YouTube、TikTok、X 或 LinkedIn 等账号中读取的数据。详见 [Google 用户数据](#google-user-data)和 [TikTok](#tiktok)。",
            "**钥匙串。**你为让智能体登录各项服务而保存的密码和 API 密钥，加密保存。",
            "**详细的工作记录。**智能体每一步做了什么，方便你回顾它们的工作。较早的记录会被压缩并移至云存储。",
          ] },
          { kind: "p", text: "云端智能体电脑由我们作为 Agent OS 服务的一部分托管，与其他客户的智能体电脑相互隔离。副本也可能保存在下文所述的云存储、共享内容和活动归档中。请参阅[保存期限](#retention)和[删除你的数据](#data-deletion)。" },
          { kind: "p", text: "**保存在我们的中央系统和云存储中的信息：**" },
          { kind: "ul", items: [
            "**账号信息。**姓名、邮箱地址、头像、语言设置、登录记录，以及你同意的服务条款和隐私政策的版本、语言和时间。",
            "**智能体电脑信息。**每台智能体电脑的所有者、成员及其角色、设置和方案。",
            "**应用展示你的工作所需的信息。**你的智能体列表、它们的设置和共享对象、对话标题、任务及其日程、群组以及项目和任务讨论中的消息、等待你批准的请求及其操作预览，以及通知。",
            "**投递中的消息。**从渠道、群组或任务发给智能体的消息，在送达你的智能体电脑的途中会经过我们的系统。",
            "**云存储中的文件。**你或智能体保存到云盘的文件，以及通过链接分享的页面或文件。",
            "**连接。**哪些账号和渠道连接到了哪个智能体，以及让智能体使用它们的令牌（例如 Google 或 AI 账号的登录）。令牌加密保存。",
            "**使用量和摘要。**运行次数、AI 模型用量和存储等使用量（包括你共享给他人的智能体的使用），以及智能体所做事情的摘要记录。",
            "**账单信息。**购买方案时：付款人的姓名、组织、账单地址和邮箱、方案、发票和付款状态。银行卡信息由我们的支付服务商处理；我们不保存完整的卡号。",
            "**技术信息。**IP 地址、浏览器和设备类型、访问的页面以及错误报告，用于保持我们的网站和 Agent OS Cloud 正常、安全地运行。",
          ] },
          { kind: "p", text: "**你联系我们时：**你发给我们的内容，例如电子邮件或支持请求，以及你选择附上的任何内容。" },
          { kind: "p", text: "我们不会要求你提供健康信息等敏感个人信息。除非工作需要，请不要将其放入 Agent OS。" },
        ],
      },
      {
        id: "how-agents-work",
        heading: "智能体如何处理信息",
        blocks: [
          { kind: "ul", items: [
            "在 Mac 应用中，你的智能体运行在你 Mac 上的智能体电脑中。在 Agent OS Cloud 中，每位客户的智能体都运行在该客户自己的智能体电脑上：一台拥有独立存储的独立云电脑。其他客户的智能体无法访问。",
            "当你给智能体发送消息时，智能体会把对话内容，以及它从文件、已连接账号和工具中需要的信息，发送给 AI 模型提供商，由提供商返回回答。智能体就是这样阅读、写作和行动的。",
            "我们不会用你的内容训练通用 AI 模型。AI 提供商按照所用账号的条款和数据设置处理收到的信息；请参阅[你的 AI 账号和密钥](#ai-accounts)。涉及 Google 数据时，[Google 用户数据](#google-user-data)中的限制仍然适用。",
            "智能体只通过你连接的账号、在你授予的权限范围内行动。有些智能体会在发布或发送消息前请你确认。",
            "智能体会在它的智能体电脑上保存笔记，以便记住并继续它们的工作。",
          ] },
        ],
      },
      {
        id: "ai-accounts",
        heading: "你的 AI 账号和密钥",
        blocks: [
          { kind: "ul", items: [
            "智能体需要 AI 模型才能阅读、写作和行动。用哪个由你选择：用你自己的 AI 账号登录（例如 ChatGPT 套餐），或保存你从 AI 提供商处获得的 API 密钥。",
            "智能体以你的账号直接向该提供商发送请求：在 Mac 应用中从你的 Mac 发送，在 Agent OS Cloud 中从你的云端智能体电脑发送。提供商按照自己的条款和隐私政策处理这些请求。提供商能否保存这些内容或用它们改进模型，取决于你账号的数据设置。发送个人信息、机密信息或 Google 数据前，请检查这些设置。",
            "个人 AI 套餐只回应登录它的本人。使用你个人套餐的智能体只为你工作，绝不会与他人共享。",
            "与他人共享的智能体使用 API 密钥运行，绝不使用任何人的个人套餐。请参阅[共享的智能体](#shared-agents)。",
            "在 Mac 应用中，你的 AI 账号登录和密钥留在你的 Mac 上。在 Agent OS Cloud 中，我们加密保存它们，并只用于你选择的智能体。",
          ] },
        ],
      },
      {
        id: "shared-agents",
        heading: "共享的智能体",
        blocks: [
          { kind: "p", text: "在 Agent OS Cloud 中，智能体的所有者决定是否共享以及与谁共享，并可以随时停止共享。智能体被共享后：" },
          { kind: "ul", items: [
            "被共享的人可以与它对话并给它布置任务。他们发送的内容，以及智能体为他们完成的工作，保存在该智能体运行的智能体电脑上。",
            "智能体使用所有者设置的指令、已连接账号和工具，为所有使用它的人工作。它会分别保存关于每个人的笔记，但你给它的文件和信息，也可能在它为他人工作时被使用。在向共享的智能体提供机密信息之前，请先想一想还有谁在使用它。",
            "智能体使用 API 密钥运行，因此人们发给它的内容会以密钥持有人的账号发送给该密钥对应的 AI 提供商。",
            "他人的使用计入所有者的使用量和账单，因此所有者的使用记录中会包含这些使用。",
          ] },
        ],
      },
      {
        id: "how-we-use",
        heading: "我们如何使用信息",
        blocks: [
          { kind: "p", text: "我们将个人信息用于以下目的：" },
          { kind: "ul", items: [
            "提供 Agent OS Cloud：运行你的智能体电脑和智能体，完成你和智能体请求的工作；",
            "提供 Mac 应用及其更新，并保障这些下载的安全；",
            "创建你的 Agent OS Cloud 账号并让你登录；",
            "保障 Agent OS 的安全：发现并阻止滥用、欺诈和安全威胁；",
            "修复问题，改进 Agent OS 的工作方式；",
            "回答你的问题和支持请求；",
            "告知你重要变更、新功能和服务通知；",
            "向你或你的组织收取 Agent OS Cloud 的费用，包括你共享的智能体的使用；",
            "履行我们的法律义务。",
          ] },
          { kind: "p", text: "我们不出售个人信息。我们不会将你的内容用于广告，也不会用它训练通用 AI 模型。Mac 应用中的内容留在你的 Mac 上，我们不会将其用于上述任何目的。如果我们想将个人信息用于新的目的，会事先告知你，并在法律要求时征得你的同意。" },
        ],
      },
      {
        id: "google-user-data",
        heading: "Google 用户数据",
        blocks: [
          { kind: "p", text: "在 Mac 应用和 Agent OS Cloud 中，你都可以为智能体连接 Google 账号。每次连接都会在 Google 自己的页面上请求你的授权，并列出授权范围。Agent OS 通过两个 Google 应用登录：Google 日历和文档、YouTube 以及 Google 商家资料使用的 Agent OS 应用；以及用于 Google Workspace 连接的另一个应用，由组织的 Google Workspace 管理员为本组织的用户开放。Google Ads 以及 Google Analytics 和 Search Console 则通过你的团队在自己的 Google Cloud 项目中创建的 Google 应用登录。" },
          { kind: "p", text: "**Google 日历和文档**会请求以下权限。每项权限允许智能体读取或更改的内容如下：" },
          { kind: "ul", items: [
            "**Google 日历：**查看、创建、更改和删除你可以访问的日历中的日程，并管理这些日历及其共享设置。",
            "**Google 文档：**查看、创建、编辑和删除你的文档。",
            "**Google 表格：**查看、创建、编辑和删除你的电子表格。",
            "**Google 幻灯片：**查看、创建、编辑和删除你的演示文稿。",
            "**Google Tasks：**查看、创建、更改、整理和删除你的任务及任务列表。",
            "**Google 通讯录：**查看、创建、更改和删除你的联系人。",
            "**Google 表单：**查看、创建、更改和删除你的表单，并读取他人提交的回复。",
            "**Google 云端硬盘（仅限与 Agent OS 一起使用的文件）：**只能查看、更改和删除智能体创建的文件，或你通过 Agent OS 打开的文件，例如用于共享或导出智能体制作的文档。它无法浏览、列出或搜索你云端硬盘中的其他文件。",
            "**你的 Google 账号：**你的邮箱地址和基本账号信息，用于显示连接的是哪个账号。",
          ] },
          { kind: "p", text: "当你提供链接，或文件由智能体自己创建时，智能体才会打开已有的文档、电子表格、演示文稿或表单。它不会在你的云端硬盘中搜索文件，也无法读取你的 Gmail。" },
          { kind: "p", text: "**其他 Google 连接：**" },
          { kind: "ul", items: [
            "**Google Workspace：**面向组织的另一个连接。Gmail（阅读、搜索、起草、发送和整理邮件）、Google 云端硬盘（查找、阅读、创建、编辑和整理所有文件），以及上述日历、文档、表格、幻灯片、Tasks、通讯录和表单（不包括读取表单回复）。",
            "**Google 商家资料：**你的商家地点及其信息，以及这些地点的评价。智能体可以发布或更新对评价的回复。",
            "**YouTube：**上传视频并编辑视频信息；查看、回复和管理评论；查看频道的分析数据。详见 [YouTube API 服务](#youtube)。",
            "**Google Ads：**你的广告账号、其中的广告系列、关键字、预算和效果报告，以及 Google 的优化建议。智能体读取这些数据，并且只执行你在聊天中确认的更改：暂停和恢复、预算、手动出价、添加关键字和否定关键字，以及应用或忽略 Google 的优化建议。它不会创建广告系列，也不会删除任何内容。",
            "**Google Analytics 和 Search Console：**你的 Google Analytics 账号和媒体资源、其设置和报告（包括实时报告），以及你的 Search Console 网站、其在 Google 搜索中的效果、页面是否已编入索引及其站点地图。智能体只读取这些数据，不会更改其中任何内容。",
          ] },
          { kind: "p", text: "我们如何使用 Google 用户数据：" },
          { kind: "ul", items: [
            "智能体只会为了完成你、或获准使用该智能体的同事所请求的工作而使用 Google 数据：例如在日历中添加会议、更新电子表格、回复一条评价或上传一个视频。",
            "为此，智能体所需的部分会发送给运行该智能体的 AI 模型提供商，仅用于生成这次回答。",
            "我们不会将 Google 数据用于广告，不会出售，也不会用于判断信用或贷款。",
            "我们不会使用 Google 数据开发、改进或训练通用 AI 或机器学习模型。",
            "除提供你所使用的功能所必需、出于安全原因、遵守法律，或在事先征得你同意的合并或收购中，我们不会将 Google 数据转移给他人。",
            "除非你就特定数据向我们提出请求（例如支持请求）、为调查安全问题或滥用行为所必需，或法律要求，我们的员工不会阅读你的 Google 数据。我们可能将汇总并匿名化的数据用于内部运营。",
          ] },
          { kind: "p", text: "**令牌保存在哪里。**在 Mac 应用中，Google 登录在你的 Mac 上完成：令牌留在你的 Mac 上，我们永远不会收到令牌或你的 Google 数据。你也可以选择通过 Agent OS Cloud 连接；这时，我们的服务器会像在云端一样加密保存令牌。在 Agent OS Cloud 中，每个连接的令牌属于你连接的智能体，刷新令牌经过加密保存，复制的智能体不会继承连接。" },
          { kind: "p", text: "Google 数据可能出现在对话、工作文件、共享内容、活动记录及其归档中。下文关于保存和删除的说明同样适用于这些副本。" },
          { kind: "p", text: "你可以随时断开连接：打开智能体，进入“连接”，选择“断开连接”。已保存的令牌会被删除：在 Mac 应用中从你的 Mac 删除，在 Agent OS Cloud 中从我们的服务器删除。你也可以在 [Google 账号权限设置](https://myaccount.google.com/permissions)中移除 Agent OS 的访问权限。" },
          { kind: "p", text: "不得将 Google 数据发送给会用它训练或改进通用模型的 AI 账号或服务。连接你自己的 AI 账号并不会免除这一限制。当智能体使用个人 ChatGPT 套餐运行时，Agent OS 会在你连接 Google 账号之前，要求你确认该账号的模型训练已关闭，确认之前不会连接。连接 Google 期间请保持该设置关闭，也不要把已连接 Google 的智能体切换到会用对话训练模型的 AI 账号。" },
          { kind: "quote", text: "Agent OS 对从 Google API 获取的信息的使用及向任何其他应用的传输，将遵守 [Google API 服务用户数据政策](https://developers.google.com/terms/api-services-user-data-policy)，包括其中的“有限使用”要求。" },
          { kind: "quote", text: GOOGLE_LIMITED_USE_EN, lang: "en" },
        ],
      },
      {
        id: "youtube",
        heading: "YouTube API 服务",
        blocks: [
          { kind: "p", text: "Agent OS 使用 YouTube API 服务。连接 YouTube 后，智能体会按照 [Google 用户数据](#google-user-data)中的说明，使用这些服务完成你请求的工作。" },
          { kind: "p", text: "使用 Agent OS 的 YouTube 功能，即表示你同意 [YouTube 服务条款](https://www.youtube.com/t/terms)。Google 如何处理你的信息，请参阅 [Google 隐私权政策](https://policies.google.com/privacy)。" },
          { kind: "p", text: "智能体会读取任务所需的 YouTube 数据，例如视频详情、评论和频道分析数据。[信息共享对象](#sharing)中所述的服务提供商（包括 AI 模型提供商）会为你处理这些数据。副本可能出现在对话、文件和活动记录中。" },
          { kind: "p", text: "除了在 Agent OS 中断开 YouTube 连接，你也可以在 [Google 安全设置](https://security.google.com/settings/security/permissions)中撤销访问权限。如需删除保存在 Agent OS Cloud 中的 YouTube 数据，请发送邮件至 {email}。我们会在七个自然日内完成所请求的已保存 YouTube 数据的删除。从 Agent OS 删除数据不会删除 YouTube 上的视频或其他数据；请在 YouTube 中管理它们。" },
          { kind: "p", text: "在 Mac 应用中，智能体读取的 YouTube 数据保存在你的 Mac 上，而不是由我们保存。同样的期限也适用，你也可以随时自行删除。" },
          { kind: "p", text: "YouTube 的规则要求：通过 Agent OS 撤回同意或删除 Agent OS 账号时，须在七个自然日内删除基于该同意取得的数据；通过 Google 安全设置撤回时，须尽快删除，且不超过30个自然日。其他已保存的 API 数据通常须在30天内刷新或删除；某些经授权的分析和统计数据，在持续检查授权的条件下可以保存更久。这些较短期限优先于我们的一般保存期限。请参阅 [YouTube Developer Policies](https://developers.google.com/youtube/terms/developer-policies)和[删除你的数据](#data-deletion)。" },
          { kind: "p", text: "Agent OS 不投放广告。你或智能体嵌入或打开的其他服务内容可能由该服务提供，并可能在加载时向其发送信息。我们对 Cookie 的使用见 [Cookie](#cookies)。" },
        ],
      },
      {
        id: "tiktok",
        heading: "TikTok",
        blocks: [
          { kind: "p", text: "在 Agent OS Cloud 中，你可以为智能体连接 TikTok 账号。你在 TikTok 自己的页面上登录，该页面会列出 Agent OS 请求的权限。连接后，智能体可以：" },
          { kind: "ul", items: [
            "**查看你的个人资料：**显示名称、用户名、头像、简介和主页链接、账号是否已认证，以及粉丝数、关注数、获赞数和视频数。",
            "**查看你的公开视频：**标题、描述、链接和时长，以及播放、点赞、评论和分享次数。",
            "**发布视频，**或将视频作为草稿发送到你的 TikTok 收件箱，由你在 TikTok 应用中完成。它只发布你在下文所述发布页面上确认过的内容。",
          ] },
          { kind: "p", text: "发布视频前，你会在显示你的 TikTok 账号名称的发布页面上查看该视频。你在那里选择谁可以看到这条内容、是否允许他人评论、合拍或拼接，以及这条内容是否在推广你自己、品牌或产品。在你确认之前，不会向 TikTok 发送任何内容。发布页面和你在上面所做的选择会在我们的服务器上保存约一天，然后删除。" },
          { kind: "p", text: "智能体只为完成你请求的工作而使用 TikTok 数据，例如发布视频或报告视频的表现。我们不出售 TikTok 数据，不将其用于广告，也不用其训练 AI 模型。登录令牌以加密方式保存在我们的服务器上。智能体从 TikTok 读取的数据与其对话和活动记录一起保存在你的智能体电脑上，并由[信息共享对象](#sharing)中所述的服务提供商（包括 AI 模型提供商）为你处理。你发布的视频及其详情会发送到 TikTok。" },
          { kind: "p", text: "TikTok 按照其[服务条款](https://www.tiktok.com/legal/terms-of-service)和[隐私政策](https://www.tiktok.com/legal/privacy-policy)处理你发布的内容。" },
          { kind: "p", text: "如需结束连接，请打开智能体，在“连接”中断开 TikTok，或在 TikTok 的设置中，从你的账号已授权的应用里移除 Agent OS。无论哪种方式，我们都会删除已保存的令牌，以及智能体的 TikTok 工具保存的数据。在 Agent OS 中断开连接时，除非还有其他智能体连接着同一个 TikTok 账号，否则 TikTok 端的 Agent OS 访问权限也会一并结束。智能体根据这些数据写下的内容（例如对话或文件中的报告）会保留，直到你删除或请我们删除。在 Agent OS 中删除数据不会删除你在 TikTok 上的帖子；请在 TikTok 中管理它们。如需请我们删除 TikTok 数据，请发送邮件至 {email}；另见[删除你的数据](#data-deletion)。" },
        ],
      },
      {
        id: "sharing",
        heading: "我们与谁共享信息",
        blocks: [
          { kind: "p", text: "我们不出售个人信息。除以下情况外，未经你的同意，我们不会将其提供给第三方：" },
          { kind: "ul", items: [
            "**在你的智能体电脑内。**在 Agent OS Cloud 中，智能体电脑的成员可以看到在那里与他们共享的内容。谁可以加入由所有者决定。",
            "**你与之共享智能体的人。**他们可以按照[共享的智能体](#shared-agents)中的说明使用该智能体。",
            "**服务提供商。**为 Agent OS 提供 AI 处理、托管、数据库、文件存储、邮件投递、支付处理、错误监控和网站分析的公司。我们发送其履行服务所需的信息。处理受适用的服务条款和数据保护安排约束；Google 数据还须遵守 [Google 用户数据](#google-user-data)中的限制。",
            "**AI 提供商和你连接的服务。**当你或你的智能体使用 AI 账号或密钥，或已连接的服务（例如 Google、YouTube、TikTok、X、LinkedIn、Slack、Lark 或 LINE）时，该服务会收到完成任务所需的内容，例如你确认过的帖子。在 Mac 应用中，这些内容直接从你的 Mac 发出。",
            "**公开链接。**如果你或你的智能体通过公开链接发布页面或文件，任何拥有链接的人都可以查看。",
            "**法律允许时。**例如法律要求时，或为保护他人的生命、健康或财产且难以取得同意时。",
            "**业务转让。**如果 Funfo Inc. 发生合并、被收购或转让 Agent OS 业务，信息可能按照本政策转移给新的所有者。我们会事先告知你；如涉及 Google 用户数据，会在转移前征得你的同意。",
          ] },
          { kind: "p", text: "你保存在 Mac 应用中的内容，我们不会收到，因此也不会共享。" },
        ],
      },
      {
        id: "outside-japan",
        heading: "在日本境外处理的信息",
        blocks: [
          { kind: "p", text: "Agent OS Cloud 及相关 AI 提供商和已连接服务可能在日本境外保存或处理信息。在 Mac 应用中，你的 Mac 发给 AI 提供商或已连接服务的内容，是以你自己的账号直接发送的，并非由我们传输。" },
          { kind: "p", text: "处理地点取决于所涉及的托管、存储及其他服务，包括你连接的服务。如需了解我们的提供商、处理地点和保护措施，请联系 {email}。日本法律要求就境外传输取得同意或提供信息时，必须针对相关传输履行要求；同意本政策并不能替代这些要求。日本[个人信息保护委员会](https://www.ppc.go.jp/)公布了各国隐私保护制度的信息。" },
        ],
      },
      {
        id: "retention",
        heading: "我们保存信息多长时间",
        blocks: [
          { kind: "ul", items: [
            "**Mac 应用。**Mac 应用中的信息会一直留在你的 Mac 上，直到你删除。下载和更新产生的技术信息，我们只在提供下载和保障安全所需的期间内保存。",
            "**使用中的内容。**在 Agent OS Cloud 中，对话、工作文件和智能体记忆通常会在智能体电脑存在期间保存，直到你删除或请求删除。共享内容和云端文件可能有独立的副本和删除方式。",
            "**活动归档。**根据智能体电脑的数据保留设置，较早的详细活动记录会从本地存储移至云存储。移入归档不等于删除。删除智能体时，它的记录也会从归档中删除；其余归档会保留到智能体电脑被删除，或你请求删除为止。",
            "**数据库备份。**已删除的数据库记录可能在常规备份中保留最多30天，直到备份到期。活动归档与这些备份不同。",
            "**Agent OS Cloud 订阅结束后。**我们会告知你智能体电脑的数据在删除前保留多久，让你有时间导出数据或续订。",
            "**依法保留的记录。**账单记录等依法须保留的信息会保存更久；处理删除请求时，我们会说明适用的例外。",
          ] },
          { kind: "p", text: "[YouTube API Services](#youtube)数据优先适用该节所述的较短期限。已发送到外部服务的数据也受该服务的保留规则约束。" },
        ],
      },
      {
        id: "data-deletion",
        heading: "删除你的数据",
        blocks: [
          { kind: "p", text: "你可以自行删除内容，也可以联系我们，要求跨保存位置删除。" },
          { kind: "ul", items: [
            "**Mac 应用中。**你的数据在你的 Mac 上，所以要在那里删除：在应用中删除对话、文件或智能体，或者将应用连同其数据一起删除。我们没有这些数据，所以无法替你删除。在应用中断开 Google 账号连接，会从你的 Mac 上删除其令牌。",
            "**断开账号连接。**打开智能体，在“连接”中选择“断开连接”，以移除已保存的连接令牌。断开连接本身不会清除已存在于对话、文件或活动记录中的副本。对于 Google 和 YouTube，也请在 [Google 账号权限](https://myaccount.google.com/permissions)中撤销 Google 端的访问权限；[YouTube 的专门期限](#youtube)仍然适用。TikTok 详见 [TikTok](#tiktok)。",
            "**删除智能体。**在智能体设置中选择“删除智能体”，会删除该智能体及其对话、它保存的笔记、文件、运行日志和活动记录（包括已归档的副本）以及连接。如果其中一部分无法立即完成，会在后台继续，直到检查确认没有残留。智能体与他人共享的内容会保留：群组和项目中的消息、保存到 Drive 的文件，以及它创建的文件链接。如需一并删除，请联系我们。",
            "**删除云端智能体电脑。**在 Agent OS Cloud 中，所有者可在“设置”→“概览”中启动永久删除。此操作会删除智能体电脑及其在我们系统和云存储中的数据，之后我们会确认其云存储已清空，无法撤销。如需确认已完成，请联系我们。",
            "**请求删除，包括 Agent OS Cloud 账号。**使用登录邮箱发送邮件至 {email}，说明要删除特定内容、归档副本还是账号。我们会核实身份和权限，在30天内处理，并告知结果及依法须保留的记录。已保存的 YouTube 数据适用上述较短期限。",
          ] },
          { kind: "p", text: "删除对话或文件不会自动清除已分享至群组、项目、Drive 或外部服务的副本。[保存期限](#retention)中所述的备份期限也可能适用。" },
          { kind: "p", text: "如果内容位于组织的智能体电脑上或涉及他人的记录，我们可能需要与该组织协调。这不会限制你依法享有的权利。如果你联系过某个商家的智能体，请先联系该商家；也可以联系我们。" },
        ],
      },
      {
        id: "security",
        heading: "我们如何保护信息",
        blocks: [
          { kind: "p", text: "在 Mac 应用中，你的信息由你的 Mac 保护。请锁定 Mac、保持系统更新并做好备份。应用运行在独立的虚拟机中，你保存在钥匙串中的密钥经过加密。" },
          { kind: "p", text: "在 Agent OS Cloud 中，我们通过访问控制、加密和客户间隔离来保护信息，包括：" },
          { kind: "ul", items: [
            "为每位客户提供相互隔离的智能体电脑和本地存储。",
            "加密网络连接，并加密连接令牌及通过钥匙串保存的凭据。",
            "通过账号认证、成员检查和共享权限限制对内容的访问。",
            "控制哪些智能体可以使用已保存的凭据。连接的账号、浏览器会话或密钥会让获准的智能体访问相应服务。",
          ] },
          { kind: "p", text: "这些措施并不意味着端到端加密：Agent OS 及相关提供商需要处理信息才能执行你的请求。如需了解访问控制和保护措施（包括[日本境外的处理](#outside-japan)），请联系 {email}。" },
          { kind: "p", text: "没有系统能保证绝对安全。如发生影响你信息的泄露，我们会按照法律要求通知你和有关部门。" },
        ],
      },
      {
        id: "your-requests",
        heading: "你的请求",
        blocks: [
          { kind: "p", text: "你可以要求我们披露我们持有的你的个人信息，更正、补充或删除这些信息，停止使用或停止向第三方提供，以及披露向第三方提供的记录。你也可以提出问题或投诉。" },
          { kind: "p", text: "请发送邮件至 {email}。我们会在确认你的身份后，依照日本法律及时答复。处理这些请求不收取费用。" },
          { kind: "p", text: "其中很多内容你可以在 Agent OS 中自行更改：你的个人资料、连接、智能体和内容。你保存在 Mac 应用中的内容不由我们持有，你可以在自己的 Mac 上查看、更改和删除。如果你居住在日本以外，当地法律可能赋予你其他权利；请写信给我们，我们会协助你。" },
        ],
      },
      {
        id: "cookies",
        heading: "Cookie",
        blocks: [
          { kind: "p", text: "我们的网站和 Agent OS Cloud 使用少量 Cookie 和类似技术：" },
          { kind: "ul", items: [
            "**登录。**保持你的登录状态。没有它，Agent OS 无法工作。",
            "**偏好设置。**记住你的语言，以及你上次打开的智能体电脑。",
            "**网站分析。**不使用 Cookie，以汇总方式统计页面访问量，帮助我们了解网站的使用情况。",
            "**Google Analytics。**我们网站的首页通过 Google 跟踪代码管理器使用 Google Analytics，以了解访问者如何找到并使用网站。它会在你的浏览器中设置 Cookie，并将你的访问信息发送给 Google，例如你查看的页面、你来自的页面、你的浏览器和设备，以及根据 IP 地址推断的大致位置。Google 依据 [Google 隐私权政策](https://policies.google.com/privacy) 处理这些信息；另见 [Google 如何使用来自使用其服务的网站的信息](https://policies.google.com/technologies/partner-sites)。你可以在浏览器中阻止这些 Cookie，或安装 [Google Analytics 停用浏览器插件](https://tools.google.com/dlpage/gaoptout)。",
            "**错误监控。**当你的浏览器中出现故障时，会将包含页面和浏览器等技术信息的错误报告发送给我们的错误监控服务商。",
          ] },
          { kind: "p", text: "我们不使用广告 Cookie。Mac 应用将登录和偏好设置 Cookie 保存在你的 Mac 上，不会向我们发送分析数据或错误报告。" },
        ],
      },
      {
        id: "children",
        heading: "儿童",
        blocks: [
          { kind: "p", text: "Agent OS 面向成年人和组织，不适用于 18 岁以下的人士，我们也不会有意收集儿童的信息。如果你认为有儿童向我们提供了信息，请联系我们，我们会将其删除。" },
        ],
      },
      {
        id: "changes",
        heading: "本政策的变更",
        blocks: [
          { kind: "p", text: "我们可能会更新本政策。新版本会连同生效日期发布在本页面。如有重大变更，我们会在生效前通过 Agent OS 或邮件通知你。" },
          { kind: "p", text: "本政策提供英文、日文和中文版本。如各版本之间存在差异，以日文版本为准。" },
        ],
      },
      {
        id: "contact",
        heading: "联系我们",
        blocks: [
          { kind: "p", text: "关于个人信息的问题、请求或投诉，请联系：" },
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
