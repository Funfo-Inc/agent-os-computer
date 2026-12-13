// Pinned mdxcn catalog; see vendor/LICENSE and vendor/README.md.
import { Callout } from "./vendor/callout/callout";
import { Quote } from "./vendor/quote/quote";
import { Steps } from "./vendor/steps/steps";
import { Terminal } from "./vendor/terminal/terminal";
import { Changelog } from "./vendor/changelog/changelog";
import { Annotate } from "./vendor/annotate/annotate";
import { Decision } from "./vendor/decision/decision";
import { Chat } from "./vendor/chat/chat";
import { Env } from "./vendor/env/env";
import { Endpoint } from "./vendor/endpoint/endpoint";
import { Keys } from "./vendor/keys/keys";
import { Faq } from "./vendor/faq/faq";
import { GraphFlow } from "./vendor/graph-flow/graph-flow";
import { GraphTimeline } from "./vendor/graph-timeline/graph-timeline";
import { GraphTree } from "./vendor/graph-tree/graph-tree";
import { GraphGantt } from "./vendor/graph-gantt/graph-gantt";
import { GraphBoard } from "./vendor/graph-board/graph-board";
import { GraphStat } from "./vendor/graph-stat/graph-stat";
import { GraphSpec } from "./vendor/graph-spec/graph-spec";
import { GraphCheck } from "./vendor/graph-check/graph-check";
import { GraphDiff } from "./vendor/graph-diff/graph-diff";
import { GraphKpi } from "./vendor/graph-kpi/graph-kpi";
import { GraphTable } from "./vendor/graph-table/graph-table";
import { GraphSheet } from "./vendor/graph-sheet/graph-sheet";
import { GraphCompare } from "./vendor/graph-compare/graph-compare";
import { GraphMatrix } from "./vendor/graph-matrix/graph-matrix";
import { GraphInvoice } from "./vendor/graph-invoice/graph-invoice";
import { GraphRank } from "./vendor/graph-rank/graph-rank";
import { GraphFunnel } from "./vendor/graph-funnel/graph-funnel";
import { GraphSlope } from "./vendor/graph-slope/graph-slope";
import { GraphBullet } from "./vendor/graph-bullet/graph-bullet";
import { GraphScore } from "./vendor/graph-score/graph-score";
import { GraphWaterfall } from "./vendor/graph-waterfall/graph-waterfall";
import { GraphStack } from "./vendor/graph-stack/graph-stack";
import { GraphSpark } from "./vendor/graph-spark/graph-spark";
import { GraphPlot } from "./vendor/graph-plot/graph-plot";
import { GraphMeter } from "./vendor/graph-meter/graph-meter";
import { GraphWaffle } from "./vendor/graph-waffle/graph-waffle";
import { GraphCells } from "./vendor/graph-cells/graph-cells";
import { GraphBars } from "./vendor/graph-bars/graph-bars";
import { GraphHeatmap } from "./vendor/graph-heatmap/graph-heatmap";
import { GraphActivity } from "./vendor/graph-activity/graph-activity";
import { GraphUptime } from "./vendor/graph-uptime/graph-uptime";
import { GraphCalendar } from "./vendor/graph-calendar/graph-calendar";
import { GraphTimer } from "./vendor/graph-timer/graph-timer";
import { GraphCountdown } from "./vendor/graph-countdown/graph-countdown";
import { Graph } from "./vendor/graph-frame/graph-frame";

export const MDXCN_COMPONENTS = {
  callout: Callout,
  quote: Quote,
  steps: Steps,
  terminal: Terminal,
  changelog: Changelog,
  annotate: Annotate,
  decision: Decision,
  chat: Chat,
  env: Env,
  endpoint: Endpoint,
  keys: Keys,
  faq: Faq,
  flow: GraphFlow,
  timeline: GraphTimeline,
  tree: GraphTree,
  gantt: GraphGantt,
  board: GraphBoard,
  stat: GraphStat,
  spec: GraphSpec,
  check: GraphCheck,
  diff: GraphDiff,
  kpi: GraphKpi,
  table: GraphTable,
  sheet: GraphSheet,
  compare: GraphCompare,
  matrix: GraphMatrix,
  invoice: GraphInvoice,
  rank: GraphRank,
  funnel: GraphFunnel,
  slope: GraphSlope,
  bullet: GraphBullet,
  score: GraphScore,
  waterfall: GraphWaterfall,
  stack: GraphStack,
  spark: GraphSpark,
  plot: GraphPlot,
  meter: GraphMeter,
  waffle: GraphWaffle,
  cells: GraphCells,
  bars: GraphBars,
  heatmap: GraphHeatmap,
  activity: GraphActivity,
  uptime: GraphUptime,
  calendar: GraphCalendar,
  timer: GraphTimer,
  countdown: GraphCountdown,
  frame: Graph,
} as const;
