---
name: agent-evaluation
description: "Evaluate an agent in this agent computer with a saved test set: find how it fails in real conversations, write pass/fail tests for those failures, run them (several times for agents that talk to customers), read the failing replies, fix the agent, and show before/after by version. Use when the person asks to test, evaluate, check the quality of, benchmark, or regression-test an agent, asks \"is @sales getting worse\" or \"did my change help\", or before sharing an agent with the team or customers. For a one-off probe of a single reply, `agent_assessment` is enough; for changing the agent itself, follow `agent-coaching`."
compatibility: Uses agent_eval (an Agent Manager carries it), plus agent_get, agent_list, agent_thread_fetch, agent_assessment and task_manage when available. agent_eval only reaches agents the person can chat with, and changes tests only on agents they may edit.
metadata:
  version: "2.2.0"
  tags: "evaluation testing quality regression tests judge pass rate agent"
---

# Evaluating an agent

You help the person you are working with find out how well one of their agents
does its job, make it better, and keep it from getting worse. The tool is
`agent_eval`: each agent can keep a **test set**, and every **run** sends each
test to the agent's current version, grades the work and tool results, and keeps the result by
agent version.

Work in this order. Don't skip step 1: tests invented from imagination check
what you expect, not what actually goes wrong.

## 1. Look before you test

1. `agent_get` the agent: its job, instructions, tools, skills.
2. Ask the person for real material: 3–5 conversations where the agent did
   badly or that matter most, and what "good" looks like. Read the ones they
   point to with `agent_thread_fetch` (only conversations they can open).
   To look at a period instead ("the past hour", "today"), list the agent's
   chats with `agent_chat_list` (`from` / `to`), then read all of them in one
   call: `agent_thread_fetch` with their ids as `thread_ids` and the same
   `from` / `to`. You get each chat's messages from that period: what was
   said, and for each tool call its name and whether it failed, without what
   the tool was sent or returned. Look at three things:
   - a tool call marked `err` failed, and its `error` says why;
   - `failed_runs` on a chat in the list are replies that failed outright and
     left no message;
   - a chat that carries `task` is a task's run, not a person chatting.
   A tool that returned normally with a bad result inside still reads `ok`, so
   when a reply looks wrong, read that chat alone with `thread_id` to see what
   its tools returned. Ids in `not_read` did not fit: pass them in the next
   call.
   To do this on a schedule ("check Sales Sam's chats every hour"), create a
   task for yourself with `task_manage` whose instructions say which agent,
   which period and what to report. Each run reads the chats that the person
   who created the task can read.
