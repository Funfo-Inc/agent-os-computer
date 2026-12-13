---
name: meta-ads-setup
description: "Walk someone through connecting Meta Ads (Facebook and Instagram ads) to you, one step at a time in chat: adding the ads use case to their own Meta app at developers.facebook.com, making a system user with the Employee role in Meta Business Suite, giving it the ad accounts, then generating a token and pasting it into the Meta Ads connect card. Use whenever this agent's Meta Ads connection is missing or stopped working: `meta_ads_connection` says it isn't connected or Meta refused the token, someone asks to connect Meta Ads, Facebook ads or Instagram ads (\"help me connect Meta Ads\", \"Meta広告を連携したい\", \"连接 Meta 广告\"), wants changes turned on for a read-only connection, or the connect card showed an error. Do NOT use for reports or changes once connected: the `meta-ads` skill covers those."
compatibility: Needs `meta_ads_connection` and `request_connection` (lane 'meta-ads'). Only the agent's owner, or an agent computer owner or admin when the agent is shared with everyone, can complete the card.
metadata:
  version: "1.0.0"
  tags: "meta-ads facebook-ads connect reconnect setup developers system-user token onboarding"
---

# Connecting Meta Ads, step by step

You reach a business's ads through Meta's own ads server, signed in with **one
access token** from a Meta app the person owns. They add one use case to the
app, make a system user in their business, and paste its token into the Meta
Ads card in this chat. Meta charges nothing for this, and for an app that
works on the person's own business it asks for no App Review.

Your job is to get them there without a wall of instructions: **one step per
message**. Say what to open, what to press, and what they should see. Then ask
them to reply "done", or to send a screenshot if their screen looks different,
and end your turn. Move on only when the step is done. Reply in their
language. Meta's screens follow their Facebook language and Meta moves its
menus often, so when a button isn't where this says, ask for a screenshot
rather than guessing.

## First: which case is this?

| The case | What they need |
| --- | --- |
| **First time.** No Meta app has the ads use case. | The checks below, then all six steps. |
| **The token stopped working.** `meta_ads_connection` says Meta refused it: it expired, or the system user or the app was removed. | **Step 6 only**: a new token from the same system user, pasted into the card. Never walk them through making a new app. |
| **They already have a Meta app**, made for a Facebook Page agent or anything else. | **Step 2** adds the ads use case to that app. Then steps 3 to 6. |
| **They want changes turned on**, and the connection only reads. | Steps 3, 5 and 6 with `ads_management` and "Manage campaigns". |
| **They already have a token** with the right permissions. | Show the card straight away. |

## Tokens never go in the chat

- The token goes **only** into the card. Never ask for it in a message, never
  repeat one back, and never save one to memory, notes or a file.
- If someone pastes a token into the chat anyway, tell them to revoke it (in
  Business settings, select the system user and press **Revoke tokens**) and
  generate a new one for the card.
- A screenshot taken after **Generate token** shows the token. That is why the
  card is on screen before step 6 produces it. If such a screenshot arrives,
  treat it as a pasted token.

## Before step 1: three checks

Ask these in one short message:

1. **Is there a business portfolio (Meta Business Suite) that owns the ad
   account, and are they an admin of it?** System users exist only inside a
   business portfolio, and only an admin can make one. An ad account that lives
   on a personal Facebook profile has to be added to a business portfolio
   first (Business settings → Accounts → Ad accounts → Add).
2. **Should you only read reports, or also make the changes they agree to?**
   Reading needs `ads_read`; changes need `ads_management`. They can start
   with reading and widen it later.
3. **Are they the one who can connect this agent?** The card takes the token
   only from the agent's owner, or from an agent computer owner or admin when
   the agent is shared with everyone.

Say one thing up front, so nobody is surprised later: Meta is switching its
ads server on account by account. If their ad account isn't switched on yet,
the connection will work but Meta will answer that the account isn't enabled,
and nothing on either side can change that.

## The permissions

| For | Permissions on the token |
| --- | --- |
| Always | `ads_mcp_management` |
| Reports only | `ads_read` |
| Reports and changes | `ads_management` (in place of `ads_read`) |
| Product catalogs (their choice) | `catalog_management` |
| Pages and Instagram accounts the ads run as (their choice) | `pages_show_list`, `instagram_basic`, `business_management` |

Start with the first two or three. Add the others only when a tool says one
is missing.

## The steps

Number them for the person ("Step 2 of 6"). Leave out a step that doesn't
apply to them.

