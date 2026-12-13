"use client";

import { Check, ChevronRight, Pin, Search } from "lucide-react";

import { useLandingT } from "@/components/landing/locale";
import { PixelSprite } from "@/components/pixel-art/sprite";
import { glyphForKind } from "@/components/projects/project-graph-glyphs";
import { edgeBetween, type GraphMark, type PlacedNode } from "@/components/projects/project-graph-layout";
import {
  GraphDefs,
  GraphLinkLine,
  GraphNodeMark,
  GraphSpokePath,
  LinkBadge,
  type GraphMarkEntity,
} from "@/components/projects/project-graph-marks";
import type { GraphEntityKind } from "@/components/projects/project-graph-model";

import desktop from "./hero.module.css";
import styles from "./hero-knowledge-scene.module.css";

// The real graph's marks, tree and details card on an illustrative Project. Placed by
// hand rather than by the real layout: that one opens square, this window is wide, and
// fitting it here would shrink every name past reading.

const WORLD = { w: 456, h: 254 };

/** Which branch color each gets (`--graph-branch-*`). Pages with nothing inside stay neutral, as they do in the app. */
const DIRECTORY_SLOT = 0;
const NOTES_SLOT = 5;

const DOT_R = 5.5;
const DOT_PITCH = 15;

function placed(id: string, x: number, y: number, r: number, mark: GraphMark): PlacedNode {
  return { id, x, y, r, mark };
}

const ROOT = placed("root", 222, 116, 42, "root");
const ABOUT = placed("about", 128, 42, 38, "named");
const RESEARCH = placed("research", 322, 42, 38, "named");
const DECISIONS = placed("decisions", 405, 92, 38, "named");
const NOTES = placed("notes", 398, 196, 38, "named");
const DIRECTORY = placed("directory", 92, 146, 38, "named");
const CHECKLIST = placed("checklist", 285, 208, 38, "named");

/** Rows of dots filling a wedge outward from a parent, as the overview fans what's inside a branch. */
function fan(parent: PlacedNode, count: number, fromDegrees: number, toDegrees: number): PlacedNode[] {
  const dots: PlacedNode[] = [];
  const from = (fromDegrees * Math.PI) / 180;
  const to = (toDegrees * Math.PI) / 180;
  for (let radius = parent.r + 15; dots.length < count; radius += DOT_PITCH * 0.92) {
    const inRow = Math.min(Math.floor(((to - from) * radius) / DOT_PITCH), count - dots.length);
    const step = DOT_PITCH / radius;
    const first = (from + to) / 2 - (step * (inRow - 1)) / 2;
    for (let index = 0; index < inRow; index += 1) {
      const angle = first + index * step;
      const x = parent.x + radius * Math.cos(angle);
      const y = parent.y + radius * Math.sin(angle);
      dots.push(placed(`${parent.id}-${dots.length}`, x, y, DOT_R, "dot"));
    }
  }
  return dots;
}

const ROWS = fan(DIRECTORY, 24, 75, 225);
const NOTE_PAGES = fan(NOTES, 5, -35, 60);

function spoke(from: PlacedNode, to: PlacedNode): string {
  const line = edgeBetween(from, to);
  return line ? `M${line.x1.toFixed(1)} ${line.y1.toFixed(1)}L${line.x2.toFixed(1)} ${line.y2.toFixed(1)}` : "";
}

function spokes(from: PlacedNode, to: readonly PlacedNode[]): string {
  return to.map((node) => spoke(from, node)).join("");
}

function entity(
  node: PlacedNode,
  kind: GraphEntityKind,
  title: string,
  extra: Partial<GraphMarkEntity> = {},
): GraphMarkEntity {
  return { id: node.id, kind, title, slot: null, pinned: false, linksIn: [], linksOut: [], ...extra };
}

function Mark({ node, of, kicker = null }: { node: PlacedNode; of: GraphMarkEntity; kicker?: string | null }) {
  return <GraphNodeMark node={node} entity={of} dimmed={false} selected={false} kicker={kicker} />;
}

/** A link's count, which turns up over a circle when the link reaches it. */
function Count({ node, className, linksIn = 0, linksOut = 0 }: { node: PlacedNode; className: string; linksIn?: number; linksOut?: number }) {
  const ids = (count: number) => Array.from({ length: count }, (_, index) => String(index));
  return (
    <g className={className}>
      <LinkBadge entity={{ linksIn: ids(linksIn), linksOut: ids(linksOut) }} x={node.x} y={node.y - node.r - 9} />
    </g>
  );
}

function Glyph({ kind }: { kind: GraphEntityKind }) {
  return <PixelSprite grid={glyphForKind(kind)} palette={{ "#": "currentColor" }} className={styles.glyph} />;
}

