// Draw the Mac app's icon: the brand mark on a rounded plate, as an .icns.
//
//   node local/mac/make-icon.mjs            -> local/mac/AgentOS.icns
//   node local/mac/make-icon.mjs --preview <folder>   also the 1024 px picture
//
// The mark is src/app/icon.svg, the same file the web app uses for its tab
// icon, so the two cannot drift. Run this again when that file changes, and
// commit the .icns: local/mac/build.sh only copies it, so a build needs no
// browser.
//
// Needs the repo's packages installed (playwright-core, with its Chromium:
// `npx playwright install chromium`) and a Mac, for `sips` and `iconutil`.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const require = createRequire(join(root, "package.json"));
const { chromium } = require("playwright-core");

// Apple's grid for a Mac icon: a 1024 px canvas, the plate 824 px wide in its
// middle, and room around it for the shadow.
const CANVAS = 1024;
const PLATE = 824;
// How much of the plate the mark's box fills. The mark is an uneven blob that
// leaves the corners of its box empty, so it reads smaller than the number.
const MARK = 0.82;

/** The plate's outline: a superellipse, which is what a Mac icon's corners are. */
function plate(size, exponent = 5) {
  const half = size / 2;
  const points = [];
  for (let step = 0; step < 360; step += 1) {
    const angle = (step / 360) * 2 * Math.PI;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const x = half * Math.sign(cos) * Math.abs(cos) ** (2 / exponent);
    const y = half * Math.sign(sin) * Math.abs(sin) ** (2 / exponent);
    points.push(`${(CANVAS / 2 + x).toFixed(2)},${(CANVAS / 2 + y).toFixed(2)}`);
  }
  return `M${points.join(" L")} Z`;
}

function picture() {
  const mark = readFileSync(join(root, "src/app/icon.svg"), "utf8");
  const viewBox = mark.match(/viewBox="([^"]+)"/)?.[1];
  const inner = mark.replace(/^<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "");
  if (!viewBox || inner === mark) throw new Error("src/app/icon.svg is not the single <svg> this script expects");
  const size = PLATE * MARK;
  const offset = (CANVAS - size) / 2;
  const outline = plate(PLATE);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${CANVAS}" height="${CANVAS}" viewBox="0 0 ${CANVAS} ${CANVAS}">
  <defs>
    <linearGradient id="plate" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffffff"/>
      <stop offset="1" stop-color="#eef0f3"/>
    </linearGradient>
    <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%">
      <feDropShadow dx="0" dy="12" stdDeviation="14" flood-color="#000000" flood-opacity="0.26"/>
    </filter>
    <clipPath id="inside"><path d="${outline}"/></clipPath>
  </defs>
  <path d="${outline}" fill="url(#plate)" filter="url(#shadow)"/>
  <!-- A hairline inside the edge, so the white plate holds its shape on a white desktop. -->
  <path d="${outline}" fill="none" stroke="#000000" stroke-opacity="0.07" stroke-width="3" clip-path="url(#inside)"/>
  <svg x="${offset}" y="${offset}" width="${size}" height="${size}" viewBox="${viewBox}">${inner}</svg>
</svg>`;
}

const previewAt = process.argv.indexOf("--preview");
const preview = previewAt > 0 ? resolve(process.argv[previewAt + 1]) : null;
const work = mkdtempSync(join(tmpdir(), "agent-os-icon-"));
try {
  const master = join(work, "icon-1024.png");
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: CANVAS, height: CANVAS }, deviceScaleFactor: 1 });
  await page.setContent(`<html><body style="margin:0;background:transparent">${picture()}</body></html>`);
  await page.screenshot({ path: master, omitBackground: true, clip: { x: 0, y: 0, width: CANVAS, height: CANVAS } });
  await browser.close();

  // The sizes macOS asks an icon for, each at 1x and 2x.
  const set = join(work, "AgentOS.iconset");
  mkdirSync(set);
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const pixels = size * scale;
      const name = `icon_${size}x${size}${scale === 2 ? "@2x" : ""}.png`;
      execFileSync("sips", ["-z", String(pixels), String(pixels), master, "--out", join(set, name)], { stdio: "ignore" });
    }
  }
  const out = join(here, "AgentOS.icns");
  execFileSync("iconutil", ["-c", "icns", set, "-o", out]);
  console.log(`Wrote ${out}`);
  if (preview) {
    mkdirSync(preview, { recursive: true });
    writeFileSync(join(preview, "icon-1024.png"), readFileSync(master));
    for (const name of ["icon_32x32.png", "icon_128x128.png"]) writeFileSync(join(preview, name), readFileSync(join(set, name)));
    console.log(`Preview in ${preview}`);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
