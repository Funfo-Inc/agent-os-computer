import type { RuntimeAgentRow } from "@/components/shell/types";
import { projectCreationAgent } from "@/components/projects/project-creation-agent";

/**
 * The `/goal` composer command: turn a goal ("pass JLPT N2 in a month") into a
 * Project that gets the person there — a plan, scheduled tasks that
 * run it session by session, and a dashboard that draws the progress.
 *
 * Offered on EVERY agent, in one of two shapes (`goalRoute`):
 *
 *   - **build** — the agent can create a Project and give agents tasks
 *     itself: the seeded Project Manager (`PROJECT_MANAGER_TOOLS`). It
 *     plans with the person and builds everything (`GOAL_INSTRUCTION`).
 *   - **handoff** — any other agent. It plans with the person and will run the
 *     sessions; the person's own Project Manager builds the Project around it,
 *     reached with `agent_run` (a baseline tool every agent carries) and named
 *     in the prompt, because a plain agent has no way to look up a teammate's
 *     slug (`GOAL_HANDOFF_INSTRUCTION`).
 *
 * Neither shape is possible without a Project Manager to build it, so a person
 * whose roster has none (and who is not talking to one) is not offered the
 * command, and a hand-typed `/goal` sends as plain text — the gate reads the
 * tools on the roster rows, never slug shape alone, like `/create-agent`.
 *
 * The runtime's `goal-setting` skill (a base skill on every agent) is the
 * longer playbook behind both prompts. The prompts stand on their own so the
 * command works on agent computers whose image predates the skill.
 *
 * Pure module (no React, no DOM) so the composer and the tests share it.
 */

/**
 * The build prompt, for an agent that sets the goal up itself — English
 * canonical, translated alongside the other slash commands (the dictionary
 * key is this exact text). The person's own words — the goal itself — ride
 * after the `<goal>` block.
 *
 * The flow is two turns of building on purpose: a Project's Pages and Tables
 * reach its creator as tools only on the turn AFTER `project_manage`, so the
 * prompt has the agent create the Project, ask to continue with a one-option
 * `ask_user` (the runtime's CONTINUE pattern), and build the Table, the
 * dashboard, and the scheduled tasks on that next turn.
 */
export const GOAL_INSTRUCTION = [
  "Help me reach the goal I describe below by turning it into a Project you run with me: a plan, tasks that do the work on a schedule, and a dashboard that shows my progress. If I haven't said what the goal is, ask me first. Your `goal-setting` skill has the details; load it if you have it.",
  "",
  "1. Understand the goal: the outcome, the deadline, and how we will know it is reached. If something that would change the plan is missing — where I am starting from, how much time I can give it each day, my time zone, when each session should reach me — ask me with `ask_user`, one question at a time. Whatever you can reasonably assume, assume, and say what you assumed.",
  "2. Before building anything, propose the plan: the Project's name, the phases, what one session contains (a session is one sitting of work toward the goal: a lesson, a workout, a review), how progress is measured, which agent runs the sessions (you, unless another agent here is clearly better suited), and the schedule, with the first session's date and time in my time zone. Wait for my go-ahead.",
  "3. Then create the Project with `project_manage`, its intro covering the goal, the deadline, how success is measured, the plan, and what I do each day. Its Pages and Tables reach you only on your next turn, so ask me to continue with a single-option `ask_user`.",
  "4. On the next turn, build the rest:",
  "   - a progress Table with one row per session or milestone: its date, focus, status, and result;",
  "   - a dashboard: a self-contained `.html` file in the Project's `assets/` folder, named with hyphens rather than spaces, that draws my progress live from that Table — how far along I am, the days left, my streak or scores — with smooth, purposeful animation, embedded on the intro page with an `html:` link that subscribes to the Table (the `project-authoring` skill covers both);",
  "   - the scheduled tasks that do the work, created with `task_manage` for the agent that runs the sessions (add it to the Project as a contributor if it is not you). Each task's instructions are that agent's entire brief: read the progress so far and adapt to it, write the session as a dated Page linked to the intro and the previous session, update its row in the Table, and once the deadline has passed, write a final review and pause the task with `task_manage` so it stops. Start the first session right away unless I asked otherwise.",
  "5. Finish with the Project's link, when the next session arrives, and how I record my progress — in the Table, or by telling you.",
].join("\n");

/**
 * The hand-off prompt, for every other agent: it plans the goal with the
 * person and runs the sessions, while the person's Project Manager builds the
 * Project over `agent_run`. `{manager}` and `{self}` are filled with
 * `goalAgentLabel` — name plus slug, because `agent_run` takes a slug and a
 * plain agent cannot look one up.
 *
 * Two exchanges with the Project Manager, for the same reason as the build
 * prompt's two turns: a dispatched run is a turn too, so the Project it
 * creates reaches its tools on the NEXT call in that `thread_id`.
 *
 * Stopping after the deadline says `task_manage` because the session runner
 * has no `project_task_update`; its own-scope `task_manage` may pause its own
 * task even from inside the task's run (only arming actions need a person).
 */
