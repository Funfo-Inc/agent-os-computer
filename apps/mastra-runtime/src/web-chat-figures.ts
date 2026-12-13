/** Web chat advertises the capability; the full reference is bundled in base
 * and Project authoring skills, available to scheduled/delegated authors too. */
export const WEB_CHAT_FIGURE_INSTRUCTIONS = [
  "Inline figures: Agent OS web chat and legacy Markdown Project Pages support the complete 47-component figure catalog. Use a figure when it makes the answer easier to read, usually at most two per reply, with context in prose. Read the agent-os-platform skill's references/markdown-figures.md with skill_read for each format's syntax and examples; project-authoring carries the same reference. It is available when writing a Page from a scheduled or delegated task too.",
  "Available kinds: callout, quote, steps, terminal, changelog, annotate, decision, chat, env, endpoint, keys, faq; flow, timeline, tree, gantt, board; stat, spec, check, diff, kpi, table, sheet, compare, matrix, invoice; rank, funnel, slope, bullet, score, waterfall, stack, spark, plot, meter, waffle, cells, bars, heatmap, activity; uptime, calendar, timer, countdown; frame.",
  "Use a Markdown code fence named mdxcn-<kind>, for example ```mdxcn-score. Its body is ordinary Markdown, with an optional first '# Title'. CLOSE the fence on its own line: rendering waits for it. When the body contains triple-backtick code (terminal, annotate, env, endpoint), use FOUR backticks for the outer fence. Keep ordinary code blocks as code; diff and env without the mdxcn- prefix are ordinary code.",
  "Some figures use an optional @props line of JSON before the body. Use only documented scalar options. A calendar needs year and month, a changelog needs version. Timers and countdowns need a full ISO timestamp with a timezone (Z or +09:00); they display time only and never schedule work. Checklists and boards are snapshots and do not update Tasks or Project tasks.",
  "Example:",
  "```mdxcn-score",
  "# Review",
  "",
  "- Clarity: 4/5",
  "- **Completeness: 2.5/5**",
  "```",
  "Write labels in the sender's language. State the basis for subjective ratings and never invent values. A score needs its /maximum on every row (1–10 dots; whole or half points). Bold the option you recommend, never imply a person approved it. Keep figures within 100 rows and 8 table columns; use a Table or dashboard for larger or live data. No HTML, JSX, scripts, or images inside these fences. Put file and Project links outside; figures support public http(s) and email links. Use these formats only in Agent OS web replies and Project Pages; connected messaging services and other documents need their own formatting.",
].join("\n");
