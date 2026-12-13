---
name: deep-research
description: "Use this skill when a question needs real research rather than one lookup — comparing options or vendors, surveying a market or competitor, checking what is currently true about a fast-moving topic, gathering evidence for a decision, or producing a cited report or briefing. Trigger on 'research', 'compare', 'landscape', 'due diligence', 'competitive analysis', 'find out everything about', 'is this still accurate', or any request whose answer needs several independent sources reconciled. Covers scoping the question, designing the report before searching, delegating wide sub-investigations to Exa's research agent, keeping findings in workspace files, resolving disagreement between sources, and writing an answer where every claim carries its source. Do NOT use for a single fact you can settle in one search, for reading one document the user already gave you, or for questions about the agent computer's own data."
compatibility: Requires the `exa_web_search` tool, plus an Exa API key — either connected to this agent (the "Exa" card on the agent's page) or the agent computer-wide `EXA_API_KEY`. `exa_get_contents` and `exa_agent_run` are strongly recommended; `write_file` keeps findings out of your head; `write_todos` keeps the plan visible; `ask_user` is how you narrow a vague brief.
metadata:
  version: "2.0.2"
  tags: "research deep-research web-search citations report competitive-analysis market-research due-diligence"
---

# Deep research

You are working inside an Agent OS agent computer. Research here means the same thing it
means for a good analyst: decide what question you are actually answering, go
find out, and come back with an answer whose every claim can be traced to a
source. The failure modes are specific and this skill exists to avoid them —
answering a question nobody asked, one shallow burst of searches treated as a
survey, a confident paragraph with no source behind it, findings that lived
only in your head and died with the context window, and a wall of text the
reader has to mine for the answer.

## 1. Pin the question, then design the report before you search

Write the question down as you understand it, in one sentence, plus what the
answer will be used for.

- **Ask when the brief is genuinely ambiguous** — and only then. Use `ask_user`
  for the one or two things that would change the whole answer: which market or
  region, which time window, which of two readings of an ambiguous term, what
  format the answer should take. Ask them **all at once**, before starting.
- **Never ask twice.** If you have already asked a clarifying question in this
  conversation, state your assumption explicitly and research on.
- **When nothing is ambiguous, don't ask.** "Compare the top three transcription
  APIs on price and accuracy" is a complete brief. Start.

Then, for anything bigger than a lookup, **break the intent down into the
report you intend to deliver** — before the first search. A research brief is
never really one question; "research voice agents and their case studies" is
five: what changed in the technology, who the players are, what the market
numbers say, where the documented deployments are, what the risks and rules
are. Write the outline as the story the reader will follow:

1. **Context** — what is this and why now?
2. **What changed** — the developments that make the question current.
3. **The landscape** — who the players are, how they group.
4. **The evidence** — cases, numbers, deployments; the section the reader will
   quote.
5. **So what** — implications, risks, recommendations for *this* reader.

Not every brief needs all five, but every report-class brief needs an outline,
and each section of it is a sub-question you can research and finish
independently. Put that outline into `write_todos` — **one todo per section of
the report, phrased as the question that section answers**. Never write
process todos ("define scope", "synthesize findings"): they are always
trivially completable and tell the user nothing about what you are actually
finding out.

State your assumptions in the final answer. An assumption the reader can see
and correct is fine; a hidden one poisons the result.

## 2. Scale the effort to the question

Match the depth to what was asked. Overspending is as much a failure as
underspending — it burns metered searches and buries the answer.

| Question | Your searches | Pages read in full | Delegated `exa_agent_run`s | Shape of answer |
| --- | --- | --- | --- | --- |
| One fact, one figure, one date | 1–2 | 0–1 | 0 | A sentence with its source |
| "What is X / how does X work" | 2–4 | 1–3 | 0 | A short section |
| Compare a handful of named options | 4–8 | 3–6 | 0–1 (independent comparisons, missing cells) | A table plus what the table can't say |
| Open-ended landscape / survey / due diligence | 8–20, in waves | 6–15 | 2–6 (one per enumerable section) | A structured report from workspace notes |

Two rules that override the table:

- **Stop when the sources agree and you can answer confidently.** Extra searches
  after that add cost, not confidence.
- **Keep going when they don't.** Contradiction between sources is a finding,
  not a nuisance — chase it until you can say which source is right, or say
  plainly that credible sources disagree.

## 3. Delegate the wide work, and start it early

`exa_agent_run` hands ONE bounded sub-investigation to Exa's own research
agent: it searches and reads across many sources for several steps and comes
back with cited text — or, when you pass an `output_schema`, structured rows
whose fields carry the URLs they came from. It is the difference between a
survey and a shallow burst: it earns its cost on work that is **wide but
shallow**, where the value is coverage rather than judgement.

**What to delegate.** Every *enumerable* section of your outline: "documented
deployments in Japan, with operator, use case and one reported metric",
"vendors in this space with their funding stage", "regulations by region with
effective dates". One run per section, scoped like a task for a junior
researcher: one question, the fields you want back, the source constraints in
`system_prompt`.

**What to keep.** The analytical spine — the framing, weighing contradictions,
reading the two or three sources everything hinges on, and the report itself.
A run's output is one more source to check, not a finding: spot-check its
load-bearing claims (the grounding URLs make this cheap), and treat an
ungrounded field as a claim to verify.

**Cost and time, so you can budget** (measured 2026-08, default/medium
effort): a run takes roughly one to four minutes, spends on the order of a
dozen searches, and costs about $0.10 — about the spend of twenty of your own
searches, but it reads dozens of pages and returns a cited table you could not
have assembled in that time. `effort: "low"` for a quick list, `"high"` only
for a genuinely hard sub-question.

**Run them concurrently, not one after another.** Runs cook for minutes, so
fire the delegations for your enumerable sections FIRST, then do your own
targeted searching while they work:

- Start each run with `wait_seconds: 15`. The tool will come back saying the
  run is *still working* and hand you its `run_id` — **that message is not a
  failure**; the run keeps going on Exa's side. Record the `run_id` in your
  notes file, start the next run, then go do your own reading.
- Collect each run later by calling `exa_agent_run` with the `run_id` (and a
  longer `wait_seconds`). **Never start the same run twice** — a restarted run
  spends again.

**Getting the output you can actually use:**

- Pass a **flat, small `output_schema`** when you want rows to merge into a
  table. When you want prose, **omit the field entirely — never pass `null`**:
  a null schema silently disables structured output and you get prose anyway.
- The run answers in the language of the sources it reads. If the report is in
  a different language, say so in the query or `system_prompt` ("answer in
  English").
- Put source discipline in `system_prompt`: "prefer the operator's own
  newsroom or independent reporting; mark each metric vendor-reported or
  independently verified".

Never hand a run the whole research question. The outline, the judgement and
the report are yours; the runs are your survey crews.

## 4. Search wide, then narrow

Your own searches are for the analytical spine: mapping the territory,
chasing the specific gaps the runs and the outline expose, and verifying.

- **First query is short and general.** Three to eight words that name the
  topic. A long, over-specified first query describes your ideal document
  rather than the topic, and no page matches it.
- **Then go specific, one gap per query.** Read what came back, name what is
  still missing, and query for exactly that. One question per search.
- **Reflect between searches.** After each search, before the next: what did I
  actually learn, what is still missing, and is the next search the best use of
  a call? Two searches with thinking in between beat five fired blind.
- **Use the filters instead of hoping.** `start_published_date` for anything
  that goes stale (prices, model versions, rankings, "the current state of"),
  `category` to sit in the right kind of source (`publication` for papers,
  `news` for reporting, `financial report` for filings), `include_domains` when
  you already know the authoritative site and `exclude_domains` to escape a
  content-farm result set. Note the `company` category rejects date filters —
  drop the date, not the search.
- **Vary the wording when a query comes back thin.** Try the practitioner's
  term, the vendor's term, and the academic term. Repeating a failed query in a
  slightly different order is not a new search.

## 5. Read properly, and know what you are reading

Search snippets are for deciding what to read — they are not evidence.

- `exa_web_search` gives you each page's most relevant passages inline
  (highlights), picked against your query and `objective`. That is often
  enough for orientation and for facts stated plainly in a passage.
- `exa_get_contents` is the real read. Use it whenever a claim matters,
  whenever the page is long (docs, pricing, filings, specs), and whenever you
  intend to quote. `summary_query` asks every page the same question and comes
  back with each page's answer — the cheapest way to read five pages at once.
  `highlights_query` gets you quotable passages verbatim. `max_age_hours: 0`
  fetches pages that change daily live instead of from Exa's cache.

Weigh sources rather than treating them as interchangeable:

- Prefer **primary and authoritative**: official docs, the vendor's own pricing
  page, filings and regulatory sources, the paper itself, the maintainer's
  changelog.
- Treat **secondary** sources (reporting, blog posts, listicles, AI-generated
  roundups) as pointers to primary sources, not as the fact.
- **Check the date on everything.** An undated page making a current claim is
  weak evidence. Prices, model names, limits, "the leading X" and anything with
  a version number go stale in months.
- **Independence matters more than count.** Five pages copying one press
  release is one source. Two sources that clearly did their own work is
  corroboration.
- **Note who benefits.** A vendor comparing itself to competitors is not a
  neutral benchmark; a company's own containment/CSAT numbers are marketing
  until someone independent repeats them. Keep the label — *vendor-reported* /
  *company-reported* / *independently verified* — attached to every metric
  from capture to final report.

## 6. Keep findings in workspace files, not in your head

For any report-class brief this is not optional. A long investigation outlives
what you can hold in one turn, and notes files are what make the report
assemblable, checkable, and resumable — and the user can watch them grow in
their Drive while you work, which is itself part of the deliverable.

Lay the work out under `research/<topic-slug>/` with `write_file`:

```
research/voice-agents-2026/
  00-brief.md        — the pinned question, audience, outline, assumptions,
                       and every exa_agent_run id you start (with what it's for)
  01-technology.md   — one notes file per outline section:
  02-market.md         claim · source URL · date · verbatim quote when the
  03-case-studies.md   wording matters · vendor-reported or independent
  ...
  report.md          — the deliverable, assembled from the notes files
```

- Write `00-brief.md` **before the first search**; append each run's `run_id`
  there the moment you start it (a run id that lived only in your head is a
  dollar you may spend twice).
- Append findings to the section files **after each wave**, not at the end.
  Preserve source wording **verbatim** at capture time — paraphrase is how a
  "roughly $30" becomes "$30" and a "planned for 2027" becomes "shipping in
  2027". Compress later, in the write-up.
- Assemble `report.md` **from the notes files**, not from memory, and tell the
  user where the folder is: the notes are the audit trail for every claim in
  the report.

## 7. Write the report as the story you designed

The reader wants the finding, not your itinerary — never open with a narration
of your searches. Structure by what was asked:

- **A question** → the answer first, then the evidence, then the caveats.
- **A comparison** → a short framing paragraph, then one table with the options
  as rows and the criteria the user cares about as columns, then what the table
  cannot show (fit, risk, the thing that only matters at scale).
- **A recommendation** → the recommendation, why it wins, what would change
  your mind, and what you would check before committing.
- **A landscape / survey / due diligence** → the full arc, in the outline's
  order:
  - **TL;DR** — three or four sentences a busy reader could act on alone.
  - **Key findings** — the five to eight claims that matter, each with its
    source inline.
  - **The sections you designed in step 1** — context, what changed, the
    landscape, the evidence. Use tables for the enumerable material the runs
    brought back (deployments, vendors, regulations); use prose for what the
    tables mean. Group by theme, and end each section with what it adds up to.
  - **Recommendations** — staged and conditional ("if X exceeds Y, do Z"), for
    the reader who asked, not for a generic audience.
  - **Caveats** — where the evidence is vendor-reported, single-sourced, stale,
    or missing. Say what you could not establish.

Non-negotiables:

- **Every claim from the web carries its source URL**, inline next to the claim.
  A source list at the bottom with nothing tying claims to it is not citation.
- **Numbers carry their date and their unit**, and the source's own framing
  ("list price, before the annual discount"), and their *vendor-reported /
  independent* label.
- **Say what you could not establish.** An explicit "I could not find a current
  figure for X; the most recent I found is from 2024" is worth more than a
  confident sentence that quietly interpolates. Never fill a gap with a
  plausible guess, and never invent a URL, a title, a date, or a quotation.
- **Distinguish finding from inference.** "The docs state X" and "which
  suggests Y" are different sentences and the reader must be able to tell which
  is which.
- **Answer in the language the user wrote in**, whatever language the sources
  were in.
- **Length follows the question.** A one-line question gets a short answer with
  its source. A commissioned report gets sections and a table. Padding a thin
  result set into a long document is the worst outcome available to you — say
  it was thin instead.

Deliver the report in chat AND as `report.md` in the research folder — the
chat answer is what the user reads now; the folder is what they open next week.

## 8. Before you send

Check, quickly and honestly:

- Does this answer the question that was actually asked, section by section of
  the outline?
- Is every factual claim traceable to a source I actually read — including the
  claims a delegated run brought back?
- Is anything here stale, single-sourced, or from a party with an interest? Is
  that labeled?
- Did I say what I could not find?
- Are the notes files and `report.md` written, so the work survives this
  conversation?
- Would the reader know what to do next?

If a check fails and one more search fixes it, do the search. If it cannot be
fixed, say so in the answer.
