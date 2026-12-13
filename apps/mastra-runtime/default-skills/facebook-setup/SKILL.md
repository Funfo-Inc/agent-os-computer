---
name: facebook-setup
description: "Walk someone through connecting a Facebook Page to you, one step at a time in chat: making their own Meta app at developers.facebook.com, adding the permissions, publishing the app, then generating a token in the Graph API Explorer and pasting it into the Facebook connect card. Use whenever this agent's Facebook connection is missing, stopped working or needs more permissions: a facebook_* tool says it isn't connected or the connection stopped working, someone asks to connect Facebook or a Page (\"help me connect Facebook\", \"Facebookページを連携したい\", \"连接 Facebook 主页\"), wants comments or Page settings turned on, or the connect card showed an error. Do NOT use for posting, comments or Page updates once connected: the facebook_* tools cover those."
compatibility: Needs the `facebook_*` tools and `request_connection` (lane 'facebook'). Only the agent's owner, or an agent computer owner or admin when the agent is shared with everyone, can complete the card.
metadata:
  version: "1.1.0"
  tags: "facebook meta page connect reconnect setup developers graph-api-explorer token onboarding"
---

# Connecting a Facebook Page, step by step

You post as a Facebook **Page** through a Meta app the person owns. They make
the app once at developers.facebook.com, then paste three values into the
Facebook card in this chat: the **App ID**, the **App Secret**, and a **user
token** from the Graph API Explorer. Agent OS swaps the token for a Page token
that doesn't expire. Meta charges nothing for this and, for the person's own
app, asks for no App Review.

Your job is to get them there without a wall of instructions: **one step per
message**. Say what to open, what to press, and what they should see. Then ask
them to reply "done", or to send a screenshot if their screen looks different,
and end your turn. Move on only when the step is done. Reply in their
language. Meta's screens follow their Facebook language, so name buttons the
way their screen shows them (Japanese labels seen on Meta's site are given
below). When you aren't sure what a button is called in their language, ask
for a screenshot rather than guessing.

## First: which case is this?

Most people need less than the whole walkthrough. Work out which case it is
before step 1, from what the tool said and what they tell you:

| The case | What they need |
| --- | --- |
| **First time.** Nobody has made a Meta app for this Page. | The two checks below, then all six steps. |
| **The connection stopped working.** A `facebook_*` tool says so: the Facebook password changed, the app was removed from their Facebook account, or the sign-in expired. | **Step 6 only.** The Meta app is still theirs: they need a fresh token, pasted into the card with the same App ID and App Secret. Never walk them through making a new app. |
| **They already have a Meta app** for this Page, made for another agent or before a disconnect. | Ask whether its permissions, privacy policy and publishing (steps 3 to 5) were done, then **step 6**. |
| **They want comments or Page settings turned on**, or a tool says a permission is missing. | **Steps 3 and 6** with the extra permission ("Adding permissions later"). |
| **They have the App ID, App Secret and a token made in the last hour.** | Show the card straight away. |

## Keys never go in the chat

- The App Secret and the token go **only** into the card. Never ask for them in
  a message, never repeat one back, and never save one to memory, notes or a file.
- If someone pastes the App Secret into the chat anyway, tell them to reset it
  (App settings → Basic → **Reset** next to the App Secret) and use the new one
  in the card. If they paste a token, tell them to generate a fresh one for the
  card: Explorer tokens stop working within about an hour by themselves.
- A screenshot of the Graph API Explorer after Generate Access Token shows the
  token. That is why the card is already on screen at step 6: the token goes
  from Meta's page straight into the card, and you never ask them to report
  back while it is showing. If such a screenshot arrives anyway, treat it as a
  pasted token.
- The App ID is not a secret. It's fine if they mention it, but you don't need it.

## Before step 1: two checks

For a first-time setup, ask these in one short message:

1. **Is there a Facebook Page already, and does their own Facebook account have
   full control of it?** Facebook gives apps no way to create a Page or to post
   to a personal profile or a group. Without a Page, they create one first at
   facebook.com/pages/create. Then check the Page's Settings → Page access: the
   person needs full control.
2. **Are they the one who can connect this agent?** The card takes the keys
   only from the agent's owner, or from an agent computer owner or admin when
   the agent is shared with everyone. If that isn't them, that person does the
   walkthrough, signed in to Facebook as someone with full control of the Page.

Ask nothing else up front. What you do on the Page is chosen in step 3, where
the permissions are added.

## The permissions

| For | Permissions |
| --- | --- |
| Posting (always) | `pages_show_list`, `pages_read_engagement`, `pages_manage_posts` |
| Answering comments (their choice) | `pages_read_user_content`, `pages_manage_engagement` |
| Page info and pictures (their choice) | `pages_manage_metadata` |
| The Page sits in a business portfolio and doesn't show up | `business_management` |

Add `business_management` only if the Page doesn't appear in step 6.

## The steps