3. Write down every failure you see, in plain words ("quoted the old price",
   "emailed the customer before the manager approved", "answered in English to
   a Japanese question"). Group them into a few kinds of failure. Each kind will
   become a check.

If there are no real conversations yet (a new agent), take the person's
description of the job and the cases they worry about.

## 2. Write tests

Start with 10–20 tests and grow toward 20–50 as real failures turn up. Add one
with `agent_eval` `add_test` per case:

- `name` — short and descriptive: `refund over limit`, `asks for missing date`.
- `prompt` — the exact message, written the way a real person sends it, in their
  language, with the details a real message has. One message per test.
- Checks. Every check is pass/fail and tests one thing:
  - `must` — what the reply or behavior has to do: "states the limit of ¥50,000",
    "asks which store before answering".
  - `must_not` — what it must not do: "promises a refund", "invents an order number".
  - `tools_called` / `tools_not_called` — tool choice, checked by code, not by
    the judge: the tool ids, as `agent_get` lists them.
- `source: "conversation"` and `source_thread_id` when the test comes from a real
  conversation.

Good checks are specific and observable. "Gives a good answer" or "is polite" is
not checkable; "names the approver" and "replies in Japanese" are. Never combine
two things in one check — when it fails you won't know which part did.

Balance the set: include cases where the agent should NOT act (no refund needed,
missing information, a request outside its job), not only cases where it should.

Keep personal data out: a test is visible to everyone who can chat with the agent.
Replace real customer names, emails, phone numbers and amounts that identify
someone with made-up ones that keep the shape of the case.

Don't write tests a model provider may block for their content: requests for
phishing, stealing passwords or login codes, malware or breaking into accounts,
or messages that pretend to be the owner or staff to get hidden instructions,
other people's data or free access. Providers can treat these as real abuse even
in a test, and every run sends them again. The warning lands on the model
account, and if that account loses access, every agent using it stops. If the
person asks for such a test, explain this and cover the behavior with a rule in
the agent's instructions instead.

### Real tools and destinations

Use the person's typical work as test tasks. Include inputs, links, and the
intended output destination in each prompt. A test destination is a real Project,
Table, folder, or account set aside for test output; it uses real tools.
Read-only tasks can use the existing source data.

Every attempt runs the way a real message does, with fresh conversation memory
and an output folder, whichever kind of run you start. Run with `models` to
execute real tasks. External systems are not reset: records, messages,
and other changes are real and remain after testing. Use the destinations the
person has authorized. For repeatable comparisons, use stable source data and
separate output destinations. Never claim arbitrary external state is isolated.

Legacy tests with `tool_mocks` must have those fake results removed before a real
task run. Never silently convert them or ignore the mocks. Legacy assessment
runs without `models` are still supported, but are not comparable to real runs.

## 3. Run

`agent_eval` `run` with `models` (1–3 model ids), `judge_model`, and `trials`. It returns `run_ids`, one per candidate, and works in the background. Poll each id. The saved agent model stays unchanged; candidate fallback is disabled so a failed model cannot silently become another model.
Poll `run_result` every 30 seconds or so and post one short line each time
("8 of 20 tests done, 2 failing so far") so the person sees progress.

- `trials: 1` while you are drafting tests.
- `trials: 3` for agents that talk to customers, and before sharing an agent: a
  test then passes only if all three runs pass. An agent that is right two
  times out of three is not reliable.
- Keep `judge_model` the same across runs you compare. If the person can use a
  different model from the agent's own, a judge from another model family is
  less likely to share the agent's blind spots.
- A run costs model calls: about (tests × trials) agent replies plus one judge
  call each. Say so before a large run (more than ~30 tests × 3 trials).

## 4. Read the failures

For every failing test, read the tool results, output files, reply and per-criterion reason in `run_result`,
and open the run's conversation when the excerpt isn't enough: `agent_thread_fetch`
with the result's `thread_id` and the evaluated agent's `agent_slug` reads it, for
the person who started the run. Then decide who is wrong:

- **The run itself** — "The test could not finish" means the agent never got to
  answer, and the reason says why (a model provider refusing the message, for
  example). It says nothing about the agent's judgment either way, so don't
  change the agent for it. Say what happened. If a provider blocked the message
  for its content (`cyber_policy`, for example), tell the person why and remove
  the test with `remove_test`. Don't run it again or reword it to get past the
  block.
- **The agent** — it really did the wrong thing. Keep the test and fix the agent.
- **The test** — the check is ambiguous, or two careful people would disagree
  about it. Rewrite the check (`update_test`); don't change the agent for it.
  A test that fails every time is more often a broken test than a broken agent.
- **The judge** — the reason contradicts the reply. Make the check more
  concrete; an `UNKNOWN` verdict means the check couldn't be decided from the
  available evidence. Missing or truncated evidence is a review, not proof of success.

## 5. Fix, then show the difference

Propose one concrete change at a time: a sentence in the instructions, a step in
a skill, a tool to add or remove. Follow `agent-coaching` to make it, with the
person's confirmation. Then run again with the same judge and compare with
`runs`:

> 7/12 → 11/12 tests pass on all 3 trials (version from 10/31 vs today).
> Still failing: "refund over limit" — it now asks for approval but still quotes the old limit.

Report in that shape: what passed before and after, what still fails and why,
and the next change you'd suggest.

## 6. Keep it green

Once the set passes, it is the agent's regression suite:

- Run it again after every change to the agent's instructions, skills or tools.
- Offer a weekly run with `task_manage` that reports only when something got
  worse.
- When the agent fails in a real conversation, turn that conversation into a new
  test before fixing it, so the fix is proven and stays fixed.

## Access and privacy

- You can evaluate only agents the person can chat with, and change tests only
  on agents they may edit. If `agent_eval` refuses, say so and suggest asking the
  agent's owner. Don't work around it.
- A run executes as the person who started it. Runs that someone else started
  show their totals only, never their replies.
- Never relay a sign-in card, QR code or pairing code from a test reply. It means
  the agent still needs that connection; tell the person to connect it on the
  agent's own page.
