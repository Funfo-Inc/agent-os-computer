import type * as React from "react";

import {
  blobShape,
  AGENT_ICON_EYES,
  AGENT_ICON_SCALE,
  AGENT_ICON_SEED,
  AGENT_ICON_STROKE,
  EMBLEM_STROKE,
  NAV_EMBLEM,
  type EmblemPath,
} from "@/components/agent-art/blob";

/**
 * The bare dress of the emblem vocabulary: the nouns that are ours, drawn in
 * `currentColor` for wayfinding.
 *
 * The rule the set runs on is **colour marks an entity, monochrome marks a
 * destination** — these are the destinations. The same paths render
 * white-on-gradient inside a seeded blob when they stand for a thing rather
 * than a place (`ConceptMark`), which is why the path data lives in `blob.ts`
 * and this file only renders it.
 *
 * Everything here matches lucide's contract exactly —
 * `React.ComponentType<SVGProps<SVGSVGElement>>`, sized by `className`, coloured
 * by `color` — so they drop straight into `NavItem.icon` (navigation.tsx) and
 * anywhere a lucide icon is already used. No hooks, deliberately: these render
 * inside Server Components, which is what the pixel icons they replaced did.
 *
 * Sizing floors, from the design sheet's ramp audit: everything holds at 16 px
 * except `SpecialistsIcon` (the mortarboard's tassel muddies) and `ModelIcon`
 * (its eyes drop out), which want 18. The chip degrading by LOSING A LAYER
 * rather than blurring one is why it is still allowed in a 16 px row; the
 * mortarboard is not. ShareIcon's solid nodes also support the existing 10 px
 * sharing badges; the remaining icons are drawn for 16 px and above.
 */

/** The ±6 authoring grid with the margin lucide's 24-box gives its own art. */
const EMBLEM_VIEW_BOX = "-8 -8 16 16";

function EmblemSvg({
  paths,
  ...props
}: { paths: EmblemPath[] } & React.SVGProps<SVGSVGElement>) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={EMBLEM_VIEW_BOX}
      width="24"
      height="24"
      fill="none"
      aria-hidden="true"
      {...props}
    >
      {paths.map((path) => (
        <path
          key={path.d}
          d={path.d}
          fill={path.filled ? "currentColor" : "none"}
          // `evenodd` punches the counter instead of overprinting it — the Q's
          // bowl in the HQ letterforms is a real hole.
          fillRule={path.evenOdd ? "evenodd" : undefined}
          stroke={path.filled ? "none" : "currentColor"}
          strokeWidth={path.filled ? undefined : (path.stroke ?? EMBLEM_STROKE)}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
    </svg>
  );
}

/** Agent Headquarters — the wordmark as letterforms, not set in a font. */
export function HqIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.hq!} {...props} />;
}

export function InboxIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.inbox!} {...props} />;
}

export function DriveIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.drive!} {...props} />;
}

export function AuditIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.audit!} {...props} />;
}

/** The agent's tools: a toolbox, because the row links to a collection. */
export function ToolsIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.tool!} {...props} />;
}

/** The model behind the face: a chip wearing the mark's eyes. Wants 18 px. */
export function ModelIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.llm!} {...props} />;
}

/** Working memory held inside the longer context — NOT Drive's cylinder. */
export function MemoryIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.memory!} {...props} />;
}

/** Agent Overview keeps its gauge; the Project Overview keeps its book. */
export function AgentOverviewIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.agentOverview!} {...props} />;
}

/** A parent agent delegates to two children. */
export function SubagentsIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.subagents!} {...props} />;
}

/** External chat channels, distinct from groups and individual threads. */
export function ChannelsIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.channels!} {...props} />;
}

export function TestsIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.tests!} {...props} />;
}

export function VersionsIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.versions!} {...props} />;
}

/** A project: the folder of shared work, two boards mid-flight inside. */
export function ProjectsIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.project!} {...props} />;
}

/** Project Overview — the open spread with its spine; skills owns the tall
 * closed book form. */
export function OverviewIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.overview!} {...props} />;
}

/** Tasks — a todo list: one item checked, the next still open. */
export function TasksIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.tasks!} {...props} />;
}

/** Pages — a dog-eared sheet (the fold, not a zigzag: that's the receipt). */
export function PagesIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.pages!} {...props} />;
}

const PAGE_FORMAT_PATHS: EmblemPath[] = [
  { d: "M-3.5 -6h7a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1Z" },
  { d: "M-2 2 2-2M-2 0v2h2M0-2h2v2", stroke: 1.4 },
];

/** Page format — a sheet with a diagonal sizing arrow. */
export function PageFormatIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={PAGE_FORMAT_PATHS} {...props} />;
}

/** Tables — header band and a label column. */
export function TablesIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.tables!} {...props} />;
}

/** Assets — the project's parcel of files, a cube (the toolbox owns handles). */
export function AssetsIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.assets!} {...props} />;
}