export const GOAL_HANDOFF_INSTRUCTION = [
  "Help me reach the goal I describe below. You will run the sessions that get me there, and my Project Manager, {manager}, will build the Project they live in: a plan, tasks that bring each session to me on a schedule, and a dashboard that shows my progress. If I haven't said what the goal is, ask me first. Your `goal-setting` skill has the details; load it if you have it.",
  "",
  "1. Understand the goal: the outcome, the deadline, and how we will know it is reached. If something that would change the plan is missing — where I am starting from, how much time I can give it each day, my time zone, when each session should reach me — ask me with `ask_user`, one question at a time. Whatever you can reasonably assume, assume, and say what you assumed.",
  "2. Before anything is built, propose the plan: the Project's name, the phases, what one session contains (a session is one sitting of work toward the goal: a lesson, a workout, a review), how progress is measured, and the schedule, with the first session's date and time in my time zone. Say that you will run the sessions and my Project Manager will set up the Project. Wait for my go-ahead.",
  "3. Then hand the build to my Project Manager with `agent_run`. It cannot see this conversation, so your first message must stand on its own: say that I approved this plan, then list everything to build —",
  "   - the Project: its name, and an intro covering the goal, the deadline, how success is measured, the plan, and what I do each day;",
  "   - you, {self}, added to the Project as a contributor;",
  "   - a progress Table with one row per session or milestone: its date, focus, status, and result;",
  "   - a dashboard: a self-contained `.html` file in the Project's `assets/` folder, named with hyphens rather than spaces, that draws my progress live from that Table with smooth, purposeful animation, embedded on the intro page;",
  "   - the scheduled tasks, created with `task_manage` for you, each with its exact schedule (a 5-field cron in UTC and the first start time) and instructions that are your entire brief for that session, written out in full: read the progress so far and adapt to it, write the session as a dated Page linked to the intro and the previous session, update its row in the Table, and once the deadline has passed, write a final review and pause the task with `task_manage` so it stops. The first session starts right away unless I asked otherwise.",
  "   Ask it to put any question in its reply instead of asking me.",
  "4. A new Project's Pages and Tables reach my Project Manager only on its next exchange, so when it replies that the Project exists, call `agent_run` again with the same `thread_id` and ask it to build the rest. Answer its questions from what you know, and ask me only what you cannot. Check that its last reply covers every piece; if one is missing, ask again in the same thread.",
  "5. Finish with the Project's link, when the first session reaches me, and how I record my progress — in the Table, or by telling you.",
].join("\n");

/**
 * The tool that creates the goal's Project, under both of its ids: the seed
 * still writes the pre-rename `project_create` (see `PROJECT_MANAGER_TOOLS`)
 * and runtime 0.299.0+ stores it as `project_manage`
 * (apps/mastra-runtime/src/tool-id-aliases.ts), so a roster row may carry
 * either.
 */
export const PROJECT_CREATE_TOOLS = ["project_manage", "project_create"] as const;

/**
 * The tool that schedules the goal's sessions: the any-agent `task_manage`,
 * in the seeded Project Manager's `tool_names` since runtime 0.382.0 (the
 * backfill of 2026-12-10 gave it to the managers seeded earlier). The older
 * `project_task_create` (and its pre-0.149.0 `task_create`) no longer counts:
 * since runtime 0.387.0 both resolve to `task_assign`, which gives tasks to
 * people and schedules no agent. An agent that still lists them hands the
 * build to the Project Manager instead. The own-scope `task_manage` every
 * agent gets at build is not in `tool_names`, so it never opens the build
 * route either.
 */
export const TASK_CREATE_TOOLS = ["task_manage"] as const;

/** The roster field that decides whether an agent can build a goal itself. */
export type GoalCapableCandidate = {
  tool_names?: readonly string[] | null;
};

/**
 * Whether an agent can set a goal up end to end by itself (the build route).
 * False for a missing row or an absent `tool_names`, as for `/create-agent`:
 * with no evidence of the tools the command stays hidden.
 */
export function canSetUpGoals(agent: GoalCapableCandidate | null | undefined): boolean {
  const tools = agent?.tool_names;
  if (!tools) return false;
  return (
    PROJECT_CREATE_TOOLS.some((tool) => tools.includes(tool)) &&
    TASK_CREATE_TOOLS.some((tool) => tools.includes(tool))
  );
}

/** An agent as the hand-off prompt names it. */
export type GoalAgentRef = { slug: string; name: string };

/** How `/goal` runs from the agent the composer talks to — or null when it
 * cannot run at all. */
export type GoalRoute =
  | { kind: "build" }
  | { kind: "handoff"; manager: GoalAgentRef; self: GoalAgentRef };

type GoalRosterRow = Pick<
  RuntimeAgentRow,
  "slug" | "name" | "tool_names" | "is_owner" | "can_run" | "cloned_from_agent_id" | "editor_status"
>;

/**
 * Pick the shape of `/goal` for this agent. It builds when it can
 * (`canSetUpGoals`); otherwise it hands the build to the person's OWN Project
 * Manager (`projectCreationAgent`: owned, runnable, published, never a clone
 * or another member's), provided that row shows the tools to do it. With
 * neither, null — the command is not offered.
 */
export function goalRoute(
  current: GoalRosterRow | null | undefined,
  roster: readonly GoalRosterRow[],
): GoalRoute | null {
  if (!current) return null;
  if (canSetUpGoals(current)) return { kind: "build" };
  const manager = projectCreationAgent(roster);
  if (!manager || manager.slug === current.slug || !canSetUpGoals(manager)) return null;
  return {
    kind: "handoff",
    manager: { slug: manager.slug, name: manager.name },
    self: { slug: current.slug, name: current.name },
  };
}

/** "Name (`slug`)" — the slug is what `agent_run` takes. */
export function goalAgentLabel(agent: GoalAgentRef): string {
  const name = agent.name.trim();
  return name && name !== agent.slug ? `${name} (\`${agent.slug}\`)` : `\`${agent.slug}\``;
}

type Translate = (key: string, values?: Record<string, string>) => string;

/** The prompt `/goal` sends on this route, in the reader's language. */
export function goalPrompt(route: GoalRoute, translate: Translate): string {
  if (route.kind === "build") return translate(GOAL_INSTRUCTION);
  return translate(GOAL_HANDOFF_INSTRUCTION, {
    manager: goalAgentLabel(route.manager),
    self: goalAgentLabel(route.self),
  });
}
