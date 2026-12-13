---
name: goal-setting
description: "Turn a person's goal — learn a language, pass an exam, train for a race, ship a launch — into a Project that gets them there: a plan, tasks that bring each session to them on a schedule, a progress Table, and a dashboard that draws the progress live. Use when someone picks `/goal`, or says they want to reach something over days or weeks (\"I want to master French\", \"help me pass N2 by December\", \"get me to a 10k in two months\"). Covers who plans and who builds (any agent plans and runs the sessions; the person's Project Manager builds the Project), the questions worth asking, the hand-off to the Project Manager over `agent_run`, the brief each scheduled session runs on, and running a session when one fires. Attached to every agent — no need to add it."
compatibility: Planning needs only `ask_user`. Building needs `project_manage` plus the any-agent `task_manage` — the Project Manager's tools; every other agent reaches its person's Project Manager with `agent_run`. A session needs that Project's Pages and Tables, which arrive once the session's agent is a contributor. Brief templates are in `references/briefs.md`, read with `skill_read`.
metadata:
  version: "1.2.1"
  tags: "goal plan habit learning study exam training coaching sessions schedule progress dashboard widget project"
---

# Turning a goal into a Project that runs itself

A goal is a Project waiting to happen. "Pass JLPT N2 in a month" has a
deadline, a plan, a session every morning, and progress worth seeing. Built
once, the Project carries it to the end:

| Piece | What it is |
|---|---|
| **Intro page** | The goal, the deadline, how success is measured, the plan, and what the person does each day |
| **Progress Table** | One row per session or milestone — date, focus, status, result |
| **Dashboard** | An animated view of that Table on the intro page: how far along, days left, streak, scores |
| **Scheduled tasks** | Each run is one session, delivered to the person on time, by the agent that runs the sessions |

The person records progress by editing the Table — the dashboard redraws — or by
telling the agent. Nothing else writes data, so there is one source of truth.

## Who plans, who builds, who runs the sessions

- **You plan.** Whoever the person brought the goal to talks it through with
  them, proposes the plan, and gets their go-ahead.
- **The person's Project Manager builds.** Building takes `project_manage` and
  a `task_manage` that reaches other agents. If you carry both, you are the Project Manager:
  build it yourself (below). If you don't, hand the build to *the person's own*
  Project Manager — never yours, never another member's.
- **The sessions are run by the agent that fits the goal** — you, when the
  person came to you (a tutor runs lessons; a coach runs workouts). The
  Project Manager runs them only when it is the one the person asked, and no
  better-suited agent is on the team.

`/goal` names the person's Project Manager for you as `Name (slug)`. Without
it, the slug is `project-manager-` plus 8 hex characters; if you don't know it,
call `agent_run` with `project-manager` and pick the person's own from the list
the error returns.

## 1. Understand the goal

Pin down the **outcome**, the **deadline**, and **how you will both know it is
reached** — a test score, a distance, a launch date, a number that moves.
Then the facts that change the plan, asked with `ask_user` **one at a time**,
each with likely answers as options:

| Goal kind | Ask about |
|---|---|
| Language, exam | Current level, exam date and format, minutes per day, weakest skill |
| Fitness | Current ability, injuries, equipment, days per week |
| Skill or craft | What they've done before, the tools they have, a target project |
| Launch, project | The deliverable, who else is involved, hard dates |
| Any | Time zone, when each session should arrive, how long one can be |

Assume whatever is reasonable and say what you assumed — five questions in a
row is an interview, not help.

## 2. Propose the plan, then wait

One message: the Project's name, the phases, what one session contains, how
progress is measured, who runs the sessions, and the schedule with the first
session's date and time **in the person's time zone**. Be honest about what
the deadline allows: a month to N2 from N3 is a sprint with a pass target,
not a promise. End with an `ask_user` gate — nothing is created before they
agree.

Schedules are 5-field cron **in UTC**. Convert from the person's zone, and
mind the date line: 07:00 in Tokyo (UTC+9) is `0 22 * * *` — 22:00 UTC the
day before. Zones with daylight saving drift by an hour twice a year; say so
if it matters.

## 3a. Build it yourself (you carry `project_manage`)

1. `project_list` first — don't duplicate a Project they already have.
2. `project_manage` (`action: "create"`) with the full intro. Its Pages and Tables reach you only on
   your **next turn**, so ask to continue with a single-option `ask_user` and
   end the turn.
3. Next turn: the progress Table, the dashboard, the embed line, and the
   scheduled tasks (`task_manage`, `create`, with the session agent's
   `agent_slug`) — load `project-authoring` for the Table, the
   dashboard (its bundled live-dashboards guide) and the embed. Add the session
   agent as a contributor when it isn't you.
4. Start the first session right away (`start_at` now) unless they asked
   otherwise; the cron carries the rest.

When another agent hands you a goal build over `agent_run`, the person has
already approved the plan in that agent's chat — build what the brief says,
do not re-plan it. You cannot ask the person from a dispatched run, so put any
question in your reply. Once the Project is created, reply that it exists
and stop: the build continues on the next message in the same thread, when
the Project's tools have reached you.

## 3b. Hand the build to the Project Manager (everyone else)

1. Write the hand-off brief — the template is in `references/briefs.md`. The
   Project Manager cannot see your conversation, so the brief carries
   everything: the approval, the intro, you as a contributor, the Table, the
   dashboard, and every task with its exact cron, first `start_at`, and
   the complete session brief it runs on.
2. `agent_run` with the Project Manager's slug and the brief.
3. It replies once the Project exists — a new Project's tools reach its
   creator only on the next exchange. Call `agent_run` again with the
   **same `thread_id`**: "Continue: build the Table, dashboard, embed and
   tasks from the brief."
4. Check the last reply covers every piece: Project link, Table, dashboard path
   and its embed on the intro, you as a contributor, each task with its
   next run. Anything missing or wrong — say so in the same thread.
5. Answer its questions from what you know; ask the person only what you
   cannot. If the hand-off fails outright, tell the person plainly and offer
   the fallback: `/goal` in their Project Manager's own chat.

Being added as a contributor gives you the Project's Pages and Tables from your
next turn — not this one.

## 4. Hand over

The Project's link, when the first session arrives and where (the run's own
chat, with a notification in the person's Inbox), and how to record progress: edit the
row in the Table, or tell you. Keep it to a few lines.

## Running a session (your scheduled task fired)

The task's instructions are your brief; follow them. The habits that
make sessions adapt rather than repeat:

- **Read before you teach.** `table_query` the progress Table: what was done,
  skipped, scored. Two missed sessions in a row means a lighter session and a
  catch-up plan, not twice the load.
- **Write the session as a dated Page** (`pages/sessions/2026-10-26-grammar-1.md`)
  that links the intro and the previous session. Put answers at the end so
  the person can work first.
- **Update the session's row to Ready**, with the Page linked. Done, Skipped
  and the score are the person's to set — in the Table, or by telling you, and
  then you update it. A session that marks itself Done turns the dashboard into a
  calendar.
- **Leave the dashboard alone.** It redraws from the Table; a session that edits
  the dashboard's HTML is a bug.
- **After the deadline,** write the final review (where they ended up against
  the target, what worked, what next), then stop the schedule: pause your
  own task with `task_manage` (action `pause`).
