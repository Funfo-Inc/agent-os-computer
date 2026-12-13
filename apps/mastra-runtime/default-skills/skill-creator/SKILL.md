---
name: skill-creator
description: "Create, edit, and improve reusable agent skills in this agent computer. Use this skill whenever the user wants to author a new skill, turn a repeated workflow or set of instructions into a reusable skill, refine or optimize an existing skill, fix a skill that isn't triggering when it should, or check whether a skill actually works. Trigger even when the user doesn't say the word \"skill\" — e.g. \"save this process so the agents can reuse it\", \"teach the team how to do X\", \"make the agents better at handling Y\", \"why doesn't my Z skill ever fire\". Do NOT trigger for editing an agent's own instructions/model/tools (that's agent configuration, not a skill), for installing a CLI/agent computer tool, or for ordinary task work that merely happens to mention a skill in passing."
compatibility: Uses the agent computer's skill tools (skill_upsert, skill_file_read, skill_file_edit, skill_library_list, skill_history, skill_read), agent_update or self_update to attach skills, agent_assessment for testing, and execute_command (Python 3 + openpyxl/pandas + LibreOffice available) for any bundled scripts.
metadata:
  version: "1.3.0"
  tags: "skill authoring skill-creation triggering description-optimization"
---

# Skill Creator

Help the user author a new skill, or improve an existing one, so the agent computer's
agents get reliably better at a recurring task. A skill is a small `SKILL.md`
(plus optional bundled scripts/references) that any tenant agent can discover and
load on demand.

You are working inside an Agent OS agent computer. The tools you'll use most:

- **`skill_library_list`** — list the skills already in the tenant library.
- **`skill_upsert`** — create or revise a skill. Inputs: `skillId` (kebab-case,
  `^[a-z][a-z0-9_-]*$`), `description`, `instructions` (the SKILL.md body). Every
  save records a new version, so you can iterate freely.
- **`skill_history`** — list a skill's past versions, or read an old version's
  full body. To roll back, read the old body and `skill_upsert` it again.
- **`skill_read`** — load a skill's bundled reference/script files on demand.
- **`skill_file_edit`** — put a script or a reference file into a skill, change
  one part of one, or remove it. **`skill_file_read`** lists a skill's files and
  returns one file's exact text. Both are offered in a chat in the Agent OS web
  app.
- **`agent_list` / `agent_get` / `agent_update`** — find an agent and attach the
  skill to it, to test it and to put it to use. **`self_update`**
  (`attach_skills`) attaches a skill to yourself.
- **`agent_assessment`** — run a focused test prompt against an agent and read the
  resulting transcript. This is how you verify a skill in this agent computer.
- **`execute_command`** + the filesystem tools (`read_file`, `write_file`,
  `edit_file`, `ls`, `glob`, `grep`) — for drafting and for any bundled scripts.

## The loop

Creating a good skill is iterative, not one-shot:

1. **Capture intent** — figure out exactly what the skill should do and when it
   should fire.
2. **Draft** the `SKILL.md` and save it with `skill_upsert`.
3. **Test** it on 2–3 realistic prompts with `agent_assessment`.
4. **Read the transcripts**, decide what to change, and revise.
5. **Repeat** until it triggers reliably and produces the right result.
6. **Attach** it to the agents that should use it. A skill no agent carries
   never runs.

Figure out where the user already is in this loop and jump in there. If they hand
you a rough draft, go straight to testing and iterating. If they just say "make a
skill for X", start at intent. Stay flexible — if they say "skip the testing, just
draft it", do that.

Talk to the user in plain language. Many people asking for a skill aren't engineers
— briefly explain a term the first time you use it if there's any doubt.

## Step 1 — Capture intent

Pull as much as you can from the conversation already in front of you (often the
user is saying "turn what we just did into a skill"), then confirm the gaps:

1. **What should this skill let the agent do?** The concrete capability.
2. **When should it trigger?** The user phrasings and situations that should pull
   it in — and the near-miss situations where it should stay out of the way.
3. **What's the expected output?** A file, a message, a sequence of steps, a record
   update.