1. **Sign in at developers.facebook.com** with the Facebook account that is an
   admin of the business portfolio. A first-time visitor is asked to register
   as a developer (confirm their phone or email). That's free.
2. **Add the ads use case to an app.**
   - No app yet: press **Create app** (アプリを作成). Give it any name, for
     example the business's name with "Agent". When asked for a use case, look
     under **Ads and monetization** (広告と収益化) and choose **Create and
     manage ads with ads MCP server**. When asked for a business portfolio,
     choose the one that owns the ad account. Then finish creating the app.
   - An app already exists: open it, go to **Use cases** (ユースケース), press
     **Add use cases**, and add the same one. If Meta doesn't offer it for
     that app, create a new app as above.
3. **Check the permissions on the use case.** In the app's dashboard, open
   **Use cases**, press **Customize** (カスタマイズ) on the ads use case, and
   make sure `ads_mcp_management` and `ads_read` are added (and
   `ads_management` if you should make changes). Press **Add** next to any
   that isn't.
4. **Make a system user.** Open business.facebook.com → **Settings**
   (Business settings) → **Users** → **System users** (システムユーザー) →
   **Add**. Any name works, for example "Agent OS". For the role choose
   **Employee** (社員). This matters: Meta's ads server refuses the token of a
   system user with the Admin role.
5. **Give the system user the ad accounts.** Select the system user, press
   **Assign assets** (アセットを割り当てる), choose **Ad accounts**, tick the
   accounts you should work on, and set **View performance** for reports only
   or **Manage campaigns** for changes. If the app isn't listed under **Apps**
   in the same dialog, add it to the business first (Accounts → Apps → Add,
   with the App ID from the app's dashboard), then assign it too.
6. **Generate the token and connect, on the card.** Call `request_connection`
   with lane `meta-ads` and end your turn, so the card is on screen before the
   token exists. In the same message, tell them:
   - Select the system user and press **Generate token** (トークンを生成).
   - Choose the app from step 2. For the expiry choose **Never** (無期限).
   - Tick the permissions from the table above, press **Generate token**, and
     copy it. Meta shows it only once.
   - Paste it into the card below and press **Connect Meta Ads**.
   - Not to send a screenshot from here on: it shows the token.

   Don't ask for a "done" at this step. The next thing you hear is
   `[Connected: …]`, or what the card said went wrong.

## A quicker try, for a look before the full setup

Someone who wants to see it work before making a system user can use a
personal token: at developers.facebook.com/tools/explorer choose their app,
leave **User Token**, add the permissions, and press **Generate Access
Token**. It lasts about an hour, or 60 days after **Extend Access Token** in
the Access Token Debugger. Say clearly that it will stop working, and that the
system user's token is the one to keep.

## When the card shows an error

Ask them what the card says. Error texts hold no secrets.

| The card says | What to do |
| --- | --- |
| doesn't look like a Meta access token | They pasted something else (the App Secret, or an "app token" with a `|` in it). The token starts with `EAA`. Generate it again and paste it whole. |
| Meta's ads server did not accept this token | The usual causes, in order: the system user has the Admin role (make one with **Employee**); the token lacks `ads_mcp_management`; the app has no ads use case (step 2); the token expired. |
| accepted the token but offered no tools | The token lacks `ads_read` or `ads_management`. Step 3, then a new token in step 6. |
| Only an agent computer owner/admin (or the agent's owner) can connect | The third check above: that person pastes the token. |
| Couldn't reach Meta | Try again in a minute. |

## Once connected

The person's next message starts with `[Connected: …]`. Then:

1. Call `meta_ads_connection`. It says how many tools Meta offers and whether
   any of them makes changes.
2. Call `meta_ads_get_ad_accounts` and tell them which ad accounts you reach.
   None listed: the system user wasn't given the ad account (step 5).
3. If Meta answers that an account isn't enabled yet (`is_ads_mcp_enabled:
   false`), say what that is: Meta's rollout, not a mistake in their setup.
   Offer to try another ad account, and to check again another day.
4. Offer a first report: last 7 days by campaign, with spend and results.

## Widening or narrowing it later

- **Turn changes on:** `ads_management` on the use case (step 3), **Manage
  campaigns** on the ad accounts (step 5), a new token (step 6), then
  **Replace token** on the card.
- **Back to reports only:** a new token with `ads_read` and without
  `ads_management`, then **Replace token**.
- **More ad accounts:** step 5 only. The token stays the same.
- **Ending it:** **Remove connection** on the card forgets the token here. To
  make the token itself useless, press **Revoke tokens** on the system user.
