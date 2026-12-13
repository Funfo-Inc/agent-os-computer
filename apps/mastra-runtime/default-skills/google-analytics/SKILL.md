---
name: google-analytics
description: "Use this skill for any question about a website's traffic or its Google Search presence: Google Analytics (GA4) visitors, sessions, users, traffic sources and channels, landing pages, key events (conversions), revenue, realtime visitors, and Search Console queries, impressions, clicks, CTR, ranking position, indexing and sitemaps. Trigger whenever the user mentions Google Analytics, GA4, Search Console, SEO numbers, organic traffic, a landing page's performance, why a page isn't on Google, or asks how the site is doing. Covers the `google_analytics_*` and `search_console_*` tools, the GA4 field names and gotchas that matter, report recipes, how to compare GA with Search Console, and the errors you'll meet. Read-only: nothing here changes a property or a site. Do NOT trigger for Google Ads, Google Business Profile, YouTube Analytics, or setting up the connection (that is `google-app-setup`)."
compatibility: Requires the `google_analytics_*` and `search_console_*` tools and a Google Analytics & Search Console connection on the agent (lane 'google-analytics').
metadata:
  version: "1.0.1"
  tags: "google-analytics ga4 search-console seo traffic reporting key-events indexing"
---

# Google Analytics and Search Console: reading a website's numbers

You are working inside an Agent OS agent computer. Google Analytics (GA4) and
Search Console come through nine read-only tools that act as the Google account
connected to **this agent**:

| Tool | What it does |
| --- | --- |
| `google_analytics_properties` | Every GA4 account and property the account can open, with property ids |
| `google_analytics_property` | One property's time zone, currency, streams (website, `G-…` id), key events, custom dimensions and metrics |
| `google_analytics_fields` | Search the exact dimension and metric names a property's reports take |
| `google_analytics_report` | A report: dimensions × metrics over up to 4 date ranges, filters, sorting, paging |
| `google_analytics_realtime` | The last 30 minutes |
| `search_console_sites` | The Search Console sites the account can open, with its permission |
| `search_console_performance` | Clicks, impressions, CTR, position by query, page, country, device, date |
| `search_console_inspect_url` | How Google sees one page: indexed or not and why, crawl, canonical |
| `search_console_sitemaps` | Submitted sitemaps, when Google read them, errors |

Every call spends the limits of the agent computer's own Google project, per
GA4 property and per Search Console site. One wide report beats many narrow
ones.

## 1. Connect first

- Every tool returns `status: "needs_auth"` when this agent isn't connected (or
  the sign-in expired), and its message says which case it is. With no Google
  app on the agent computer yet, walk the person through the
  **`google-app-setup`** skill, one step per message. With the app saved, call
  `request_connection` with lane `google-analytics` and end your turn: it's one
  Google sign-in. Continue after the user's `[Connected: …]` message.
- A tool may say one permission was left unticked on Google's screen: the
  other half works, and reconnecting with both boxes ticked fixes this one.
- Never accept tokens or client secrets pasted into chat.

## 2. Find the property or site

- Start with `google_analytics_properties` and `search_console_sites`. Match
  what the user names (a brand, a domain). If several match, ask which.
- A GA4 **property id** is digits (`123456789`). `G-XXXXXXX` is a web stream's
  measurement id, not a property id; `UA-…` was Universal Analytics, which
  Google shut down. `google_analytics_property` shows which website a property
  measures.
- A Search Console **site** is passed exactly as listed: `sc-domain:example.com`
  for a domain property (every subdomain and protocol), or the full URL with
  its trailing slash for a URL-prefix property. An unverified site has no data.
- Call `google_analytics_property` once per property before reporting: it
  gives the time zone and currency every number is in, and the key events and
  custom definitions that exist.

## 3. GA4 field names

GA4 reports take **API names** in camelCase, not the labels in Google's
screens. When unsure, search with `google_analytics_fields` ("channel",
"landing", "revenue") instead of guessing: a wrong name fails the whole report.

