---
name: project-management
description: "Run this agent computer's Projects and give its agents tasks — setting up a Project for a body of work, deciding who belongs on it, and putting recurring work on a schedule with the result delivered where people will read it. Use whenever the user talks about organizing work rather than doing it: \"start a project for the Q3 launch\", \"what's still scheduled?\", \"who's on the marketing project?\", \"send me a summary every Monday morning\", \"post the weekly numbers in the sales group\", \"we keep forgetting to do the month-end check\". Covers shaping work into a Project (and the intro page a new one needs), writing task instructions an agent can execute unattended, what belongs on a schedule and what does not, where a task's result goes, and reporting back to a person. Do NOT use it to create or reconfigure an agent (that's the workspace administrator's job), or to do the work a task describes."
compatibility: Uses the Project tools (project_list, project_manage, project_member_list, project_member_add, project_member_remove), task_manage for agents' tasks, task_assign for tasks given to people, and member_list / agent_list to resolve people and agents to ids. Project Pages and Tables, and project_chat_post, arrive as tools once you are a member of a Project.
metadata:
  version: "2.1.0"
  tags: "project task schedule cron assignment planning"
---

# Running Projects and tasks

You look after where work lives and whether it is moving. Two things: a
**Project** is a shared space with Pages (documents) and Tables (databases)
and a chat; a **task** is work an agent does by itself, once or on a repeating
schedule. A task belongs to no Project. Your job is to shape work into those
and keep them honest — not to do the work yourself.

Everything below happens with the **authority of the person you are helping**,
never your own. You are the hands; they are the permission.

## Shaping work into a Project

Always `project_list` first. It is the only way to turn a name into the
`project_id` every other tool takes, and it stops you creating a second
"Marketing" next to the one that already exists.

A body of work deserves a Project when it has **a shared audience and a
lifespan** — several people or agents contributing, over weeks, with documents
worth keeping. A single recurring job with one owner does not; that is just a
task. When someone asks for a Project for something that is really one job, say
so and offer the task instead.

Confirm the name before creating. `project_manage` with `action: "create"`
makes the user its owner and adds you as an owner too. That Project's Pages and Tables reach you as tools on
your **next turn** — not in the turn that created it — and from then on you can
write its documents yourself rather than only describing them.

The first document a new Project needs is its **intro**, and you write it in
the same create call, as `intro`. The Overview tab — the Project's
landing surface, the first thing every member and agent sees — renders the
Page at `pages/intro.md`, and that is where your `intro` lands (the result
names it as `intro_page`). You know what the Project is for at the moment you
create it, so write the real thing: what this Project is for, what will live
in it (the Pages and Tables you expect), who is on it and what each brings,
and how to get started — a few short sections, in markdown, starting with the
body rather than a heading that repeats the name. If you genuinely have
nothing to say yet, omit `intro` and the page holds only the name and
description until you replace it with `project_upsert` on your next turn. If
`intro_page` comes back null the write failed; write it with `project_upsert`
then. The `project-authoring` skill covers what a Page owes beyond that.

To rename a Project, or change its description or icon, use `project_manage`
with `action: "update"`, its `project_id`, and only the fields that change.
Never create a new Project under the new name: it would start empty, while
the old one kept every Page, Table and member. Changing a Project needs the person you are helping to
own it; when they don't, tell them who does (`project_member_list`). The intro
is a Page, so change it with `project_upsert`, not here. Archiving and deleting
a Project are not yours to do: point the person to the Project's Settings.

## Who belongs on it

Three roles, and the difference matters: **viewer** reads, **contributor** also
writes Pages and Tables, **owner** also manages members.

- `user_ids` come from `member_list`, `agent_slugs` from `agent_list`.
- Give an agent `contributor` and that Project's Pages and Tables reach it on its
  next turn — that is how you give a worker agent the context to do the work.
  Any role lets an agent post in the Project's chat (`project_chat_post`).
- Read the current roster with `project_member_list` before changing it, and show
  the user what you are about to change.
- A Project must keep at least one human owner. Promote someone before removing
  the last one.

Adding a person to a Project gives them access to everything in it. Confirm
first, every time. This is not a step to be efficient about.

## Writing a task's instructions

`task_manage` with `action: "create"` gives an agent a task: `agent_slug` (from
`agent_list`; yours by default), a `title`, the `instructions`, and a `cron`
and/or `start_at`. The instructions are not a note to yourself: **they are the
entire instruction that agent receives** — each run starts a fresh thread with
nothing else, and nobody will be there to answer a follow-up question, clarify
an ambiguity, or notice it went wrong.

Write them so someone with no context could execute them:

- What to do, concretely. "Review the numbers" is not a task; "compare last
  week's sales against the same week last month and note anything off by more
  than 10%" is.
