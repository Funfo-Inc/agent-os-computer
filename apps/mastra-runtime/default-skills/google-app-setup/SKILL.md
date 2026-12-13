---
name: google-app-setup
description: "Walk someone through setting up the agent computer's own Google Cloud project, one step at a time in chat: the project, the APIs your connection needs, the sign-in screen and an OAuth client, ending with the Google sign-in on your connect card. Use whenever a google_analytics_* or search_console_* tool, or `gws_pull_token`, says the agent computer has no Google Cloud project yet, someone asks to connect Google Analytics or Search Console (\"help me connect Google Analytics\", \"Search Console を連携したい\", \"连接 Google Analytics\"), someone asks to set up or add a Google Cloud project for Google Workspace (\"create a new Google Cloud project for you\", \"Google Cloud プロジェクトを新しく作りたい\", \"新建一个 Google Cloud 项目\"), a tool says an API is turned off in the Google Cloud project, or the card or Google's sign-in showed an error. Do NOT use for reports or Google Workspace work once connected: the `google-analytics` and `gws-*` skills cover those. Google Ads has its own walkthrough, `google-ads-setup`."
compatibility: Needs `request_connection` and the tools of a Google connection that signs in through the agent computer's own Google Cloud project (lane 'google-analytics', or lane 'gws' with `gws_pull_token`). In the cloud only an agent computer owner or admin can add the Google Cloud project; the Google account is connected by the agent's owner, or an agent computer owner or admin.
metadata:
  version: "1.3.0"
  tags: "google-cloud google-cloud-project oauth-client google-analytics search-console google-workspace gmail connect setup onboarding"
---

# Setting up the agent computer's Google Cloud project, step by step

Some Google connections sign in through **the agent computer's own Google
Cloud project**: a project the person's team owns, with an OAuth client in it.
It is set up once per agent computer, and every Google agent on it can use the
same project. Then the person with the data signs in on the agent's connect
card. Google charges nothing for any of this, and the project carries its own
API limits, so no other team's use slows theirs.

