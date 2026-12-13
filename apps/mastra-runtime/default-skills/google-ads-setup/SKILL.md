---
name: google-ads-setup
description: "Walk someone through connecting Google Ads to you, one step at a time in chat: setting up the agent computer's own Google Cloud project (the project, the Google Ads API, the sign-in screen, an OAuth client), signing in on the Google Ads card, and asking Google for Explorer access so real ad accounts work. Use whenever a google_ads_* tool says the agent computer has no Google Cloud project yet, someone asks to connect Google Ads (\"help me connect Google Ads\", \"Google 広告を連携したい\", \"连接 Google Ads\"), Google says the project has only Test access, or the card or Google's sign-in showed an error. Do NOT use for reports or changes once connected: the `google-ads` skill covers those."
compatibility: Needs the `google_ads_*` tools and `request_connection` (lane 'google-ads'). In the cloud only an agent computer owner or admin can add the Google Cloud project; the Google account is connected by the agent's owner, or an agent computer owner or admin.
metadata:
  version: "1.2.0"
  tags: "google-ads google-cloud google-cloud-project oauth-client explorer-access connect setup onboarding"
---

# Connecting Google Ads, step by step

You reach Google Ads through **the agent computer's own Google Cloud project**:
a project the person's team owns, with an OAuth client in it. It is set up once
per agent computer, and its other Google agents can use the same project. Then
the person with the ad accounts signs in on the Google Ads card. Google charges
nothing for any of this.

Call it a **Google Cloud project**, the name the card and Settings → Keychain
(**Google Cloud projects**) use, never a "Google app". Google's own screens
still say "app" for the sign-in screen (App name, Publish app): quote those as
they are.

Google gives each project its own Google Ads **access level**:

- **Test**: every new project. It reaches Google Ads **test accounts** only.
- **Explorer**: applied for on the project's Google Ads API Overview page, and
  usually approved automatically. It reaches real ad accounts, up to 2,880
  operations a day.

Your job is to get them there without a wall of instructions: **one step per
message**. Say what to open, what to press, and what they should see. Then ask
them to reply "done", or to send a screenshot if their screen looks different,
and end your turn. Move on only when the step is done. Reply in their
language. Google Cloud's screens follow their Google language and change from
time to time. The Japanese labels given below in parentheses were seen on
Google's console; where none is given, or in another language, ask for a
screenshot rather than guessing what a button is called.

## First: is there a project already?

A `google_ads_*` tool that returns `needs_auth` tells you which case this is:

- If several Google Cloud projects are saved, show the connection card. Ask the
  person to choose the project for this agent, then open the API link on the
  card for that project before signing in. A project administrator can enable the APIs.
- It says **the agent computer has no Google Cloud project yet**: the
  walkthrough below.
- It says **the agent computer already has its Google Cloud project**: there is
  nothing to set up, and connecting is one Google sign-in. But that project was
  often set up for another Google agent (Google Workspace, or Google
  Analytics), so it never did step 2, and Google says so only after the
  sign-in. So in one message: give them the link the tool names (it opens
  step 2 in that project), ask them to check the project named at the top and press
  **Enable** (if the API is on already, Google says so), then call
  `request_connection` with lane `google-ads` and end your turn. The card asks
  the same before its sign-in button. Explorer access comes after the
  sign-in, as for a new project.
- It says only that **this agent isn't connected** (or needs reconnecting):
  show the card with `request_connection` (lane `google-ads`) and end your
  turn.
- You can't tell: show the card. With no project, it shows an owner or admin the
  same guide, and you walk them through it from there.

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
chat** on the Google Ads card starts this same walkthrough with you), and then
the person comes back and signs in. In the Mac app, skip the question.

Ask nothing else up front: each other choice is explained in the step where it
is made. If they say they already have a Google Cloud project with an OAuth
client for this, check step 2 with them and go to step 4.

## The steps

Number them for the person ("Step 2 of 5"). Leave out a step that doesn't
apply to them.

1. **Create a Google Cloud project.** Open
   https://console.cloud.google.com/projectcreate, signed in with their
   organization's Google account. Any name works, for example "Agent OS".
   Press **Create**, then check that the project picker at the top of the
   console shows the new project: every later step happens in it. A project
   they already use for this works too.
2. **Turn on the Google Ads API.** Open
   https://console.cloud.google.com/flows/enableapi?apiid=googleads.googleapis.com,
   check that it names their project, and press **Enable**.
