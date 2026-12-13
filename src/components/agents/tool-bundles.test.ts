import assert from "node:assert/strict";
import { describe, it } from "node:test";

// The agent computer's own bundle data: dependency-free, so the web app's
// tests read the real thing instead of a copy that could drift.
import { TOOL_BUNDLES, listBundleCatalog } from "../../../apps/mastra-runtime/src/bundles";
import {
  activeBundleIds,
  bundlesToOffer,
  groupAttachedTools,
  withBundle,
  withoutBundle,
  withWholeBundles,
} from "./tool-bundles";

const bundles = listBundleCatalog();
const bundleOfTool = new Map<string, string>();
for (const bundle of TOOL_BUNDLES) for (const tool of bundle.tools) bundleOfTool.set(tool, bundle.id);
const byId = (id: string) => bundles.find((bundle) => bundle.id === id)!;

describe("tool bundles on the Tools screen", () => {
  it("activates a bundle from any one of its tools, and what it brings", () => {
    assert.deepEqual(activeBundleIds(["youtube_upload"], bundles, bundleOfTool), ["video-editing", "youtube"]);
    assert.deepEqual(activeBundleIds(["transcribe_audio", "gpt_ocr"], bundles, bundleOfTool), []);
  });

  it("makes a partial bundle whole, the way the save will", () => {
    const whole = withWholeBundles(["write_todos", "browser_goto"], bundles, bundleOfTool);
    assert.deepEqual(whole.slice(0, 2), ["write_todos", "browser_goto"]);
    assert.ok(whole.includes("browser_evaluate"));
    assert.ok(whole.includes("browser_screenshot"));
  });

  it("shows a bundle as one card and its helpers as tools it brings", () => {
    const tools = withBundle(["write_todos"], byId("lark"), bundles, bundleOfTool);
    const groups = groupAttachedTools(tools, bundles, bundleOfTool);
    assert.deepEqual(groups.bundles.map((group) => group.bundle.id), ["lark"]);
    assert.deepEqual(groups.bundles[0].toolIds, ["lark_auth_setup", "lark_auth_confirm"]);
    assert.deepEqual(groups.tools, [
      { id: "write_todos", comesWith: [] },
      { id: "show_qr", comesWith: ["lark"] },
    ]);
  });

  it("marks a bundle another one brings as kept by it", () => {
    const tools = withBundle([], byId("youtube"), bundles, bundleOfTool);
    const groups = groupAttachedTools(tools, bundles, bundleOfTool);
    const editing = groups.bundles.find((group) => group.bundle.id === "video-editing");
    assert.deepEqual(editing?.keptBy, ["youtube"]);
    assert.deepEqual(groups.bundles.find((group) => group.bundle.id === "youtube")?.keptBy, []);
  });

  it("takes a bundle off whole but keeps what another bundle still needs", () => {
    const both = withBundle(withBundle([], byId("youtube"), bundles, bundleOfTool), byId("tiktok"), bundles, bundleOfTool);
    const after = withoutBundle(both, byId("youtube"), bundles, bundleOfTool);
    assert.ok(!after.includes("youtube_upload"));
    assert.ok(after.includes("video_edit"), "TikTok still brings Video editing");
    assert.deepEqual(withoutBundle(withBundle(["gpt_ocr"], byId("browser"), bundles, bundleOfTool), byId("browser"), bundles, bundleOfTool), ["gpt_ocr"]);
  });

  it("offers only inactive bundles that carry tools of their own", () => {
    const offered = bundlesToOffer(["browser_goto"], bundles, bundleOfTool).map((bundle) => bundle.id);
    assert.ok(!offered.includes("browser"), "already held");
    assert.ok(!offered.includes("office"), "skill-only: attached from Skills");
    assert.ok(!offered.includes("note"), "no tools of its own");
    assert.ok(offered.includes("x"));
  });
});
