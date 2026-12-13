# Goal briefs: the hand-off and the session

Two documents carry a goal Project: the **hand-off brief** you send the
Project Manager once, and the **session brief** each scheduled task
runs on, every time, unattended. Both are read by an agent that cannot see
the conversation where the plan was agreed — whatever you leave out, it
guesses.

## The hand-off brief (to the Project Manager, over `agent_run`)

Fill every bracket; drop a section only when it truly does not apply.

```markdown
[Person's name] approved this plan with me in our chat. Please build it as
specified — don't re-plan it, and don't message them: put any question in
your reply to me.

## Project
- Name: [JLPT N2 in 31 Days]
- Intro (pages/intro.md), written in [the person's language]:
  [the goal and why; the deadline; how success is measured — e.g. official pass
  90/180 with ≥19 per section, our target 105; the phases with dates; what the
  person does each day; how to record progress]
- Add me, [my name] (`[my-slug]`), as a contributor — I run the sessions.

## Progress Table
- Name: [N2 progress]
- One row per [session], [31] rows, pre-filled with date and focus.
- Fields: Date (date), Phase (select), Focus (text), Status (select:
  Planned / Ready / Done / Skipped), Score (number, [0–100 or the mock's scale]),
  Minutes (number), Notes (text).

## Dashboard
- File: `assets/[N2-progress].html` — hyphens, never spaces, or the embed
  breaks.
- Draws from the Table, live: [completion ring, days left, current streak,
  score trend against the target line, next session].
- Use the `html-design` dashboard guidance: one clear headline, useful metrics,
  a prominent next step, and a compact phase rail. Inspect wide/narrow renders
  in both themes. Keep sample scores in a separate preview, never in the Table.
- Latest evidence comes from completed, dated rows, not future milestones;
  missing scores stay blank, and an average is not a readiness verdict.
- Smooth, purposeful animation (count up, ease the ring, mark what changed);
  respects reduced motion.
- Embed it on the intro under a "## Progress" heading, subscribed to the
  Table.

## Scheduled tasks (`task_manage`, for agent `[my-slug]`)
1. [Daily session] — cron `[0 22 * * *]` (= [07:00 Asia/Tokyo]), first
   start_at [2026-10-25T22:00:00Z, or "now" to start right away].
   Instructions, verbatim:
   """
   [the full session brief — see the template below]
   """
2. [Weekly mock exam, Sundays] — cron `[0 1 * * 0]` …

Build in two steps: create the Project and reply that it exists; I'll send
"continue" in this thread once its tools have reached you. When done, reply
with the Project link, the Table, the dashboard path, and each task with
its next run.
```

## The session brief (a task's instructions)

The scheduled run starts from this text and nothing else — no chat, no plan,
no memory of the person beyond what the Project holds. Write it so a capable
stranger could run the session well.

```markdown
You run [Person]'s [daily N2 session] in the Project "[JLPT N2 in 31 Days]".
The goal, the deadline ([2026-11-25]) and the plan are on its intro page;
progress is in the Table "[N2 progress]".

Each run:
1. Read the intro and query the Table. Find today's row (by Date). Note what
   was done, skipped and scored so far.
2. Adapt: [after two skipped sessions, make today lighter and add a catch-up
   line; if the last mock score is below the target, shift time to the
   weakest section; never just repeat yesterday].
3. Write today's session as a Page `pages/sessions/[YYYY-MM-DD]-[focus].md`,
   linked to the intro and the previous session: [~120 minutes: 25 min
   vocabulary (30 words, example sentences), 30 min grammar (5 patterns with
   drills), 40 min reading (one passage, questions), 25 min listening]. Answers
   at the end, after a "## Answers" heading.
4. Update today's row: Status = Ready, the Page linked in Notes. [Person]
   sets Done or Skipped and fills Score — or tells you, and you update it.
5. Reply with a short note: today's focus, the Page link, and one sentence on
   how they are tracking.
6. After [2026-11-25]: instead of a session, write
   `pages/final-review.md` (where they ended against the target, what worked,
   what to do next), then stop this schedule: `task_manage` with action
   `pause`.

Write in [Japanese/English]. Times are [Asia/Tokyo].
```

Two traps in session briefs:

- **"Today" is the run's date in the person's zone,** not UTC. A 07:00 Tokyo
  session runs at 22:00 UTC the day before; say which date the row is.
- **Don't let the run mark its own work done.** The session is Ready when its
  Page exists; it is Done when the person did it. A run that marks itself
  Done turns the dashboard into a calendar.

## Table fields by goal kind

| Goal | Fields beyond Date / Focus / Status |
|---|---|
| Language, exam | Phase, Score (mock), Minutes, Words learned, Weakest section |
| Fitness | Planned (distance / sets), Actual, RPE (1–10), Pain (yes/no) |
| Skill or craft | Exercise, Output link, Minutes, Self-rating |
| Launch, project | Milestone, Owner, Due, Blocker |

Keep it under ten fields. Every field the person must fill is a field they
will stop filling.