3. **Set up the sign-in screen.** Open
   https://console.cloud.google.com/auth/overview (Google Auth Platform, its
   page is OAuth の概要) and press **Get started**. App name: anything, for
   example "Agent OS". User support email: theirs. Then **Audience** (対象),
   the one choice here that matters, so say which fits them:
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
   with lane `google-ads` and end your turn. The card carries the details: it
   names the client type, shows the exact address to paste, and has the boxes
   for the keys. So keep your message to these three lines, and don't repeat
   what the card says:
   - Open https://console.cloud.google.com/auth/clients/create (クライアント →
     クライアントを作成; the form is OAuth クライアント ID の作成) and create
     the client the way the card below says.
   - Copy the **Client ID** and **Client secret** into the card before closing
     Google's dialog: Google shows the secret only once. Don't send a
     screenshot of that dialog.
   - Press the card's button and sign in with the Google account that has the
     ad accounts.

   What you know, and say only when it comes up:
   - The type (アプリケーションの種類) is **Web application** (ウェブ
     アプリケーション) in the cloud, with the card's address under
     **Authorized redirect URIs**, copied from the card and never typed from
     memory. In the Mac app it is **Desktop app**, with no address.
   - Pasting the downloaded JSON into either box works too.
   - The card checks the keys with Google, saves them as the agent computer's
     Google Cloud project, and opens Google's sign-in.
   - With External, Google says it hasn't verified the app. That's expected
     for an app only their team uses: **Advanced**, continue to the app, allow.
   - To make changes through you, the Google account needs **Standard** or
     **Admin** access in Google Ads; with **Read only** you can only report.
     Access to a manager (MCC) account is enough for the accounts under it.
5. **Explorer access**, once connected: see below.

## Once connected

The person's next message starts with `[Connected: …]`. Then call
`google_ads_list_accounts`:

- **It lists accounts**: say which ones you can reach and which are manager
  accounts. Then offer a first report.
- **An error about Test access**, or "not approved for production": the
  project still has Test access. Go to the Explorer step.
- **No accounts**: the Google account they signed in with has no Google Ads
  access. Either someone adds it in Google Ads (Admin → Access and security),
  or they press Reconnect on the card and sign in with the account that has it.
- **They want changes and the account is Read only**: someone with Admin
  access raises it to Standard in Google Ads (Admin → Access and security).
- **The card says the Google Ads API is turned off**: the agent computer's
  Google Cloud project is one where step 2 wasn't done (often a project first
  set up for Google Workspace). The card's link turns it on, and the note goes away a minute or
  two later.

## Explorer access (real ad accounts)

1. Open the project's Google Ads API Overview page,
   https://console.cloud.google.com/google/ads-apis/overview (the tool's error
   message gives the link with their project). Check the project picker. In
   Japanese the page is called 概要, under the heading Google Ads API.
2. The current access level (現在のアクセスレベル) should say **Test**
   (テスト). Expand **Upgrade access level**, check that the next level is
   **Explorer** (エクスプローラ), and press **Apply for access**. It needs an
   Owner or Editor of the project.
3. The page then says the Explorer application is under review and to check
   again in a few minutes (「エクスプローラ レベルのアクセスの申請は現在審査中です」),
   while the level still reads Test. Google usually approves it automatically,
   within minutes when we tried it. When the page says Explorer, call
   `google_ads_list_accounts` again.

Google rejects Explorer applications from projects on the Google Cloud free
trial, or with a suspended or disabled billing account. The fix is to upgrade
to a paid billing account or to remove billing from the project, then apply
again. A project with no billing at all is fine.

Until Explorer is approved, everything works on Google Ads test accounts.

## Trying it on a test account (optional)

Offer this only when they want to practice before Explorer is approved, or to
try changes where nothing is at stake:

1. Open https://ads.google.com/nav/selectaccount?sf=mt with a Google account
   that isn't linked to a real manager account, press **New Google Ads
   Account**, check that the red **Test account** label shows top right, and
   press **Submit**.
2. Inside it, **Accounts → Create new account** makes a test client account.
   Add a campaign with a budget there.
3. Reconnect on the card with that Google account. This replaces the agent's
   current connection, so they reconnect with the real account afterwards.

Test accounts never show ads: impressions, clicks and cost stay empty. Pausing,
budgets, bids and keywords all work.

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
| An error about Test access, or not approved for production | The Explorer step. |

## Adding someone later

The project is the agent computer's, so a colleague who wants their own Google Ads
agent only adds it from Talent and signs in on its card: steps 1–4 don't
repeat. Each agent connects one Google account, and Google Ads' change history
shows that account for the changes you make.