4. **Does it need bundled scripts or reference docs?** Deterministic or repetitive
   work (a transform, a formatter, a fixed multi-step procedure) is better as a
   bundled script the skill calls than as prose the agent re-derives every time.

**From how an agent is really used.** When the person wants a skill for work
that keeps coming up ("what do people keep asking Sales Sam for?") and you
carry `agent_chat_list`, read the real chats instead of guessing. List the
agent's chats for a period, then read them in one call: `agent_thread_fetch`
with their ids as `thread_ids` and the same `from` / `to`. Look for the request
that repeats and the steps that worked.

A skill is shared with everyone on this agent computer, so write it from the
pattern, in your own words. Never copy another person's sentences, names,
numbers or files into it. Unless the person asks for more, list only their own
chats (`kinds: ["own"]`).

## Step 2 — Write the SKILL.md

A skill loads in three layers, so put each thing where it belongs:

1. **`name` + `description`** — always in the agent's skill catalog. This is the
   *only* thing the agent sees when deciding whether to use the skill. All the
   "when to use this" information lives here.
2. **The body (`instructions`)** — loaded once the skill is chosen. The actual
   procedure. Keep it focused; aim well under ~500 lines.
3. **Bundled files** — loaded on demand via `skill_read`, or executed via
   `execute_command` without ever entering the agent's context.

### The description is the trigger — write it deliberately

Agents tend to *under*-trigger skills — to not reach for one when it would help.
The description is surfaced in the agent's system-prompt skill catalog, and the
agent picks a skill purely from it, so it has to do real work:

- State **what the skill does** *and* **the concrete situations that should pull it
  in** — including casual phrasings where the user never names the skill.
- Be a little **pushy**: prefer "Use this whenever the user mentions …, even if
  they don't ask for it by name" over a dry one-liner.
- Add **negative boundaries** — the near-miss cases where it should *not* fire, so
  it doesn't crowd out a better-fitting skill. (See how the `xlsx` skill ends its
  description with an explicit "Do NOT trigger when …" — copy that pattern.)

**Example — weak vs strong description:**

Input: a skill that drafts weekly status updates from the team's task board
Weak: `"Writes weekly status reports."`
Strong: `"Draft a weekly status update from the team's task board. Use whenever the user asks for a status update, weekly summary, progress report, or 'what did we get done this week' — even if they don't mention the board. Do NOT trigger for a single task's status or for a one-off message that isn't a recurring weekly roll-up."`

### Write the body for a smart reader

- Use the **imperative** ("Read the board, then group tasks by owner"), not
  passive description.
- **Explain the why.** Today's agents have good judgment; when they understand
  *why* a step matters they handle the cases you didn't enumerate. Heavy-handed
  `ALWAYS`/`NEVER` in all caps is a yellow flag — reframe it as the reason instead,
  unless the rule is genuinely inviolable (then keep it short and say why).
- **Pin down output formats** explicitly when they matter (give the exact template
  or example).
- **Keep it general.** You're writing something that will run thousands of times
  across prompts you'll never see — don't overfit to the one example in front of
  you.

### Save it

Call `skill_upsert` with a kebab-case `skillId`, the `description`, and the body as
`instructions`. Check `skill_library_list` first so you reuse the existing id when
revising (a new id creates a second skill instead of a new version).

### Bundling scripts and references (optional)

If the task has a deterministic core, write it once as a script rather than making
every invocation re-derive it. The sandbox (`execute_command`) has Python 3 with
`openpyxl`/`pandas` and LibreOffice available. Put long reference material in
separate files the body points to and the agent pulls in with `skill_read` only
when needed — that keeps the always-loaded body lean.

`skill_upsert` saves the body only. Files go into the skill with
`skill_file_edit`, once `skill_upsert` has created it:

1. **Write and run the script in your own files first** (`write_file`,
   `execute_command`) until it does the job. Give it a way to check itself that
   changes nothing: a `--selftest`, or a dry run that is the default and a flag
   for the real thing. Without one, the only test of a later change is a real
   send or write.
2. **Save it into the skill**: `skill_file_edit` with a new `path`
   (`scripts/check.py` for a script, a `.md` file under `references/` for
   reading material) and the whole content as `new_text`.
