---
name: new-agent
description: "Design and stand up a NEW agent in this agent computer — deciding what it should be before creating it, then configuring and assessing it before handing it over. Use whenever the user wants an agent that does not exist yet: \"create an agent that handles invoices\", \"I need something to watch our inbox\", \"can you make a bot for the weekly report\", \"set up an agent for the sales team\", or when they describe a recurring job and no existing agent owns it. Covers whether the work needs a new agent at all, where one agent's job ends and the next begins, what to call it, who should own it and who may run it, which model tier fits, and the create → configure → assess → hand-over path. Do NOT use it to change an agent that already exists (that's agent-coaching), to author a skill (skill-creator), or to install a CLI/agent computer tool."
compatibility: Needs `agent_create` plus `agent_get`/`agent_update`, `tool_catalog_list`, and `skill_library_list`; uses `agent_assessment` to verify before hand-over. An agent only has the tools on its own tool_names — work with the subset you have.
metadata:
  version: "1.4.0"
  tags: "agent creation design new-agent naming scope ownership assess"
---

# Standing up a new agent

The user wants something that does not exist yet. Creating it is one tool call —
the work is deciding *what* to create, because the choices you make here are the
expensive ones to undo. An agent's slug is permanent once chat threads bind to
it, and its ownership and visibility shape who can ever reach it.

Get the job concrete before you touch a tool: what triggers it, what goes in,
what comes out, and who it is for. Ask only what blocks the next step — do not
interrogate the user through a checklist.

## First: does this need a new agent?

Adding an agent is not free. Every one is another name in the sidebar, another
config to maintain, another thing the user has to remember exists. Prefer the
lighter option when it fits:

- **A ready-made specialist already does the job** → `agent_list` with the job
  as `query` also scouts the Talent pool: its `talent_pool` lists the
  specialists that match. If one fits, offer it with `talent_offer` — it
  arrives configured (tools, skills, connections, setup) and keeps receiving
  updates, which a hand-built copy never does. Build only if they turn it down.
- **The work is a procedure an existing agent should know** → author a skill and
  attach it (`skill-creator` covers this). "Teach the support agent to handle
  refunds" is almost never a new agent.
- **The work is a one-line preference** → that's an instructions edit on an
  existing agent (`agent-coaching`).
- **The work is a recurring job that should happen on a schedule** → that's a
  task for an agent that already does the work: the person asks that agent in
  its own chat to set it up, or asks their Project Manager. Don't build a new
  agent to hold a cron.

Create a new agent when the job has its **own audience, its own credentials, or
its own domain** — a different set of people talk to it, it holds a connection
the others should not, or its expertise would bloat an existing prompt.

## One agent or several?

The failure mode is a single agent that does four unrelated jobs badly, and its
mirror image is five agents that each do a fragment of one job. The test that
usually settles it:

> Would a person asking for this naturally address one of them, or would they
> have to know which one to pick?

If the user has to route their own request, you have drawn the boundary wrong.
Split when the jobs have different *audiences* or different *credentials*; keep
together when they share a domain and a body of knowledge.

When you do split, say plainly which agent owns what, and make sure no job falls
in the gap between two of them.

## Give it a name

People ask a teammate, not a job title. Name every agent the way the Talent pool
names its specialists: a job word plus one given name, like Office Nina or
ディープリサーチ Noa. "Inbox brief" only says what it does; "Inbox brief Hana" is
someone they can ask.

- **Pick it yourself** and include it when you propose the agent, so they only
  have to say yes. If they give a name, use theirs as it is.
- **The job word is in their language; the given name is the same in every
  language.** It never translates. Keep it short, in Latin letters, or in
  hiragana when the job centres on a Japanese service (freee ふみ).