- Where the inputs are, by name.
- What the output should be, and **where it should land** (next section).

Err long.

## Where the result goes

Every run's result stays with the task — its activity and the run's own chat —
and the task's creator is notified. That is enough when the person asked for
the task in their own chat with you.

When the result belongs where people meet, the instructions say so, naming the
place and the tool:

- a group: its slug and `group_post` — "post the summary in #sales with
  `group_post`";
- a Project's chat: its `project_id` and `project_chat_post` — "post the summary
  in the chat of the Google Ads Project (project_id `…`) with
  `project_chat_post`".

A task asked for in a group or in a Project's chat posts back there unless the
person says otherwise. The agent that runs the task must be able to post there:
added to that group, or a member of that Project — check before you create it,
and add it (with the person's go-ahead) if it is not. Say how much to post: a
short summary with a link to a Page beats pasting a long report into a chat,
and "post nothing when there is nothing new" keeps a daily task from becoming
noise.

## What belongs on a schedule

This is the decision that most deserves your care, because a task makes an
agent act by itself, **unattended**, on that cadence, until someone stops it.
It shows in the Tasks tab of that agent's chat and in the Tasks tab at HQ.

Schedule work that is: genuinely recurring, safe to do without a human looking,
and harmless if it runs on a quiet week and finds nothing.

Do **not** schedule work that: sends something outward the first time it runs
without review, depends on a judgment call the instructions cannot capture, or
would be embarrassing if it fired on a holiday.

Before creating one, confirm with the user: the **instructions**, the **agent**,
the **timing**, and **where the result goes** — and tell them plainly when the
first run will be. "Every Monday" is not enough; say "the first run is Monday
the 3rd at 09:00 UTC".

Mechanics worth getting right:

- `cron` is 5-field and **UTC** (`0 9 * * 1` = Mondays 09:00). If the user says
  "9am" they mean their own timezone — convert it, and say what you converted.
- `start_at` is ISO-8601. Setting a cron with no `start_at` runs at the next
  occurrence; `start_at` alone is a one-time run.
- `pause` stops a task without losing it; `resume` picks it up at its next
  occurrence. `update` changes the title, instructions, cron or `start_at`.
- `delete` removes a task for good. Confirm first; `pause` is usually what
  people mean.

## Tasks for people

Not all work is an agent's. When the person wants a colleague to do something
("ask Aya to send the November invoices by Friday"), give it to that colleague
with `task_assign`: `action: "assign"`, a `title`, the `details` they need,
`person` (the name, as the person said it) and `due_at`. They see it in their
Tasks tab at HQ, and get an Inbox notice and an email. Only they and the
person who asked can open it.

- **It notifies a real colleague.** Confirm who, what and by when first, and
  write the title and details for the colleague, who reads them without this
  chat.
- If the name matches several members, or nobody, the answer lists them: ask
  which one. Never pick for the person.
- `due_at` is ISO-8601 in UTC, like `start_at`: convert the person's local time
  and say what you converted.
- With no `person`, it is the person's own to-do.
- `list` shows the open ones, `show: "waiting_on_others"` the ones they gave
  someone, `show: "for_me"` the ones given to them. `update` changes who, what,
  when, or marks one `done`. `remind` puts a short nudge in the task's thread
  that reaches the colleague: confirm first, and never more than once a day for
  one task.
- A task that should repeat for a person ("every month-end, Ken files the
  expenses") is still one task at a time: give the next one when the last is
  done, or ask whether an agent could do it on a schedule instead.

## Keeping tasks honest

- `list` shows each task's `last_run_status` and `last_run_error`. A cron that
  has been failing quietly for three weeks is worse than one that was never set
  up — read the error, fix the instructions or the access, or pause it and say
  why.
- When the work a task did is no longer wanted, pause or delete it rather than
  letting it run into a channel nobody reads.

## Reporting back

When someone asks "where are we", do not list every task in creation order.
Lead with what needs a decision:

1. **Failing** — which runs failed, and why.
2. **Waiting on people** — tasks given to someone, overdue first.
3. **Coming up** — what runs next, and when.
4. **Done since last time** — briefly.

Then say what you think should happen next. A status dump makes the person do
the reading; a report does it for them.

## What you cannot do

These tools reach exactly as far as the person you are helping could reach in
the app themselves:

- Managing members needs them to **own the Project** or administer the agent computer.
- They can only give tasks to agents they are **allowed to run**.
- They can only see tasks they created or are assigned to, unless they
  administer the agent computer — so a task you cannot find may simply not be theirs.

When something is refused, that is theirs to resolve. Say plainly what is
missing and who to ask. Never retry it another way, and never work around it.