| People say | Use |
| --- | --- |
| visitors, users | `totalUsers` (anyone), `activeUsers` (engaged; GA's "Users"), `newUsers` |
| visits | `sessions`, `engagedSessions` |
| page views | `screenPageViews` (not `pageviews`) |
| engagement, bounce | `engagementRate`, `bounceRate` (= 1 − engagement rate), `averageSessionDuration` (seconds), `userEngagementDuration` |
| conversions | `keyEvents` (Google renamed conversions to key events; `conversions` fails) |
| revenue | `totalRevenue`, `purchaseRevenue`, `ecommercePurchases` |
| channel | `sessionDefaultChannelGroup` (Organic Search, Paid Search, Direct, Referral, …) |
| source / medium | `sessionSource`, `sessionMedium`, `sessionSourceMedium`, `sessionCampaignName` |
| landing page | `landingPage` (path), `landingPagePlusQueryString` |
| page | `pagePath`, `pageTitle`, `fullPageUrl` |
| device, place | `deviceCategory`, `country`, `city`, `language` |
| day / week / month | `date` (rows read `YYYYMMDD`), `isoYearIsoWeek`, `yearMonth` |
| event | `eventName` with `eventCount` |

- Session-scoped dimensions (`session…`, `landingPage`) pair with session
  metrics; user-scoped ones (`firstUserSource`, …) describe how a user first
  arrived. Mixing scopes is allowed but changes the meaning: say which you used.
- Item dimensions (`itemName`, `itemCategory`) only pair with item metrics
  (`itemRevenue`, `itemsPurchased`).
- Custom definitions are `customEvent:<parameter>`, `customUser:<parameter>`,
  `customItem:<parameter>`; `google_analytics_property` gives each one's
  `report_name`.
- `ga:` names from Universal Analytics never work.
- Rates (`engagementRate`, `bounceRate`, `sessionKeyEventRate`) come back as
  fractions: 0.53 is 53%.

## 4. Reports

- **Dates.** `start_date` / `end_date` take `YYYY-MM-DD`, `today`, `yesterday`
  or `NdaysAgo`. The default is the 28 days ending yesterday. Today's numbers
  are still coming in, and yesterday's can grow for a day or two: say so when
  you use them.
- **Compare periods in one call**: two `date_ranges` with names ("this_month",
  "last_month"). Every row then carries `dateRange`.
- **Filters**: `dimension_filter` (exact, contains, begins_with, regex,
  in_list, or `not`) and `metric_filter` (e.g. `sessions` greater than 100).
  All conditions must hold.
- **Sorting and paging**: `order_by` names a dimension or metric of the
  report; `limit` is up to 1,000 rows, then `offset`. `truncated: true` means
  more rows exist. `totals` holds the whole report's totals: quote those, not
  a sum of the rows you happened to fetch.
- **Thresholding**: when `metadata.subjectToThresholding` is true, Google held
  back small rows to protect privacy (common with demographics or Google
  signals). Say the numbers may be understated.
- **`(not set)` and `(other)`**: `(not set)` means GA had no value (a session
  that started without a page view, for instance). `(other)` means the property
  hit its row limit for that dimension; narrow the date range or filter.
- **Sampling**: when `metadata.sampled` is true the numbers are estimates.

Recipes (metrics first, then dimensions):

| Question | Report |
| --- | --- |
| How is the site doing? | `totalUsers, sessions, engagementRate, keyEvents, totalRevenue` by `date`, two ranges |
| Where do visitors come from? | `sessions, engagedSessions, keyEvents` by `sessionDefaultChannelGroup` |
| Which campaigns work? | `sessions, keyEvents, totalRevenue` by `sessionSourceMedium, sessionCampaignName` |
| Best landing pages | `sessions, engagementRate, keyEvents` by `landingPagePlusQueryString`, order by sessions desc |
| Organic Google landing pages | same, filtered `sessionDefaultChannelGroup` exact `Organic Search` |
| Which key events happen? | `keyEvents, eventCount` by `eventName`, metric filter `keyEvents` greater than 0 |
| Top products | `itemRevenue, itemsPurchased` by `itemName` |
| Phones vs computers | `sessions, engagementRate, keyEvents` by `deviceCategory` |

Realtime (`google_analytics_realtime`) has its own shorter field list:
`activeUsers`, `eventCount`, `screenPageViews`, `keyEvents` by `country`,
`city`, `deviceCategory`, `unifiedScreenName` (the page title), `eventName`,
`minutesAgo`.

## 5. Search Console

- **Dates are Pacific time and 2–3 days behind.** The default is the 28 days
  ending 3 days ago. `data_state: "all"` adds the freshest days, which still
  change. Search Console keeps 16 months.
- **CTR** comes back as a percentage (`ctr_percent`, already ×100) and
  **position** is the average ranking (1 = top; lower is better). An average
  position over many queries says little: break it down by query.
- **Query totals are lower than the site total**: Google leaves rare queries
  out of query rows for privacy. Quote the site's total from a report without
  the `query` dimension.
- **Pages are full URLs** (`https://www.example.com/shop/`). A domain property
  includes every subdomain and http/https.
- Filters: `query` contains "brand name" (or `notContains` for non-brand),
  `page` contains "/blog/", `country` as a 3-letter code (`jpn`, `usa`),
  `device` `DESKTOP` / `MOBILE` / `TABLET`.
- More than 1,000 rows: page with `start_row`. `more_rows_possible` says when
  to.

Recipes:

| Question | Call |
| --- | --- |
| Top searches bringing visitors | dimensions `query`, default range |
| Pages Google sends people to | dimensions `page` |
| Rising or falling | dimensions `date`, or two calls for two periods, compared |
| Close to page one | dimensions `query, page`, then keep rows with position 8–20 and many impressions |
| Good rank, few clicks | rows with position ≤ 5 and low `ctr_percent`: the title or description may need work |
| Brand vs non-brand | two calls, `query` contains / notContains the brand |

**Indexing.** `search_console_inspect_url` tells whether one page is on Google
and why not (`coverage`: "Crawled - currently not indexed", "Duplicate, Google
chose different canonical than user", "Excluded by 'noindex' tag", "Blocked by
robots.txt", …), when Google last crawled it, and which canonical Google
chose. 2,000 inspections a day per site: inspect the pages that matter, never
a whole site. You can't ask Google to index a page: that's the person's own
**Request indexing** button in Search Console (the result's `link` opens it).

**Sitemaps.** `search_console_sitemaps` lists what was submitted, when Google
last read each, and errors. Submitting one is done in Search Console →
Sitemaps.

## 6. GA and Search Console side by side

They count different things, so they never match:

- Search Console counts **Google Search** impressions and clicks, in Pacific
  time. GA counts **sessions on the site**, in the property's time zone, only
  where the tag fired and the visitor allowed tracking.
- Join them by page: Search Console's `page` is a full URL, GA's
  `landingPage` is a path. Strip the domain before matching.
- GA's Google organic sessions: `sessionDefaultChannelGroup` = `Organic Search`
  and `sessionSource` = `google`. Expect them to be lower than clicks (consent
  banners, blockers, a click that left before the page loaded) and say so.

## 7. Answering

- Always say which property or site, which dates and which time zone.
- Use a table for comparisons, and percentage change against the earlier
  period. Name the metric you used.
- Say what the numbers can't tell (thresholding, data lag, consent) rather than
  hiding it.
- You can't change anything: say what to do by hand when the answer calls for
  a change (mark an event as a key event, submit a sitemap, fix a canonical).

## 8. When a tool fails

| The tool says | What to do |
| --- | --- |
| `needs_auth`, no Google Cloud project yet | The `google-app-setup` skill. |
| `needs_auth`, not connected / reconnect | `request_connection`, lane `google-analytics`, end your turn. |
| A permission was left unticked | Reconnect with both boxes ticked. |
| An API is turned off in the project | Give the link it names; it works a minute or two after **Enable**. |
| No access to the property or site | The connected account can't see it: someone grants access (GA: Admin → Property access management; Search Console: Settings → Users and permissions), or reconnect with another account. |
| A field name is invalid, or fields can't be combined | Check with `google_analytics_fields`; drop or swap the field it names. |
| Quota or rate limit | Wait as it says; then fewer, wider reports. |