- **No two agents on their team share a given name.** Check `agent_list` first.
- **The agent uses it.** Its instructions open with it ("You are Inbox brief
  Hana, …") and its profile card's headline carries it, so it says the name the
  roster shows.

## Ownership and who may run it

Decided at creation, and consequential:

- `agent_create` makes the **calling user the owner**, and the agent defaults to
  `run_visibility: 'private'` — only that person can chat with it.
- **`'public'`** shares it with the whole agent computer. Right for anything the team
  is meant to use.
- **`'private'`** keeps it to its owner plus explicitly granted members
  (`agent_share`). Right when it holds one person's credentials or does work
  scoped to them.
- **`'admins'`** restricts it to agent computer owners/admins. Right when its tools
  can reconfigure the agent computer.

Ask the user who this is for; do not guess. Making a private agent public is
easy — discovering that a private agent has been quietly readable is not.

## Model tier

**Omit `model` unless the user asked for a specific one.** When omitted, the
new agent starts on GPT-6.1 Terra on the provider route you are running on,
which is proven to work in this agent computer (if your route doesn't serve
Terra, it takes your own model). Picking a model by hand risks a
provider prefix this agent computer has no credentials for (`openai/…` vs `codex/…`
serve the same models through different credential lanes, and only the lane
already in use here is guaranteed to run), so when you do pass one, keep the
provider prefix of a model already running in this agent computer — your own, or
one from `agent_list`.

Suggest a smaller worker-tier model (e.g. the Luna of the lane in use)
when the job is bounded, repetitive volume work — faster and cheaper. Reserve
frontier-tier models for jobs that need long multi-step reasoning, judgment
calls with real consequences, or work the user will not check. "It should be
smart" is not a reason — everything reads better on a bigger model in a demo
and the bill arrives monthly.

## Tools: start with the minimum

Attach what the job needs *today*, not what it might need. A large toolset makes
an agent slower and less predictable, and every tool is a thing it can do wrong.

- Call `tool_catalog_list` before attaching — never guess an id.
- Every agent already has the workspace tools (`mastra_workspace_*`: shell,
  file read/write). They never appear in the catalog and cannot be attached, so
  an agent can already run a CLI. Never report a missing shell tool as a blocker.
- The baseline tools (`write_todos`, `read_todos`, `ask_user`) are added
  automatically — do not list them yourself.

Add more on evidence: run the agent, watch it fail at something, then attach the
tool that fixes it.

## The path: create → configure → assess → hand over

`agent_create` makes the agent live immediately — it answers chat the moment it
exists. What keeps it out of everyone's way while you finish is ownership, not
a lifecycle flag: a new agent is **private** to the person you are helping, so
nobody else can talk to it until they choose to share it (`agent_update` with
`run_visibility` 'public', and only when they ask).

1. **Create.** Confirm the name and purpose with the user first. Requires slug,
   name, and instructions; keep the slug short, lowercase, and stable — it is
   permanent for practical purposes, because chat threads bind to it.
2. **Configure.** Attach tools and skills. Write instructions that say what the
   agent does, what it must not do, and what to do when it is unsure.
3. **Give it a profile card.** Pass `profileHtml` so the agent's chat page
   introduces it instead of showing a bare description. The `agent-profile`
   skill is the art-direction playbook.
4. **Assess.** Run `agent_assessment` with a realistic prompt and explicit
   criteria before telling the user it is ready. Outward-facing tools are
   blocked in the hidden test thread, and a blocked attempt *with the right
   arguments* is passing evidence. Save the check with `save_as` so later
   changes can be re-tested against the same bar.
5. **Hand over.** Tell the user it is ready and how to reach it (below). Share
   it with the whole agent computer only when they ask.

If `agent_create` or `agent_update` returns `auth_warnings`, the agent was saved
but a tool it carries still needs a credential. Relay each warning's next step
to the user **before** you tell them the agent is ready — an agent that looks
ready and fails on first use is worse than one that was never announced.

## Hand it over properly

When you report back, tell the user three things: what the agent is called, what
to ask it, and anything it still needs from them. Point them at its own chat —
an agent nobody knows how to start a conversation with does not get used.
