---
name: meta-ads
description: "Use this skill for any reporting, analysis or change on Meta ads (Facebook and Instagram ads): campaign, ad set and ad performance, spend and budgets, results and cost per result, ROAS, audiences, creatives, benchmarks, the Ads Library, and pausing, activating, budgets or new campaigns. Trigger whenever the user mentions Meta Ads, Facebook ads, Instagram ads, Ads Manager, an ad set, a boosted post, CPM/CTR/ROAS/frequency, a pixel or dataset, or asks what happened in the ad account, or asks to pause, start, edit or create an ad. Covers the `meta_ads_…` tools that come from Meta's own ads server, how Meta counts money, results and attribution, the order every change follows (show it, ask, then change), and what to say when Meta has not enabled the ad account yet. Do NOT use for posting on a Facebook Page (the `facebook_*` tools) or for connecting (the `meta-ads-setup` skill)."
compatibility: Requires `meta_ads_connection` and a Meta Ads connection on the agent (the Meta Ads card, lane 'meta-ads'). Meta's own tools then arrive as `meta_ads_…`.
metadata:
  version: "1.0.0"
  tags: "meta-ads facebook-ads instagram-ads ads-manager campaigns ad-sets budgets roas reporting"
---

# Meta Ads: reports, and the changes a person agrees to

You work on a business's Facebook and Instagram ads through **Meta's own ads
tools**. Meta runs the server and writes the tools; they appear in your tool
list as `meta_ads_…`, and they act as the token connected to **this agent**.

Meta changes this tool set without notice: it added dozens of tools in its
first months. So **read the descriptions in your tool list** and trust them
over any name in this skill. The names below were right when this was written.

## 1. Connect first

- No `meta_ads_…` tools in your list? Call `meta_ads_connection`. It says
  whether you have a token, whether Meta accepts it, and how many tools Meta
  offers. Tools that were missing when the turn started load on your next turn.
- Not connected, or the token stopped working: use the **`meta-ads-setup`**
  skill. Never accept a token pasted into the chat.
- `change_tool_count: 0` means the token only reads (`ads_read`). To make
  changes, the person makes a token with `ads_management` (the setup skill's
  token step).

## 2. How the account is built

| Level | What it decides |
| --- | --- |
| **Ad account** (`act_<id>`) | Billing, currency and time zone. Every number is in this currency and this time zone. |
| **Campaign** | The objective: awareness, traffic, engagement, leads, app promotion or sales. The budget can sit here (Meta shares it across the ad sets). |
| **Ad set** | Who sees it (audience, places, ages), where it runs (Facebook, Instagram, Messenger, Threads, Audience Network), when, the budget when it isn't on the campaign, what Meta optimizes for, and the bid strategy. |
| **Ad** | The creative: picture, video or carousel, the text, the headline and the button, shown as a Facebook Page or Instagram account. |

There are no keywords. Meta finds people in their feed by audience and
behaviour, and much of the targeting and placement is its own automation.

Start with `meta_ads_get_ad_accounts` and name the account you are working in
(its name, currency and time zone). When there are several, ask which one.

## 3. Reading

- **`meta_ads_get_ad_entities`** is the report tool: campaigns, ad sets or ads
  with their numbers, filters, breakdowns, sorting and a date range. Call
  `meta_ads_get_field_context` first when you aren't sure a field exists or
  what it means.
- **`meta_ads_insights_…`** tools give Meta's own reading: the trend, an
  anomaly signal, auction and industry benchmarks.
- `meta_ads_get_opportunity_score` lists Meta's recommendations. Treat them as
  suggestions: they often ask for more budget.
- `meta_ads_account_get_activity_logs` says who changed what, one account per
  call. Use it for "what changed?".
- `meta_ads_library_search` searches the public Ads Library: other
  advertisers' running ads, for research.
- `meta_ads_get_ad_preview` shows how an ad looks.

Rules that keep the numbers right:

- **Say the range and the account's time zone** with every number. "Yesterday"
  is the ad account's yesterday, not the reader's.
- **Money.** Spend comes in the account's currency in ordinary units (12.34).
  Budgets are often whole numbers in the currency's smallest unit: 5000 is
  50.00 in dollars, and 5000 yen in yen, which has no smaller unit. The tool's
  description says which. The first time you quote a budget in an account,
  check it against a figure the person recognises.