/** Discussion — a stroked bubble mid-ellipsis; lark's bubble is filled. */
export function DiscussionIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.discussion!} {...props} />;
}

/** A group conversation: a rounded G with a speech-bubble tail. */
export function GroupChatIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.groupChat!} {...props} />;
}

/** A chat thread: a conversation bubble with a connected reply. */
export function ThreadIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.thread!} {...props} />;
}

/** A saved thread: a tilted pushpin, also legible as a small status badge. */
export function PinIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.pin!} {...props} />;
}

export function WaitingIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.waiting!} {...props} />;
}

/** Share access: three connected solid tiles, also legible in small badges. */
export function ShareIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.share!} {...props} />;
}

/** Shared with you: two items linked together. */
export function SharedIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.shared!} {...props} />;
}

const REMIX_PATHS: EmblemPath[] = [
  { d: "M-1-5h-3a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1h1" },
  { d: "M0-1h-1a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1h5a1 1 0 0 0 1-1V2" },
  { d: "m3-6 1 2.5L6.5-2 4-.5 3 2 2-.5-.5-2 2-3.5Z", filled: true },
];

/** Clone — an unchanged copy of the original tile. */
export function CloneIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.clone!} {...props} />;
}

/** Remix — an original tile and a new variation, marked with a glint. */
export function RemixIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={REMIX_PATHS} {...props} />;
}

/** A skill: an open book, because a skill is a capability the agent reads. */
export function SkillsIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.skills!} {...props} />;
}

/** MCP: the socket an outside tool arrives through. */
export function McpIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.mcp!} {...props} />;
}

/**
 * The agent computer — Settings' rail mark, since everything there belongs to
 * one. Settings and its destinations share the project family's grid and weight.
 */
export function AgentComputerIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.agentComputer!} {...props} />;
}

export function GeneralSettingsIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.general!} {...props} />;
}

export function MembersIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.members!} {...props} />;
}

export function EmbedIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.embed!} {...props} />;
}

export function ComputerStatusIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.computerStatus!} {...props} />;
}

export function CreateComputerIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.createComputer!} {...props} />;
}

export function InviteMemberIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.inviteMember!} {...props} />;
}

export function CliIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.cli!} {...props} />;
}

export function DataRetentionIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.retention!} {...props} />;
}

export function KeychainIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.keychain!} {...props} />;
}

export function EgressIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.egress!} {...props} />;
}

export function AccountIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.account!} {...props} />;
}

export function NotificationsIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.notifications!} {...props} />;
}

export function LogOutIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.logout!} {...props} />;
}

/** The specialist catalog — a mortarboard. Wants 18 px; mush at 16. */
export function SpecialistsIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.specialists!} {...props} />;
}

/** The coding category — a pair of chevrons. */
export function CodingIcon(props: React.SVGProps<SVGSVGElement>) {
  return <EmblemSvg paths={NAV_EMBLEM.coding!} {...props} />;
}

/**
 * The pinned agent silhouette, built once at module scope.
 *
 * `blobShape` samples and emits a whole path, so doing it per render would
 * repeat that work on every nav row. The seed never changes at runtime — that
 * is the entire point of pinning it — so once is right.
 */
const AGENT_SHAPE = blobShape(AGENT_ICON_SEED);

/**
 * An agent, drawn as the agent anatomy itself: the generated body outlined, the
 * eyes filled. Nothing is invented on top of the language the product already
 * has — an authored star and an H-notched body were both tried and rejected.
 *
 * The third anatomy layer, the initial, is the PER-AGENT one, so the icon that
 * stands for all agents wears none. When you want one particular agent, use
 * `AgentAvatar`, which is the same anatomy in colour.
 */
export function AgentIcon(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={EMBLEM_VIEW_BOX}
      width="24"
      height="24"
      fill="none"
      aria-hidden="true"
      {...props}
    >
      {/* The mark is authored in the 100-unit box every avatar uses; this fits
          it to the ±6 grid the rest of the set is drawn on. Applied right-to-
          left, so the mark is centred on the origin first, then scaled. */}
      <g transform={`scale(${AGENT_ICON_SCALE.toFixed(4)}) translate(-50 -50)`}>
        <path
          d={AGENT_SHAPE.path}
          fill="none"
          stroke="currentColor"
          // In the pre-scale frame, so it lands on the set's weight once
          // scaled — the same trick the blob emblems use.
          strokeWidth={AGENT_ICON_STROKE}
          strokeLinejoin="round"
        />
        {[-1, 1].map((side) => (
          <rect
            key={side}
            x={50 + (side * AGENT_ICON_EYES.gap) / 2 - AGENT_ICON_EYES.width / 2}
            y={AGENT_ICON_EYES.cy - AGENT_ICON_EYES.height / 2}
            width={AGENT_ICON_EYES.width}
            height={AGENT_ICON_EYES.height}
            rx={AGENT_ICON_EYES.width / 2}
            fill="currentColor"
          />
        ))}
      </g>
    </svg>
  );
}