3. **Point the body at it.** In the `SKILL.md`, give the exact command and how
   to read its output. Each agent gets its own copy of the skill, so write the
   path from the agent's folder: `python3 skills/<skill-id>/scripts/check.py`.
   Say which command is the check and which one acts for real.
4. **Change it later with a small edit.** Read the file with `skill_file_read`,
   then call `skill_file_edit` with the exact `old_text` and its `new_text`.
   Never paste a whole script back to change one line: a long file sent whole
   comes back with small differences nobody asked for.
5. **Test after every change.** A saved file is live at once for every agent
   that carries the skill, and nothing has run it yet. The result's `next_step`
   says who can run the check: you, if you carry the skill, or one of the agents
   that does, asked with `agent_run`. Tell the user the result, not only that
   the file was saved.

`skill_file_edit` refuses outside a chat in the Agent OS web app, for a skill
that ships with Agent OS, and unless the person in the chat may edit every
agent that carries the skill: its files run on each of them, with that agent's
accounts. When it refuses, say why in plain words and what the person can do
(ask the owner of the agent it names, or save a copy under a new skill id for
their own agents).

## Step 3 — Test it

Don't just eyeball the prose — exercise the skill the way an agent will hit it:

1. Pick a test agent (`agent_list` / `agent_get`) and attach the skill to it with
   `agent_update` (or use an agent that already has the library).
2. Write **2–3 realistic prompts** — the kind of thing a real user would actually
   type, with specific detail (file names, real context), not abstract one-liners.
   Share them with the user first: "Here are the cases I'll test — look right?"
3. Run each with `agent_assessment`, optionally passing `criteria` describing what
   a good result looks like.
4. Read the returned transcript and tool calls for each. Two separate questions:
   - **Did it trigger?** If the agent didn't reach for the skill on a prompt where
     it should have, that's a *description* problem.
   - **Did it do the right thing?** If it triggered but the result was wrong, that's
     a *body* problem.

Include at least one prompt that should **not** trigger the skill, to make sure the
description isn't over-eager.

## Step 4 — Iterate

Improve the skill based on what the transcripts showed, then re-test:

- **Generalize from the failure.** If one case misbehaved, resist a fiddly
  one-off patch. Ask why it happened and fix the underlying instruction so the
  whole class of cases improves.
- **Cut what isn't pulling its weight.** If the transcript shows the agent wasting
  steps because of something the skill told it to do, remove that and re-test.
- **Triggering misses → rework the description** (more coverage, more pushy, clearer
  boundaries). **Behavior misses → rework the body** (clearer steps, explain the
  why, bundle a script if every run re-implements the same thing).

Save each revision with `skill_upsert` (it versions automatically); use
`skill_history` to compare against or roll back to an earlier version. Keep going
until it triggers reliably, the results are right, and the user is happy.

`skill_history` and a roll back through `skill_upsert` cover the body only. To
undo a change to a script, make the opposite edit with `skill_file_edit`; an
owner or admin can also restore a whole earlier version, files included, from
the skill's history in an agent's **Skills** tab.

## Step 5 — Attach it where it will be used

Saving puts the skill in the library, but agents find only the skills attached
to them, so a skill no agent carries never runs, however good it is. Finish by
asking the user which agents should use it. Suggest the likely ones by name
(`ask_user` works well here), unless they already said. Then attach it:

- **Yourself**: `self_update` with `attach_skills`.
- **Another agent**: read its current `skill_names` with `agent_get`, then call
  `agent_update` with that list plus the new id. The list replaces the whole
  set, so merging first keeps the agent's other skills. If you can't edit that
  agent, tell the user its owner can add the skill from the agent's **Skills**
  tab.

If the test agent from Step 3 shouldn't keep the skill, detach it there. End by
telling the user which agents now carry the skill. If none do yet, say so and
how to add it.

## A note on scope

This skill produces skills for **this** agent computer's agents and runtime. It does not
need (and should not invent) external eval harnesses, subagent fleets, CLI tools,
or browser-based viewers — testing here is `agent_assessment` plus your own reading
of the transcripts and the user's judgment. Keep the loop tight and the skill lean.