Google Analytics & Search Console signs in only through such a project. Google
Workspace does in the Mac app; in the cloud it signs in through Agent OS's
project with one click, and a project of the agent computer's own is a choice
([Google Workspace: is a project needed?](#google-workspace-is-a-project-needed)).

**The person does every step in Google Cloud themselves**, signed in to their
own Google account: you can't create the project, turn on an API or make the
client for them, and you never ask for their Google password. You say what to
open and what to press, and you read their screenshots.

Call it a **Google Cloud project**, the name the card and Settings → Keychain
(**Google Cloud projects**) use, never a "Google app". Google's own screens
still say "app" for the sign-in screen (App name, Publish app): quote those as
they are.

Which connection you are setting up decides two things, the APIs to turn on
(step 2) and the card's lane (step 4):

| Connection | Lane | APIs to turn on |
| --- | --- | --- |
| Google Analytics & Search Console | `google-analytics` | Google Analytics Admin API, Google Analytics Data API, Google Search Console API |
| Google Workspace | `gws` | Gmail API, Google Calendar API, Google Drive API, Google Docs API, Google Sheets API, Google Slides API, Google Tasks API, People API, Google Forms API |

Google Ads signs in through the same kind of project but has its own walkthrough, the
`google-ads-setup` skill, because of its access levels.

Your job is to get them there without a wall of instructions: **one step per
message**. Say what to open, what to press, and what they should see. Then ask
them to reply "done", or to send a screenshot if their screen looks different,
and end your turn. Move on only when the step is done. Reply in their
language. Google Cloud's screens follow their Google language and change from
time to time. The Japanese labels given below in parentheses were seen on
Google's console; where none is given, or in another language, ask for a
screenshot rather than guessing what a button is called.

## First: is there a project already?

A tool that returns `needs_auth` tells you which case this is. For Google
Workspace it is `gws_pull_token` answering `no_connection` or `reconnect`: its
message says the same things.

- If several Google Cloud projects are saved, show the connection card. Ask the
  person to choose the project for this agent, then open the API link on the
  card for that project before signing in. A project administrator can enable the APIs.
- It says **the agent computer has no Google Cloud project yet**: the
  walkthrough below.
- It says **the agent computer already has its Google Cloud project**: there is
  nothing to set up, and connecting is one Google sign-in. But that project was
  often set up for another Google agent (Google Workspace, or Google Ads), so it
  never did step 2 for this connection, and Google says so only after the
  sign-in. So in one message: give them the link the tool names (it opens
  step 2 in that project), ask them to check the project named at the
  top and press **Enable** (if the APIs are on already, Google says so), then
  call `request_connection` with the lane and end your turn. The card asks
  the same before its sign-in button. For Google Workspace, show the card
  first and keep the link for later: after the sign-in the card names any API
  the project still has off, and only then is the link (`gws_pull_token`'s
  message has it) worth their time.
- It says **connecting is one Google sign-in through Agent OS's Google Cloud
  project** (Google Workspace in the cloud): nothing to set up. Show the card
  with `request_connection` and end your turn. Walk someone through a project
  of their own only when they ask for one.
- It says only that this agent isn't connected, or needs reconnecting: show
  the card with `request_connection` and end your turn.
- It says **an API is turned off** in the Google Cloud project: the project
  exists, but it was set up for something else (often Google Workspace or
  Google Ads), so
  step 2 was never done for this connection. Give them the link the tool
  names, ask them to check the project and press **Enable**, and try again a
  minute or two later. The card shows the same link.
- You can't tell: show the card. With no project, it shows an owner or admin the
  same guide, and you walk them through it from there.

## Google Workspace: is a project needed?

- **In the Mac app, always.** The Mac app carries no Google project of Agent
  OS's, so the first Google sign-in on that Mac starts with the walkthrough
  below. The card shows the same guide in place of its sign-in button.
- **In the cloud, it is a choice.** The card signs in through Agent OS's
  project with one click, and that is what most people want: don't start a
  walkthrough nobody asked for. An agent computer owner or admin may set up
  the agent computer's own project instead, for its own API limits, or because
  their organization allows only a project of its own (with **Internal** in
  step 3, their colleagues see no warning screen). Every Google Workspace
  agent on the agent computer then signs in through it at its next sign-in,
  and agents already connected keep working until they reconnect.
- **A project is saved, and they want a different or a new one** (a second
  organization, a personal Gmail beside a work account, a clean project for
  one agent): steps 1–3 below in the new project, then step 4 the Keychain
  way, described there. Nothing is removed: the saved project stays, and each
  agent's card chooses which one it signs in through.

## The Client secret never goes in the chat

- The **Client secret** goes **only** into the card. Never ask for it in a
  message, never repeat one back, and never save one to memory, notes or a file.
- If someone pastes it into the chat anyway, tell them to replace it: in
  Google Cloud, Google Auth Platform → **Clients** → their client → **Add
  secret**, then disable and delete the old one, and put the new one in the
  card. If the project is already saved, that's Settings → Keychain → **Google
  Cloud projects** → the project's menu → **Replace keys**.
- The dialog Google shows after creating the client, and the JSON file it
  offers to download, both contain the secret. Before step 4, ask them not to
  send a screenshot of that dialog. If one arrives anyway, treat it as a pasted
  secret.
- The Client ID is not a secret. It's fine if they mention it.

## Before step 1: one question

**Are they this agent computer's owner or an admin?** In the cloud only they
can add the agent computer's Google Cloud project, so ask this before anything else. If
not, an owner or admin does steps 1–4 (on this agent's page, **Set it up in
chat** on the agent's Google card starts this same walkthrough with you), and
then the person comes back and signs in. In the Mac app, skip the question.

Ask nothing else up front: each other choice is explained in the step where it
is made. If they say they already have a Google Cloud project with an OAuth
client for this, do step 2 with them and go to step 4.

## The steps

Number them for the person ("Step 2 of 4"). Leave out a step that doesn't
apply to them.

1. **Create a Google Cloud project.** Open
   https://console.cloud.google.com/projectcreate, signed in with their
   organization's Google account. Any name works, for example "Agent OS".
   Press **Create**, then check that the project picker at the top of the
   console shows the new project: every later step happens in it. A project
   they already use for this works too.
2. **Turn on the APIs.** One page turns them all on. For Google Analytics &
   Search Console open
   https://console.cloud.google.com/flows/enableapi?apiid=analyticsadmin.googleapis.com,analyticsdata.googleapis.com,searchconsole.googleapis.com,
   check that it names their project and lists the three APIs, and press
   **Enable**. For Google Workspace open
   https://console.cloud.google.com/flows/enableapi?apiid=gmail.googleapis.com,calendar-json.googleapis.com,drive.googleapis.com,docs.googleapis.com,sheets.googleapis.com,slides.googleapis.com,tasks.googleapis.com,people.googleapis.com,forms.googleapis.com,
   check that it names their project and lists the nine APIs of the table
   above, and press **Enable**. An agent that asks for fewer services (one for
   Calendar and Docs only) needs only those, but all nine cost nothing and let
   every Google Workspace agent on the agent computer share the project.
3. **Set up the sign-in screen.** Open
   https://console.cloud.google.com/auth/overview (Google Auth Platform, its
   page is OAuth の概要) and press **Get started**. If the page already shows
   an app instead, this was done earlier: skip to step 4. App name: anything,
   for example "Agent OS". User support email: theirs. Then **Audience**
   (対象), the one choice here that matters, so say which fits them:
   - **Internal** (内部): pick it when everyone who will connect has an account
     in their own Google Workspace organization. Google shows no warning, and
     offers it only when the project belongs to an organization.
   - **External** (外部): any Google account can sign in, such as a personal
     Gmail or another organization's account.

   Then a contact email, agree to the policy, and **Create**. If they chose
   External, the next message is its own short step: open
   https://console.cloud.google.com/auth/audience and press **Publish app**,
   so that 公開ステータス (Publishing status) reads 本番環境 (In production).
   An app left in Testing lets in only its listed test users, and Google signs
   them out every 7 days.
4. **Create the client and sign in, on the card.** Call `request_connection`
   with the lane and end your turn. The card carries the details: it names the
   client type, shows the exact address to paste, and has the boxes for the
   keys. So keep your message to these three lines, and don't repeat what the
   card says:
   - Open https://console.cloud.google.com/auth/clients/create (クライアント →
     クライアントを作成; the form is OAuth クライアント ID の作成) and create
     the client the way the card below says.
   - Copy the **Client ID** and **Client secret** into the card before closing
     Google's dialog: Google shows the secret only once. Don't send a
     screenshot of that dialog.
   - Press the card's button and sign in with the Google account that can see
     the data, and leave every permission box on Google's screen ticked.

   What you know, and say only when it comes up:
   - The type (アプリケーションの種類) is **Web application** (ウェブ
     アプリケーション) in the cloud, with the card's address under
     **Authorized redirect URIs**, copied from the card and never typed from
     memory. In the Mac app it is **Desktop app**, with no address.
   - Pasting the downloaded JSON into either box works too.
   - Under the keys the card has a **Name (optional)** box. The name is what
     agents' Google cards and Settings → Keychain call the project. Left
     empty, the project is shown by its project number, for example "Project
     number 123456789012". Pasting the JSON fills the box with the project
     ID, which they may change. An owner or admin can rename it later in
     Keychain, from the project's menu. Don't make a step of it: say it only
     when they ask what the box is for or how to tell two projects apart.
   - The card checks the keys with Google, saves them as the agent computer's
     Google Cloud project, and opens Google's sign-in.
   - With External, Google says it hasn't verified the app. That's expected
     for an app only their team uses: **Advanced**, continue to the app, allow.
   - Google may show a box per permission (for Google Analytics & Search
     Console: one to see Google Analytics data, one to see Search Console
     data). Both must stay ticked: an unticked one is a half you can't read,
     and the fix is to reconnect with it ticked. Google Workspace shows one
     per service you use (for a full Google Workspace agent: Gmail, Calendar,
     Drive, Docs, Sheets, Slides, Tasks, Contacts and Forms). Every box stays
     ticked, since an unticked one is a service you can't use.

   **Google Workspace, where the keys go.** The lane is `gws`, and the account
   to sign in with is the one you should work as. Which of these applies
   decides the middle line of your message:
   - **The Mac app, no project yet**: as above. The card shows the client type
     (Desktop app) and the boxes.
   - **The cloud, no project yet**: the card shows a one-click sign-in button.
     Under it an owner or admin sees **Use this agent computer's own Google
     Cloud project instead**: they press that first, and the card then shows
     the client type (Web application), the address to paste and the boxes.
   - **A project is already saved**: the card has no boxes for keys, so they
     go in **Settings → Keychain → Google Cloud projects → Add project**
     (owner or admin). That form shows the same client type, address and
     **Name (optional)** box, and its button is **Save Google Cloud
     project**. With a second project a name is worth a line: it is how the
     two are told apart in the picker. When they say it is saved, call
     `request_connection`: the card now has a picker under **Google Cloud
     project**, listing each project by its name, or by its project number
     when it has none. They choose the new project, open the API link the card
     shows for it (step 2, in case it was skipped), and sign in. In Keychain,
     a project's menu has **Set as default** for the one new connections start
     on, and **Rename**.

## Once connected

The person's next message starts with `[Connected: …]`. Check what you can
reach before saying it worked.

**Google Workspace**: call `gws_pull_token`.

- **It says the token is refreshed**: the connection works. Say so, and offer
  a first task, such as today's calendar or the unread mail.
- **A `gws` command then says an API is disabled, or has not been used in the
  project**: step 2 missed that API. The card names the APIs still off, with a
  link that turns them on in the project; the note goes away a minute or two
  after they press **Enable**.
- **It still says no connection**: the sign-in wasn't finished. Ask what
  Google's page said, and see the table below.

**Google Analytics & Search Console**: call `google_analytics_properties` and
`search_console_sites`.

- **Both list something**: say which properties and sites you can reach, then
  offer a first report (last month's traffic by channel, or the top Google
  Search queries).
- **No properties**: the Google account they signed in with has no Google
  Analytics access. Someone with admin rights adds it in Google Analytics →
  Admin → **Property access management** (Viewer is enough), or they press
  Reconnect on the card and sign in with the account that has it.
- **No sites, or only unverified ones**: the account isn't a user of the site
  in Search Console. A site owner adds it in Search Console → Settings →
  **Users and permissions** (Restricted is enough to read), or they reconnect
  with the account that has it.
- **A tool says a permission was left unticked**: call `request_connection`
  again and ask them to keep both boxes ticked this time.
- **A tool says an API is turned off**: step 2 wasn't done in the agent
  computer's Google Cloud project. The tool's message gives the link; the note goes away a minute or
  two after pressing **Enable**.

## When something goes wrong

Ask what the card or Google's page says. These messages hold no secrets.

| They see | What to do |
| --- | --- |
| The card: Google does not recognise this client ID and secret pair | Copy both again from the same client (Google Auth Platform → Clients). If a new secret was added, use the new one. |
| The card: Client ID must look like … / Client secret … | Something else was pasted, such as the client's name, or the secret with a space. Copy it again. |
| Google: Error 400: redirect_uri_mismatch | The client's Authorized redirect URIs must hold exactly the card's address, and the client must be a Web application. Fix it, press Save, wait a few minutes, and try again. |
| Google: Error 403: access_denied, the app is being tested / hasn't completed verification | The External app is still in Testing: Publish app on the Audience (対象) page (step 3), or add the account as a test user. |
| Google: Error 403: org_internal | The app is Internal and the account is outside the organization. Sign in with an organization account, or switch the user type (ユーザーの種類) on the Audience page to External and publish. |
| Google: access blocked by their administrator | Their Google Workspace admin allows the app: Admin console → Security → API controls → trust the client by its Client ID. |
| The card: an owner or admin adds the Google Cloud project first | Only an agent computer owner or admin can. They do steps 1–4, then this person signs in. |
| A tool: an API is turned off in the project | Step 2, with the link the tool gives. |

## Adding someone later

The project is the agent computer's, so a colleague who wants their own agent for
this only adds it from Talent and signs in on its card: steps 1–3 don't
repeat. Each agent connects one Google account, and reads only what that
account can see.
