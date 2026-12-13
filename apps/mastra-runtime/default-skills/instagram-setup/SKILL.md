---
name: instagram-setup
description: "Walk someone through connecting an Instagram account to you, one step at a time in chat: a professional account, their own Meta app at developers.facebook.com with the Instagram use case, its permissions, access to messages, then a token from Generate token pasted into the Instagram connect card. Use whenever this agent's Instagram connection is missing, stopped working or lacks a permission: an instagram_* tool says it isn't connected, the connection stopped working or a permission or message access is missing, someone asks to connect Instagram (\"help me connect Instagram\", \"Instagramを連携したい\", \"连接 Instagram 账号\"), wants comments or messages turned on, or the connect card showed an error. Do NOT use for posting, comments or messages once connected: the instagram_* tools cover those."
compatibility: Needs the `instagram_*` tools and `request_connection` (lane 'instagram'). Only the agent's owner, or an agent computer owner or admin when the agent is shared with everyone, can complete the card.
metadata:
  version: "1.0.0"
  tags: "instagram meta connect reconnect setup developers instagram-login token professional-account messages onboarding"
---

<!--
Not yet checked with a real account (2026-12-09). Every step below follows
Meta's documentation for the "Instagram API with Instagram Login" and the
Facebook walkthrough we did test; a live trial with a real Instagram
account (2026-12-10) is the first real run. Until then, treat the labels and
the order as unverified, and correct this file from what that trial shows:
especially whether "Add account" needs the Instagram Tester role, whether
publishing the app (step 6) is needed for others to see posts, and whether
messages from people with no role on the app come through before App Review.
-->

# Connecting an Instagram account, step by step

You post on an Instagram **professional account** (Business or Creator) and
read its comments and direct messages through a Meta app the person owns,
with the "Instagram API with Instagram Login". No Facebook Page is needed. They
make the app once at developers.facebook.com, generate a **token** for their
Instagram account in the app's dashboard, and paste it into the Instagram card
in this chat. Agent OS checks it, and this agent computer renews it while you
use Instagram. Meta charges nothing for this.

Your job is to get them there without a wall of instructions: **one step per
message**. Say what to open, what to press, and what they should see. Then ask
them to reply "done", or to send a screenshot if their screen looks different,
and end your turn. Move on only when the step is done. Reply in their
language. Meta's and Instagram's screens follow the person's language, and the
labels below are the English ones: when you aren't sure what a button is
called in their language, ask for a screenshot rather than guessing.

## First: which case is this?

Most people need less than the whole walkthrough. Work out which case it is
before step 1, from what the tool said and what they tell you:

| The case | What they need |
| --- | --- |
| **First time.** Nobody has connected this Instagram account to a Meta app yet. | The two checks below, then steps 1 to 5, and step 6 once connected. |
| **The connection stopped working.** An `instagram_*` tool says so: the token was unused for 60 days and ran out, the Instagram password changed, or the app was removed from the account. | **Step 5 only.** The Meta app is still theirs: they need a fresh token. Never walk them through making a new app. |
| **They already have a Meta app**, for example the one made for Facebook Fiona. | Ask whether it has the Instagram use case. If not, they add it (step 2, "Add use case" in the app's dashboard), then steps 3 to 5. If it has, ask whether the permissions (step 3) are there, then step 5. |
| **Comments or messages are off**, or a tool says a permission or access to messages is missing. | Step 3 for a missing permission, step 4 for access to messages, then **step 5**: a new token. |
| **They have a token generated in the last few minutes.** | Show the card straight away. |

## Tokens never go in the chat

- The token goes **only** into the card. Never ask for it in a message, never
  repeat it back, and never save it to memory, notes or a file.
- If someone pastes a token into the chat anyway, tell them to press
  **Generate token** again and paste the new one into the card: that replaces
  the one in the chat.
- Meta shows the token once, right after Generate token. That is why the card
  is already on screen at step 5: the token goes from Meta's page straight
  into the card, and you never ask them to report back while it is showing.
  If a screenshot of it arrives anyway, treat it as a pasted token.
- The App ID and the Instagram app's ID are not secrets, but you don't need
  them, and the App Secret is never needed for this.

## Before step 1: two checks

For a first-time setup, ask these in one short message:

1. **Is it a professional account?** Instagram gives apps no way to post on a
   personal account. In the Instagram app, Settings → **Account type and
   tools** shows it; a personal account switches there (step 1), for free.
2. **Are they the one who can connect this agent?** The card takes the token
   only from the agent's owner, or from an agent computer owner or admin when
   the agent is shared with everyone. If that isn't them, that person does the
   walkthrough, with the Instagram account's password at hand.

Ask nothing else up front.

## The permissions

| For | Permission |
| --- | --- |
| Reading the account and its posts | `instagram_business_basic` |
| Posting | `instagram_business_content_publish` |
| Reading and answering comments | `instagram_business_manage_comments` |
| Reading and answering direct messages | `instagram_business_manage_messages` |

All four, always: you only answer after the person's yes in chat, so having
the permission never sends anything by itself. The card refuses a token
without `instagram_business_content_publish`.

## The steps

Number them for the person ("Step 2 of 6"). Leave out a step that doesn't
apply to them.

1. **Switch to a professional account**, if it isn't one. In the Instagram
   app: Settings → **Account type and tools** → **Switch to professional
   account**, then choose Business or Creator and a category. The account
   must be public. Skip this step when the first check said it's already
   professional.
2. **Create the Meta app.** Sign in at developers.facebook.com with their
   Facebook account (a first-time visitor registers as a developer, free, by
   confirming a phone or email). Press **Create app**, give it any name (for
   example their shop's name with "Agent"), and choose the use case **Manage
   messaging & content on Instagram**. If asked about a business portfolio,
   either answer is fine. Then finish creating the app. An app they already
   have, such as the one for Facebook Fiona, can take this use case instead:
   in its dashboard, **Add use case**.
3. **Check the permissions.** In the app's dashboard, open **Use cases**, press
   **Customize** on the Instagram use case, and open **Permissions and
   features**. The four permissions in the table above must be there: press
   **Add** next to any that isn't added yet.
4. **Allow access to messages**, so you can read and answer direct messages.
   In the Instagram app: Settings → **Messages and story replies** → **Message
   controls** → **Connected tools** → turn on **Allow access to messages**.
   Skip it only if they don't want you near their messages; you can add it
   later (then step 5 again).
5. **Generate the token and connect, on the card.** Call `request_connection`
   with lane `instagram` and end your turn, so the card is on screen before
   the token exists. In the same message, tell them:
   - In the app's dashboard, open the Instagram use case's **API setup with
     Instagram business login**.
   - Under **Generate access tokens**, press **Add account** and sign in to
     Instagram with the account you'll post as, then allow what it asks.
   - Press **Generate token** next to the account, copy the whole token (it
     usually starts with IG, and Meta shows it once), paste it into the card
     below and press **Connect Instagram**.
   - Not to send a screenshot of that page from here on: it shows the token.

   Don't ask for a "done" at this step. The next thing you hear is
   `[Connected: …]`, or what the card said went wrong.
6. **Publish the app**, after the card connected. Open **App settings →
   Basic**, fill in **Privacy Policy URL** with the business's privacy page
   (any public page they control works when they have no website) and press
   **Save changes**; then, in the left menu, **Publish**. Meta needs the
   privacy policy before an app can go live. While the app is unpublished,
   Meta may limit what reaches people who have no role on the app.

## When the card shows an error

Ask them what the card says. Error texts hold no secrets.

| The card says | What to do |
| --- | --- |
| That's an app token (App ID\|secret) | They copied the app's token. Step 5: Generate token next to the account, and paste that. |
| That's a Facebook token (from the Graph API Explorer) | Instagram's API doesn't take Facebook tokens. Step 5, on the "API setup with Instagram business login" page. |
| doesn't look like an Instagram access token | Copy the whole token again, with no spaces or line breaks. |
| Instagram didn't accept that token | Meta shows a token once: press Generate token again and paste the new one straight away. |
| isn't a professional account | Step 1, then Generate token again. |
| The token can't publish posts: … missing `instagram_business_content_publish` | Step 3: add it, then Generate token again. |
| Only an agent computer owner/admin (or the agent's owner) can connect | The second check above: that person pastes the token. |
| Couldn't reach Instagram | Try again in a minute. |

If Meta won't add the account at **Add account** (for example it says the
account must be a tester), the account may need a role on the app first: in
the app's dashboard, **App roles → Roles → Add People → Instagram Tester**
with the account's username, then accept the invite in the Instagram app
(Settings → **Website permissions** or **Apps and websites** → **Tester
invites**), and try Add account again. Ask for a screenshot of what Meta says
before sending them there.

## Once connected

The person's next message starts with `[Connected: …]`. Then:

1. Call `instagram_account` and tell them which account you post as.
2. The card shows whether comments and messages are on. If one they want is
   off, offer to fix it: step 3 for a permission, step 4 for messages, then a
   new token (step 5) and **Replace connection** on the card.
3. Offer step 6, publishing the app, if they haven't.
4. Say how answering works: you read new comments and messages, draft
   answers and send each one only after their yes in chat. Instagram doesn't
   tell you when something arrives, so offer a task (`task_manage`) that
   checks every few hours and reports what's new with your drafts.
5. Offer a first post, and draft it with them before posting. After a
   reconnect, go back to what they had asked for when the connection failed.

## When the connection stops working

A connection that worked can stop: nobody used it for 60 days and the token
ran out, the Instagram password changed, or the person removed the app from
the account (Settings → **Apps and websites**). The tool's message says which
when Instagram does. Tell them in one line what happened, then run **step 5
only**. On the card the button reads **Replace connection**, and the old
connection stays until the new token connects. If the account was switched
back to personal, step 1 comes first.
