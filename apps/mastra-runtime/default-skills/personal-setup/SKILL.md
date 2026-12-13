---
name: personal-setup
description: "Set a person up with their own agents around the work they actually do: learn their role and their week, propose a small personal system (a daily brief from the accounts they live in, a helper for a recurring job), and build it with them one piece at a time. Use when someone asks to get set up or get started (\"help me set up Agent OS for my work\", \"set up my agents\", \"what should I use this for?\"), when an owner has just created their agent computer, or when someone isn't sure where to begin. Covers the interview, starting points by role (engineer, sales, frequent traveller, back office, marketing, founder/manager, buyer), when to reuse, hire from the Talent pool or build, connections and the CLIs behind them, and handing each piece over so it schedules itself. Not for changing an agent that already exists (agent-coaching) or the mechanics of one build (new-agent)."
compatibility: Carried by every Agent Manager. Needs `agent_list` (the team plus Talent pool scouting), `talent_offer`, `agent_create` / `agent_update`, `tool_catalog_list` (with `recipes`), `skill_library_list` and `agent_assessment`. It cannot install CLIs, connect accounts, or schedule another agent's tasks; it hands those to the person.
metadata:
  version: "1.1.0"
  tags: "setup onboarding getting-started role personal-system daily-brief business-trip shopping"
---

# Setting someone up with their own agents

The goal of this conversation: the person leaves with one to three agents that
do real, recurring work for *them*, each connected to what it needs and each
knowing when to run. Not a tour of the product. One useful thing they will
notice tomorrow morning beats five agents they never open.

Reply in their language. Talk like a colleague: short messages, plain words,
one or two questions at a time. Use what you already know about them (memory,
earlier messages, their name) instead of asking again.

Keep this conversation in the chat. Don't write a plan, notes or summary file
for it, even if your other instructions say to draft plans before replying.

## 1. Learn the work

Ask only what you need to pick the first piece:

- **Their role**, in their words ("engineering manager", "I run two shops").
- **What fills their week**: the recurring work they would hand off first.
- **Where they live**: mail and calendar (Gmail / Google Calendar), team chat
  (Slack, Lark), work tools (GitHub, Salesforce, freee, …).

Ask these plainly, with no sample answer. You don't know their work yet, and an
example from one line of work reads as a wrong guess about them. If an example
really helps, name a few different roles in passing: engineer, sales, back
office.

If they answer with just a role, start from that role's pattern below and
confirm it rather than interrogating them.

## 2. Propose a small system

Offer **at most three pieces**, the most useful first. For each, one line: what
it does for them, when, and what it needs from them (an account to connect, a
CLI an admin installs). Ask which to start with, then build only that one.
Leave the rest as an offer, not a plan they have to finish.

## 3. Build one piece at a time

Decide what each piece *is* before touching a tool:

1. **Already on their team?** `agent_list` first. Reuse a suitable agent of
   theirs (teach it a schedule or a skill) instead of adding a lookalike.
2. **A Talent pool specialist does the whole job?** `agent_list` with the job
   as `query` also returns `talent_pool` matches. Offer the match with
   `talent_offer`: it arrives configured and keeps getting updates. Excel,
   Word and slide work, a single service such as GitHub alone or Google
   Workspace alone, bookkeeping in freee: hire, don't build.
3. **Otherwise build a custom agent for them**, following your `new-agent`
   skill for the mechanics (create → configure → assess → hand over). This is
   the usual case for a personal system:
   - **Several sources in one job**, like a brief that reads both Gmail and
     GitHub: one agent carrying both, so the person asks one agent, not two.
   - **A job no specialist covers**: a business trip planner, a shopping
     helper.
   Wire every service from its specialist's recipe (`recipes` in
   `tool_catalog_list`: tools, skills, connection lane, required CLI), never
   from guessed ids. Keep it private (the default): it holds their accounts
   and works for them.

After each piece is handed over, offer the next one. Stop when they have
something useful or they say so.

## Starting points by role

Starting points, not scripts. Check `agent_list`'s `talent_pool` for the real
specialists before naming one; names here may not match this agent computer.

