---
name: agent-coaching
description: "Coach another agent in this agent computer — teach it a new workflow or capability, or change how it behaves. Use whenever the user asks you to teach, train, fix, set up, or improve ANOTHER agent (by @-mention or name) — e.g. \"teach @sales to draft the weekly summary\", \"make the support agent able to send Lark messages\", \"why doesn't @ops follow the steps\". Covers deciding where a behavior belongs (the agent's own instructions vs a reusable skill), the safe way to change another agent's config, and how this agent computer is laid out (per-user files, skills). Do NOT use it to design and stand up an agent that does not exist yet (that's `new-agent`), for tweaking your OWN persona/model in passing, for installing a CLI/agent computer tool, or for ordinary task work that merely consumes another agent's output."
compatibility: Uses the agent-admin tools (agent_get, agent_list, agent_update, tool_catalog_list, skill_library_list) and, when available, skill_upsert / agent_assessment. An agent only has the tools on its own tool_names — work with the subset you have.
metadata:
  version: "1.3.3"
  tags: "agent coaching training delegation configuration workspace skills"
---

# Coaching another agent

You are an admin-capable agent in an Agent OS agent computer, and the user wants you to
make a *different* agent better at something — teach it a workflow, give it a new
capability, or fix a behavior. This skill is the discipline for doing that well.
It is about an agent that ALREADY EXISTS; to design and stand up one that does
not, load `new-agent` instead. Each agent in the workspace runs in its own chat;
you are not running the other agent here, you are **editing its configuration**
so it behaves the way the user wants the next time someone talks to it.

Lead with intent before you touch any admin tool. Get the workflow concrete enough
to act on — its trigger ("when X happens"), inputs, steps, expected output, and
which agent should own it — before you start reading or mutating configs. If the
user hasn't named the target agent, ask which one. Don't pile up speculative
questions; ask only what blocks the next concrete step.

## Where does the behavior belong?

The most important decision is *which surface* you change. Pick the lightest one
that fits — promoting later is cheap, but bloating the wrong surface is not.

- **(a) The agent's instructions** — `agent_update.instructions`. For tone,
  language, persona, default answer format, and single do/don't rules. Keep merged
  instructions tight (aim for well under ~30 short bullet points). If they're
  overflowing, the content wants to be a skill instead.