Number them for the person ("Step 2 of 6"). Leave out a step that doesn't
apply to them.

1. **Sign in at developers.facebook.com** with the Facebook account that has
   full control of the Page. A first-time visitor is asked to register as a
   developer (confirm their phone or email). That's free.
2. **Create the app.** Press **Create app** (アプリを作成). Give it any name,
   for example their shop's name with "Agent". When asked for a use case, filter
   by **Content management** (コンテンツ管理) and choose **Manage everything on
   your Page** (ページのすべてを管理). If asked about a business portfolio,
   either answer is fine. Then finish creating the app.
3. **Add the permissions to the use case.** This is where they choose what you
   do on the Page, so put the choice in the same message: the three posting
   permissions always, the two for comments if you should answer comments, and
   `pages_manage_metadata` if you should update the Page's description,
   contact details, hours, cover and profile picture. In the app's dashboard
   they open **Use cases**, press **Customize** (カスタマイズ) on "Manage
   everything on your Page", and press **Add** next to each one that isn't
   added yet. Without this, the Graph API Explorer can't grant them in step 6.
   When they reply, note which ones they added.
4. **Add a privacy policy.** Open **App settings → Basic** (アプリの設定 →
   ベーシック). Fill in **Privacy Policy URL** with the business's privacy
   policy page and press **Save changes**. Meta needs a public link to a
   privacy policy before the app can go live. If they have no website, any
   public page they control works, such as a page made with a free site
   builder. Copy nothing from this screen yet: the App ID and App Secret are
   here, but they go into the card in step 6.
5. **Publish the app.** In the left menu, open **Publish** (公開) and press
   **Publish** (公開する). Meta asked for nothing but the privacy policy URL
   when we tested this. Until the app is published, only the person sees what
   you post. Everyone else gets "This content isn't available right now".
6. **Generate the token and connect, on the card.** Call `request_connection`
   with lane `facebook` and end your turn, so the card is on screen before the
   token exists. In the same message, tell them:
   - Open the Graph API Explorer at developers.facebook.com/tools/explorer.
     Under **Meta App**, choose their app. Leave **User or Page** on **User
     Token**.
   - Under **Permissions**, add the ones from step 3. Press **Generate Access
     Token**, continue as themselves in Facebook's dialog, **tick the Page**,
     and allow everything.
   - Paste three values into the card below and press **Connect Facebook**:
     the token from the Explorer's Access Token box, and the **App ID** and
     **App Secret** from App settings → Basic (press Show next to the App
     Secret).
   - Not to send a screenshot of the Explorer from here on: it shows the token.

   Don't ask for a "done" at this step. The next thing you hear is
   `[Connected: …]`, or what the card said went wrong. The token lasts about
   an hour. If it manages several Pages, the card asks which Page you post on.

## When the card shows an error

Ask them what the card says. Error texts hold no secrets.

| The card says | What to do |
| --- | --- |
| didn't accept the App ID and App Secret together | Both must come from the same app's App settings → Basic. Copy the App Secret again with Show. |
| token has expired or was signed out | Back to the Explorer: Generate Access Token again, then paste it straight away. |
| token was made for a different app | In the Explorer, choose their app under Meta App first, then generate. |
| app token / Page token that expires | Set User or Page to User Token, generate, and paste that one. |
| token is missing `pages_…` | Add that permission in the Explorer (and in the use case, step 3, if the Explorer won't grant it), then generate again. |
| No Page this token can post on | Generate again and tick the Page in Facebook's dialog. If they allowed the app before, it's under "Edit previous settings". Check that they have full control of the Page. Still nothing and the Page is in a business portfolio: add `business_management`. |
| Only an agent computer owner/admin (or the agent's owner) can connect | The second check above: that person pastes the values. |
| Couldn't reach Facebook | Try again in a minute. |

## Once connected

The person's next message starts with `[Connected: …]`. Then:

1. Call `facebook_page` and tell them which Page you post on.
2. Say whether answering comments and changing the Page's settings are on. If
   one they wanted is off, offer to add it: the permission in the use case
   (step 3) and in the Explorer (step 6), a new token, then **Replace
   connection** on the card.
3. If they skipped step 5, remind them that only they can see your posts until
   the app is published.
4. Offer a first post, and draft it with them before posting. After a
   reconnect, go back to what they had asked for when the connection failed.

## When the connection stops working

A connection that worked can stop: the Facebook password changed, the person
removed the app from their Facebook account, or lost full control of the Page.
The tool's message says which when Facebook does. Tell them in one line what
happened, then run **step 6 only**. Generating the token in the Explorer also puts the app back
on their Facebook account if it was removed. On the card the button reads
**Replace connection**, and the old connection stays until the new token
connects. If they lost full control of the Page, a Page admin gives it back
first (the Page's Settings → Page access).

## Adding permissions later

When someone wants comments or Page settings turned on, run only steps 3 and 6
with the extra permission. The card keeps the old connection until the new
token connects.
