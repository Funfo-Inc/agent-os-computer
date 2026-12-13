import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { unzipSync } from "fflate";

import {
  buildTeamsAppPackage,
  buildTeamsManifest,
  teamsOutlineIconPng,
} from "./teams-manifest";

const input = {
  appId: "00000000-0000-0000-0000-000000000001",
  agentSlug: "research-sidekick",
  agentName: "Research Sidekick",
  agentDescription: "Deep research on demand.",
  baseUrl: "https://app.example.com/",
};

function pngDimensions(png: Uint8Array): { width: number; height: number } {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  // IHDR payload starts at byte 16: width and height as big-endian uint32.
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

describe("buildTeamsManifest", () => {
  it("names the app after the agent and points the bot at the Entra app id", () => {
    const manifest = buildTeamsManifest(input);
    assert.equal(manifest.id, input.appId);
    const bots = manifest.bots as Array<Record<string, unknown>>;
    assert.equal(bots[0]?.botId, input.appId);
    assert.deepEqual(bots[0]?.scopes, ["personal", "team", "groupChat"]);
    assert.deepEqual(manifest.name, {
      short: "Research Sidekick",
      full: "Research Sidekick",
    });
    assert.equal(
      (manifest.developer as Record<string, unknown>).websiteUrl,
      "https://app.example.com",
    );
    assert.equal((manifest.icons as Record<string, unknown>).color, "color.png");
  });

  it("clamps to the schema's character limits", () => {
    const manifest = buildTeamsManifest({
      ...input,
      agentName: "A".repeat(64),
      agentDescription: "長".repeat(120),
    });
    const name = manifest.name as { short: string; full: string };
    assert.equal(name.short.length, 30);
    assert.ok(name.short.endsWith("…"));
    assert.equal(name.full, "A".repeat(64));
    const description = manifest.description as { short: string; full: string };
    assert.equal(description.short.length, 80);
    assert.equal(description.full, "長".repeat(120));
  });

  it("derives a schema-safe packageName from the slug", () => {
    const manifest = buildTeamsManifest({ ...input, agentSlug: "営業@Bot_v2" });
    assert.match(String(manifest.packageName), /^app\.funfo\.agents\.[a-z0-9.-]+$/);
  });
});

describe("teams app package", () => {
  it("zips the manifest with exactly-sized icons", () => {
    const files = unzipSync(new Uint8Array(buildTeamsAppPackage(input)));
    assert.deepEqual(Object.keys(files).sort(), ["color.png", "manifest.json", "outline.png"]);
    const manifest = JSON.parse(Buffer.from(files["manifest.json"]!).toString("utf8")) as {
      id: string;
    };
    assert.equal(manifest.id, input.appId);
    assert.deepEqual(pngDimensions(files["color.png"]!), { width: 192, height: 192 });
    assert.deepEqual(pngDimensions(files["outline.png"]!), { width: 32, height: 32 });
  });

  it("keeps the outline icon white-on-transparent", () => {
    const png = teamsOutlineIconPng();
    assert.deepEqual(pngDimensions(new Uint8Array(png)), { width: 32, height: 32 });
    // PNG magic + IHDR color type 6 (truecolor + alpha) at byte 25.
    assert.equal(png[25], 6);
  });
});