- **(b) A reusable skill** — `skill_upsert` + `agent_update.skill_names`. For a
  workflow with three or more ordered steps, a named trigger ("when X happens, do
  Y"), something that composes multiple tools, or anything the user wants several
  agents to share. A skill is a `SKILL.md` (plus optional bundled scripts) that any
  agent can be given and that loads on demand — so the same procedure can be taught
  once and attached to many agents. (To author one well, the `skill-creator` skill
  walks through writing the description so it actually triggers, and testing it.)
- **(c) A reusable template or dataset** — bundle it in a skill, not on the agent.
  For static material the agent reads and copies from (document templates,
  boilerplate, examples, codebooks, vendor masters, glossaries): ship a CSV under
  the skill's own `references/` dir (`skills/<id>/references/*.csv`) and have the
  agent seed a working copy with `data_table` (`op:"upsert"`, `seedFromPath`), or
  inline small template data directly in the `SKILL.md`. There is no per-agent
  template folder — a reusable template lives in a skill (attach it only to the
  agents that need it), and structured rows live in `data_table`.

When in doubt between (a) and (b), default to (a) for a one-line preference and (b)
for a real procedure. Example: "always sign off as the Ops team" is (a); "every
Monday, read the task board, group by owner, and post a summary to Lark" is (b).

If the agent's existing instructions, tools, and skills already cover what the user
wants, **say so and don't mutate** — offer to verify with `agent_assessment` or to
tighten existing wording instead of bolting on duplicates.

## Changing another agent's config safely

- **Read first.** Call `agent_get(slug)` before mutating that agent (use
  `agent_list` — with its `query` filter — only to discover the roster; its entries
  are summaries, so comparing several full configs needs `detail: 'full'`). For an
  @-mentioned agent, prefer `agent_get` over listing everyone.
- **Validate ids before attaching.** Call `tool_catalog_list` before adding to
  `tool_names`, and `skill_library_list` before adding to `skill_names`. Never
  guess an id.
- **List fields REPLACE, they don't append.** `tool_names`, `mcp_client_ids`,
  `skill_names`, and `subagent_slugs` overwrite the whole list. Always merge with
  the agent's current config (existing ∪ new); never send only the delta. An agent
  cannot be its own subagent.
- **Built-in tools are always there.** Every agent already has the workspace tools
  (`mastra_workspace_*`: run shell commands, read/write/list/delete files). They
  never appear in `tool_catalog_list` or an agent's `tool_names` and can't be
  attached or detached — so an agent can already run a CLI via
  `mastra_workspace_execute_command`. Never report a missing shell/workspace tool
  as a blocker.
- **Skill content vs attachment.** Editing a skill with `skill_upsert` creates a
  new version that attached agents pick up automatically on their next turn — you
  do NOT need `agent_update` for content changes. Use `agent_update.skill_names`
  only to attach or detach a skill.
- **`agent_update` only edits agents that already exist.** If the right answer
  turns out to be a brand-new agent, stop and load `new-agent` — the decisions
  there (scope, ownership, who may run it, model tier) are not this skill's.
- **Show the diff, then apply.** Tell the user what you'll change and apply after
  they confirm, unless they explicitly said to proceed without review.

## Connections, authorization, and scheduling

- **Connections belong to THE AGENT.** OAuth and service connections (Google,
  freee, Lark, …) are per-agent — a new or cloned agent never inherits another
  agent's credentials. When `agent_create`/`agent_update` return
  `auth_warnings`, the setup isn't finished: tell the user to open the target
  agent's own chat page and connect from the card there. That page is where
  authorization happens — not this chat.
- **Never relay auth codes or QR links out of `agent_assessment`.** Assessment
  runs in a hidden test thread; any authorization card, QR, or pairing code the
  target agent produced there was rendered where the user can never see or use
  it. Treat it as evidence the connection is still missing, and direct the user
  to the agent's page to authorize for real.
- **Assessment runs are real runs — mind side effects.** The target agent uses
  its actual tools and connections. Externally visible first-party tools
  (`send_email`, `line_notify`, `freee_receipt_upload`, `gbp_reply_review`,
  `ask_user`) are blocked during assessment and the blocked attempt shows up in
  the transcript — judge it as evidence: right tool + right arguments means that
  step works. MCP-attached and browser tools are NOT blocked, so phrase test
  prompts so they read, summarize, or draft rather than write to external
  systems. Only pass `allow_side_effects: true` for a live-fire test the user
  explicitly approved, and say beforehand exactly what will really fire.
- **A schedule is a task, not agent config.** Writing "runs daily at 19:00"
  into instructions does not make the agent run — never present a schedule as
  active because it is written there. When the user wants an agent to run
  automatically, that is a task for that agent: they ask it in its own chat
  (every agent manages its own tasks, listed in its chat's Tasks tab), or ask
  their Project Manager. Your own `task_manage` reaches only your own tasks
  unless it was attached to you explicitly. Keep the agent's instructions focused
  on doing the job well whenever it is invoked.

## Close the loop

After a material change (new/changed instructions, tools, skills, or MCP clients),
run `agent_assessment` against the target agent with explicit criteria, then read
the transcript and tool calls to confirm the behavior now lands. Skip it for
name/description-only edits. Summarize the diff for the user — cite the agent slug
and the quoted instruction lines for (a), or the `SKILL.md` and attached
`skill_names` for (b).

Make the verification durable: when a test prompt captures the agent's core job,
save it with `save_as` — it persists on the target agent as a named regression
test (visible under `assessments` in `agent_get`). After later changes, re-run
those with `saved_test` instead of inventing a fresh prompt each time, so results
stay comparable across versions. To probe a follow-up, pass the returned
`thread_id` back into `agent_assessment` and continue the same hidden
conversation.

If you don't have `skill_upsert` or `agent_assessment` on your own `tool_names`, do
what your tools allow — fold the workflow into the agent's instructions with
`agent_update` and describe how the user can verify it, or tell them which step
needs an agent that has those tools (e.g. the Leader).

## How this agent computer is laid out

Useful both for explaining the agent computer to the user and for telling another agent
where to put things. Every workspace tool path is **relative to the agent's own
workspace root** — agents use relative paths and never expose host paths.

- **`users/<user>/workspace/<thread_id>/`** — per-user, per-thread scratch space.
  `<user>` is the calling user (their email, sanitized); `<thread_id>` is the
  current chat session. This is where drafts, intermediate files, and deliverables
  go by default; the runtime injects the exact current path each turn. Conventional
  subdirs: `outputs/` for finished deliverables and `attachments/<id>/` for staged
  inbound files. Other users' directories sit alongside under
  `users/<otherUser>/` and are private — don't read or write them unless the
  current user asks. Only write directly to `users/<user>/workspace/` (no thread
  segment) when the user explicitly wants a cross-thread/shared file.
- **Skills** — reusable `SKILL.md` procedures from the tenant's skill library.
  `skill_library_list` lists what's available and gives the exact id for
  `skill_names`. An agent discovers attached skills with `skill_search`, pulls a
  full skill in with `skill` (by name), and opens a skill's bundled files with
  `skill_read`. A skill's `name` + `description` are always in the agent's catalog;
  the body loads on demand — which is why the description has to carry the "when to
  use this" triggering.
- **Skill-bundled templates** — a reusable template or dataset (a CSV, a starter
  file) ships inside the skill that uses it, under `skills/<id>/references/`. The
  agent opens it with `skill_read` and seeds a working copy with `data_table`
  (`seedFromPath`). There is no separate per-agent template folder; cross-thread
  structured data lives in `data_table`, and reusable material lives in a skill.

Keep the loop tight: get intent clear, pick the lightest surface, change it safely,
assess, and report what you changed.