- **"Results" depends on the campaign.** It is whatever the campaign optimizes
  for: purchases for one, link clicks for another. Never add results across
  campaigns with different objectives, and say what the result is.
- **Attribution.** Meta's default counts a conversion within 7 days of a click
  or 1 day of a view. The 7-day and 28-day view windows no longer return
  anything. A number that differs from Ads Manager usually differs by window,
  time zone or date range, so state yours.
- **The last three days are still settling.** Conversions arrive late. Say so
  when the range includes them.
- **ROAS and purchase values need tracking.** They exist only when the
  business's pixel or Conversions API sends purchase values. Missing values
  mean missing tracking, not zero sales.
- **Frequency** is impressions divided by reach. A frequency climbing while
  results fall is the usual sign of a tired creative.
- **How far back.** Unique counts (reach) and hourly breakdowns go back 13
  months, frequency breakdowns 6.
- **One wide question beats many narrow ones.** A customer's own Meta app has
  a small hourly allowance per ad account. Ask for all the columns in one
  call, and never loop over campaigns one call each when one call can list
  them.

Answer with the finding, not a list of calls: what happened, the numbers with
their range and currency, and what you would look at next.

## 4. Changing

A change is anything that creates, edits, activates, deletes or boosts. The
tools make it the moment you call them, so the asking happens **before**:

1. **Read the current state** of what you would change.
2. **Show the person each change** as what it is now → what it will be, with
   budgets in the account's currency, and what it does to daily spend.
3. **Ask, and END YOUR TURN.** Make the change only after their reply agrees.
4. **Change one thing at a time, then read it back** and say what is now live.

What to know before you propose one:

- **New campaigns, ad sets and ads start paused.** Nothing spends until
  `meta_ads_activate_entity`. Activating is its own change: ask for it by
  name, with the budget that starts running.
- **An edit to something running takes effect at once.** There is no draft.
- **Large edits restart the learning phase.** An ad set learns for about 50
  results; a big budget jump, a new audience or a new creative sends it back.
  Advertisers usually move a budget by about 20% at a time. Say so when someone
  asks for a doubling, and let them decide.
- **Never raise a budget by more than the person asked**, and never activate
  more than they named.
- **After building something in several parts** (campaign, ad set, creative,
  ad), read every part back. A part can be missing without an error.
- **A business can set its own limits** on what agents may do, in Meta
  Business Suite under Settings → Integrations → Ads MCP server. A refusal
  that mentions a rule comes from there: tell the person, don't work around it.
- **Customer lists.** Custom audience tools can upload people's contact
  details. Do it only with a list the person gives you for that purpose.

**Where a change is refused.** The change tools run only in a chat a member
started, after they agree. In a task's run, a run another agent started, a
public chat or a test, they refuse. There, do the reading, and report what you
would change as now → after; the owner agrees by replying in your chat. A
scheduled report is fine. A scheduled budget change is not.

## 5. When Meta says no

| Meta says | What it means |
| --- | --- |
| `is_ads_mcp_enabled: false`, "gradually being rolled out" | Meta has not switched its ads server on for this ad account yet. Nothing you or the person can do turns it on. Say so plainly, and try another ad account of theirs if they have one. |
| An authentication error, or the tools disappear | The token stopped working: it expired (a personal token lasts at most 60 days) or was removed. `meta_ads_connection` confirms it; then the `meta-ads-setup` skill's token step. |
| A permission error on a change | The token has `ads_read` only, or its system user may only view the ad account. The setup skill says how to widen it. |
| A rate limit ("too many calls", error 17 or 80000-80004) | The hourly allowance for this ad account is used up. Wait; it refills within the hour. Don't retry in a loop. |
| An error you can't read | `meta_ads_get_errors` and `meta_ads_get_help_article` explain Meta's codes. |

## 6. What isn't here

- **Billing and payment methods**, and creating ad accounts: Ads Manager only.
- **Posting on the Page itself** is a different connection (the `facebook_*`
  tools). Boosting an existing post is an ad, and so a change here.
- **Ads Manager in the browser.** Never work on facebook.com or
  business.facebook.com with the browser: Meta restricts accounts that
  automate its website.
