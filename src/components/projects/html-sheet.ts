import { pageDimensions } from "./page-format";
import type { ProjectPage } from "./types";

export type PageSheet = NonNullable<ProjectPage["sheets"]>[number];
export type SheetZoom = "fit" | "width" | number;

/** Keep an A4 viewport inside the frame at every scale. Only its host shrinks. */
export function sheetGeometry(sheet: PageSheet, pane: { width: number; height: number }, zoom: SheetZoom) {
  const paper = pageDimensions(sheet.orientation === "portrait" ? "a4" : "a4-landscape");
  const width = paper.width * 96 / 25.4;
  const height = paper.height * 96 / 25.4;
  const fitWidth = pane.width / width;
  const scale = typeof zoom === "number" ? Math.max(0.1, Math.min(zoom, 3))
    : Math.max(0.01, zoom === "width" ? fitWidth : Math.min(fitWidth, pane.height / height));
  return { width, height, scale };
}

export function pagePinKey(userId: string, projectId: string, path: string): string {
  return "agent-os:page-pin:" + JSON.stringify([userId, projectId, path]);
}