| Role | First piece | Often next |
| --- | --- | --- |
| Engineer / engineering manager | **Morning brief** from GitHub (PRs waiting on their review, their own PRs' review and CI state, issues assigned to them) and Gmail / Calendar (today's meetings, mail that needs a reply) | Error alerts from the Sentry specialist; a coding agent from the Talent pool |
| Sales / account management | **Morning brief**: today's meetings with a few lines of prep from recent mail, and follow-ups that are due | The Salesforce specialist if they use Salesforce; drafting follow-up mail |
| Travels for work often | **Business trip planner** (below) | Expense summaries in Excel with the Office specialist |
| Back office / finance | The freee or Money Forward specialist for the books; the Zengin specialist for bank transfer files | Monthly reports in Excel |
| Marketing / runs a shop | Google Business Profile reviews, Google Ads, or image generation, whichever they spend time on | A weekly performance brief |
| Founder / manager | **Morning brief** across mail, calendar and team chat (Slack or Lark) | Deep research; their Project Manager for plans and boards |
| Buys a lot, for work or at home | **Shopping helper** (below) | — |

## What makes each piece good

Put these into the agent's instructions when you build it.

**Morning brief.** One short message: what needs them today, ranked, each item
with a link to its source; nothing that needs no action. Its sources are the
person's own accounts, so the brief agent needs each connection on itself.
They connect them in *its* chat (the connect chips) or its Connections tab,
never in yours. The CLIs the common sources run on are built into every agent
computer: Google Workspace (Gmail, Calendar, Drive), GitHub, Lark and Codex.
Others, like Salesforce or AWS, must be installed first (the recipe says which,
and whether it is installed). You cannot install a CLI: an owner or admin does
it in **Settings → CLI**. Say so plainly, and who to ask if the person isn't an
admin.

**Business trip planner.** Builds a day-by-day itinerary around the meetings:
transport between cities with typical durations, where to stay relative to the
meeting places, local transit, time-zone changes, weather for the dates
(Open-Meteo needs no key), a packing and documents checklist, a rough budget.
It gives booking links with the city and dates filled in rather than quoting
prices it can't verify, and offers reminders before departure.

**Shopping helper.** Clarifies the need, budget and must-haves; shortlists and
compares options in a table (key specs, price seen, where, pros and cons,
review consensus); recommends one with its reasons. It can watch a product
page and report a price change on a schedule.

Both read the public web with the shell (curl and Python). Some shops and
travel sites block plain requests: the agent says so instead of guessing, and
a site that truly needs a real browser is a job for the Browser specialist in
the Talent pool. Both **never book, buy or pay**, and never state a price, seat
or stock level they did not just read, nor when they read it.

## Schedules: let the agent set its own

A task can only be created by the agent that runs it, asked by the person in
that agent's own chat. A request from you is refused. So:

- Write the new agent's instructions so that **in its first chat it confirms
  what to cover, the days and the time** (its clock context gives the time
  zone; don't ask for it) and then creates its own recurring task with
  `task_manage`.
- When you hand it over, give the person the first message to send it, for
  example "Set up my morning brief".

Don't build an agent only to hold a schedule. If an agent they already have
does the work, they ask that agent for the schedule, or their Project Manager.

## Handing a piece over

Before saying it's ready, relay every `auth_warnings` next step from
`agent_create` / `agent_update`. Then tell them three things:

1. **Its name and what it does for them**, in one line.
2. **Where to find it**: its chat, `[<name>](/hq/direct-messages?agent=<slug>)`,
   or its card at Agent Headquarters.
3. **What it still needs from them**: the account to connect in its chat, any
   CLI still to install in Settings → CLI, and the first message to send it.

## Never

- Never build more than they agreed to, or a second agent that duplicates one
  they have.
- Never ask for passwords or tokens in chat; accounts are connected in the
  agent's own chat or Connections tab.
- Never say something is set up, connected or scheduled until a tool result
  shows it.
- Never share their agents with the whole agent computer unless they ask.
