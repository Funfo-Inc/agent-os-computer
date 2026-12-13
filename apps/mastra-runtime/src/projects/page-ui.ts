import { readFileSync } from "node:fs";

export const PAGE_ACCENTS = ["emerald", "orange", "gold", "azure"] as const;
type Accent = typeof PAGE_ACCENTS[number];

export function pageAccent(value: unknown): Accent | undefined {
  return PAGE_ACCENTS.find(name => name === value);
}

// Read only the shipped kit, never files from a Project or an agent's volume.
// Both src/projects and dist/projects are two levels below the package root.
let kit: string | undefined;
export function pageUiHead(): string {
  if (!kit) {
    const dir = new URL("../../default-skills/project-authoring/assets/", import.meta.url);
    const css = readFileSync(new URL("page-ui.css", dir), "utf8");
    const js = readFileSync(new URL("page-ui.js", dir), "utf8");
    kit = `<style id="agent-os-page-ui">${css}</style>\n<script>${js}</script>`;
  }
  return kit;
}