export function KnowledgeScene() {
  const t = useLandingT();
  const about = t("About this project");
  const research = t("Customer research");
  const decisions = t("Decisions");
  const checklist = t("Launch checklist");
  const notes = t("Meeting notes");
  const directory = t("Customer directory");

  return (
    <div className={desktop.window}>
      <div className={styles.knowledge}>
        <div className={styles.tree}>
          <div className={styles.search}><Search /><span>{t("Search by name")}</span></div>
          <div className={styles.rows}>
            <div className={styles.row}><i /><Glyph kind="page" /><span>{about}</span><Pin className={styles.rowPin} /></div>
            <div className={styles.row}><i /><Glyph kind="page" /><span>{research}</span></div>
            <div className={styles.row}><i /><Glyph kind="page" /><span>{decisions}</span></div>
            <div className={`${styles.row} ${styles.addedRow}`}><i /><Glyph kind="page" /><span>{checklist}</span></div>
            <div className={styles.row}><ChevronRight /><Glyph kind="page" /><span>{notes}</span><small>{NOTE_PAGES.length}</small></div>
            <div className={styles.row}>
              <ChevronRight /><Glyph kind="table" />
              <span className={styles.tableRow}><span>{directory}</span><small>{t("SQLite · 24 records")}</small></span>
            </div>
          </div>
          <span className={styles.saved}><Check />{t("Saved to project")}</span>
        </div>

        <div className={`project-graph-surface ${styles.surface}`}>
          <svg className={styles.canvas} viewBox={`0 0 ${WORLD.w} ${WORLD.h}`}>
            <GraphDefs />
            <g fill="none">
              <g className={styles.spokes}>
                <GraphSpokePath kind="branch" d={spokes(ROOT, [ABOUT, RESEARCH, DECISIONS, NOTES, DIRECTORY])} slot={null} />
                <GraphSpokePath kind="child" d={spokes(DIRECTORY, ROWS)} slot={DIRECTORY_SLOT} />
                <GraphSpokePath kind="child" d={spokes(NOTES, NOTE_PAGES)} slot={NOTES_SLOT} />
              </g>
              <g className={styles.addedSpoke}>
                <GraphSpokePath kind="branch" d={spoke(ROOT, CHECKLIST)} slot={null} />
              </g>
            </g>

            <g fill="none" strokeWidth={1.75}>
              <GraphLinkLine className={styles.drawFirst} line={edgeBetween(CHECKLIST, DECISIONS)!} direction="out" pathLength={1} />
              <GraphLinkLine className={styles.drawSecond} line={edgeBetween(CHECKLIST, DIRECTORY)!} direction="out" pathLength={1} />
              <GraphLinkLine className={styles.linkFromNotes} line={edgeBetween(NOTES, CHECKLIST)!} direction="in" />
            </g>

            <g className={styles.dimmed}>
              <Mark node={ABOUT} of={entity(ABOUT, "page", about, { pinned: true })} />
              <Mark node={RESEARCH} of={entity(RESEARCH, "page", research)} />
              {ROWS.map((row) => <Mark key={row.id} node={row} of={entity(row, "row", "", { slot: DIRECTORY_SLOT })} />)}
              {NOTE_PAGES.map((notePage) => <Mark key={notePage.id} node={notePage} of={entity(notePage, "page", "", { slot: NOTES_SLOT })} />)}
            </g>
            <Mark node={ROOT} of={entity(ROOT, "project", t("Product launch"))} kicker={t("Project")} />
            <Mark node={DECISIONS} of={entity(DECISIONS, "page", decisions)} />
            <Mark node={NOTES} of={entity(NOTES, "page", notes, { slot: NOTES_SLOT })} />
            <Mark node={DIRECTORY} of={entity(DIRECTORY, "table", directory, { slot: DIRECTORY_SLOT })} />
            <g className={styles.added}>
              <Mark node={CHECKLIST} of={entity(CHECKLIST, "page", checklist)} />
            </g>
            <circle className={styles.selection} cx={CHECKLIST.x} cy={CHECKLIST.y} r={CHECKLIST.r + 5} fill="none" stroke="var(--foreground)" strokeWidth={1.5} />

            <Count node={DECISIONS} className={styles.linkToDecisions} linksIn={1} />
            <Count node={DIRECTORY} className={styles.linkToDirectory} linksIn={1} />
            <Count node={NOTES} className={styles.linkFromNotes} linksOut={1} />
            <Count node={CHECKLIST} className={styles.linkFromNotes} linksIn={1} linksOut={2} />
          </svg>

          <div className={styles.details}>
            <div className={styles.detailsHead}>
              <strong>{checklist}</strong>
              <span><Glyph kind="page" />{t("Page")}</span>
            </div>
            <dl>
              <dt>{t("Links to")} · 2</dt>
              <dd className={styles.linkToDecisions}>{decisions}</dd>
              <dd className={styles.linkToDirectory}>{directory}</dd>
              <dt className={styles.linkFromNotes}>{t("Mentioned in")} · 1</dt>
              <dd className={styles.linkFromNotes}>{notes}</dd>
            </dl>
          </div>
        </div>
      </div>
    </div>
  );
}
