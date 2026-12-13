import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

/**
 * The public page surface's entire safety story is that it mounts NO bridge
 * (docs/public-pages.md): an anonymous reader gets static snapshots and inert
 * HTML embeds — no data feed and no SQL channel, either of which would hand
 * the open internet a member's Table data.
 *
 * That property is structural today — `public-page-view.tsx` has its own plain
 * iframe and never imports the member embed — and exactly one refactor away
 * from being violated by accident ("reuse ProjectHtmlEmbed here"). These are
 * the tripwires. If one fires because the public surface is DELIBERATELY
 * gaining a channel, that change needs its own security review, not a looser
 * test.
 */

const PUBLIC_VIEW = "src/components/projects/public-page-view.tsx";

test("public page view mounts no postMessage bridge", () => {
  const source = readFileSync(PUBLIC_VIEW, "utf8");
  for (const needle of ['addEventListener("message"', "postMessage("]) {
    assert.ok(
      !source.includes(needle),
      `${PUBLIC_VIEW} contains ${JSON.stringify(needle)} — the anonymous surface must not ` +
        "exchange messages with embedded documents",
    );
  }
  // No literal bridge message names either — the strings are the protocol.
  assert.ok(
    !source.includes("funfo:embed"),
    `${PUBLIC_VIEW} references a funfo:embed-* message — the anonymous surface has no bridge`,
  );
});

test("public page view imports no bridge-capable module", () => {
  const source = readFileSync(PUBLIC_VIEW, "utf8");
  for (const module of ["project-html-embed", "project-hooks"]) {
    assert.ok(
      !source.includes(`from "./${module}"`) && !source.includes(`projects/${module}`),
      `${PUBLIC_VIEW} imports ${module} — the member embed (data bridge, SQL channel) ` +
        "and its hooks must never render on the anonymous surface",
    );
  }
});
