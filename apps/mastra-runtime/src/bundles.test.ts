import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

import {
  TOOL_BUNDLES,
  bundleContents,
  bundleIdForSkill,
  bundleIdForTool,
  expandBundleTools,
  expandBundles,
  withoutBundle,
} from "./bundles.js";
import { BROWSER_CATALOG } from "./tools/browser.js";
import { knownRuntimeToolIds, listToolCatalog } from "./tools.js";

const DEFAULT_SKILLS_DIR = resolve(import.meta.dirname, "../default-skills");

// Skills a CLI pack or a Settings → CLI install lays down, not this repo's
// default-skills dir: they are checked by name only.
const CLI_SKILL_PREFIXES = ["gws-"];
const CLI_SKILLS = new Set(["salesforce-export", "aws-cli", "supabase-cli", "vercel-cli", "cloudflare-cli"]);

describe("TOOL_BUNDLES invariants", () => {
  it("has unique bundle ids", () => {
    const ids = TOOL_BUNDLES.map((bundle) => bundle.id);
    assert.equal(new Set(ids).size, ids.length);
  });

  it("makes every tool and skill an own member of at most one bundle", () => {
    const toolOwner = new Map<string, string>();
    const skillOwner = new Map<string, string>();
    for (const bundle of TOOL_BUNDLES) {
      for (const tool of bundle.tools) {
        assert.ok(!toolOwner.has(tool), `${tool} is in ${toolOwner.get(tool)} and ${bundle.id}`);
        toolOwner.set(tool, bundle.id);
      }
      for (const skill of bundle.skills) {
        assert.ok(!skillOwner.has(skill), `${skill} is in ${skillOwner.get(skill)} and ${bundle.id}`);
        skillOwner.set(skill, bundle.id);
      }
    }
  });

  it("lets every bundle activate: it owns at least one tool or skill", () => {
    for (const bundle of TOOL_BUNDLES) {
      assert.ok(bundle.tools.length + bundle.skills.length > 0, `${bundle.id} owns nothing`);
    }
  });

  it("keeps riders out of every bundle, so a shared helper never pulls one in", () => {
    for (const bundle of TOOL_BUNDLES) {
      for (const tool of bundle.with?.tools ?? []) {
        assert.equal(bundleIdForTool(tool), null, `${bundle.id} rides ${tool}, which is ${bundleIdForTool(tool)}'s own`);
      }
    }
  });

  it("brings only bundles that exist, with no cycles", () => {
    const byId = new Map(TOOL_BUNDLES.map((bundle) => [bundle.id, bundle]));
    const visit = (id: string, path: string[]) => {
      assert.ok(!path.includes(id), `cycle: ${[...path, id].join(" → ")}`);
      const bundle = byId.get(id);
      assert.ok(bundle, `${path.at(-1)} brings unknown bundle ${id}`);
      for (const next of bundle.with?.bundles ?? []) visit(next, [...path, id]);
    };
    for (const bundle of TOOL_BUNDLES) visit(bundle.id, []);
  });

  it("names only tools this agent computer can resolve", () => {
    const known = knownRuntimeToolIds();
    for (const bundle of TOOL_BUNDLES) {
      for (const tool of [...bundle.tools, ...(bundle.with?.tools ?? [])]) {
        assert.ok(known.has(tool), `${bundle.id}: unknown tool ${tool}`);
      }
    }
  });

  it("names only skills that ship somewhere", () => {
    for (const bundle of TOOL_BUNDLES) {
      for (const skill of bundle.skills) {
        if (CLI_SKILLS.has(skill) || CLI_SKILL_PREFIXES.some((prefix) => skill.startsWith(prefix))) continue;
        assert.ok(
          existsSync(resolve(DEFAULT_SKILLS_DIR, skill, "SKILL.md")),
          `${bundle.id}: ${skill} is not a default skill`,
        );
      }
    }
  });

  it("holds every browser tool in the browser bundle", () => {
    const browser = TOOL_BUNDLES.find((bundle) => bundle.id === "browser")!;
    assert.deepEqual([...browser.tools].sort(), BROWSER_CATALOG.map((tool) => tool.id).sort());
  });

  it("keeps role tools out of bundles", () => {
    const roleTools = [
      "agent_create",
      "agent_update",
      "agent_list",
      "agent_eval",
      "group_create",
      "project_member_add",
      "task_assign",
      "task_manage",
      "write_todos",
      "ask_user",
      "agent_run",
      "drive_upload",
    ];
    for (const tool of roleTools) assert.equal(bundleIdForTool(tool), null, `${tool} is a role or baseline tool`);
  });
});

describe("expandBundles", () => {
  it("fills in the whole browser set from one browser tool", () => {
    const { tools, bundles } = expandBundles({ tools: ["write_todos", "browser_goto"] });
    assert.deepEqual(tools.slice(0, 2), ["write_todos", "browser_goto"]);
    for (const tool of BROWSER_CATALOG) assert.ok(tools.includes(tool.id), `missing ${tool.id}`);
    assert.deepEqual(bundles, ["browser"]);
  });

  it("returns whole lists untouched", () => {
    const input = { tools: ["write_todos", "gws_pull_token"], skills: ["gws-shared"] };
    const once = expandBundles(input);
    const twice = expandBundles({ tools: once.tools, skills: once.skills });
    assert.deepEqual(twice.tools, once.tools);
    assert.deepEqual(twice.skills, once.skills);
  });

  it("brings a tool's skills: the GitHub token brings the github skills", () => {
    const { skills } = expandBundles({ tools: ["github_pull_token"] });
    assert.deepEqual(skills, ["github", "git-workspace"]);
  });

  it("activates from a skill alone: docx brings the other Office skills", () => {
    const { tools, skills } = expandBundles({ skills: ["docx"] });
    assert.deepEqual(tools, []);
    assert.deepEqual(skills, ["docx", "xlsx", "pptx", "doc-to-markdown"]);
  });

  it("reads legacy skill keys as their bare ids", () => {
    assert.equal(bundleIdForSkill("skills/docx/SKILL.md"), "office");
    const { skills } = expandBundles({ skills: ["skills/docx"] });
    assert.ok(skills.includes("xlsx"));
    assert.ok(!skills.includes("docx"), "the held legacy key is not added again as a bare id");
  });

  it("brings bundles along: YouTube brings Video editing and its rider", () => {
    const { tools, skills, bundles } = expandBundles({ tools: ["youtube_upload"] });
    assert.deepEqual(bundles, ["youtube", "video-editing"]);
    for (const tool of ["youtube_analytics", "video_edit", "video_subtitle", "transcribe_audio"]) {
      assert.ok(tools.includes(tool), `missing ${tool}`);
    }
    assert.deepEqual(skills, ["video-editing"]);
  });

  it("never pulls a bundle in from a rider", () => {
    assert.deepEqual(expandBundleTools(["transcribe_audio"]), ["transcribe_audio"]);
    assert.deepEqual(expandBundleTools(["show_qr"]), ["show_qr"]);
    assert.deepEqual(expandBundleTools(["data_table"]), ["data_table"]);
  });

  it("keeps the paid video generator away from Demo's narration tools", () => {
    const tools = expandBundleTools(["text_to_speech", "video_merge_audio", "video_subtitle"]);
    assert.ok(!tools.includes("video_generate"));
    assert.ok(tools.includes("video_edit"));
  });

  it("leaves tools outside every bundle alone", () => {
    assert.deepEqual(expandBundleTools(["gpt_ocr", "send_email", "agent_update"]), ["gpt_ocr", "send_email", "agent_update"]);
    assert.deepEqual(expandBundleTools(null), []);
  });
});

describe("bundleContents", () => {
  it("lists what an active bundle brings, riders and brought bundles included", () => {
    const zengin = bundleContents("zengin");
    assert.deepEqual(zengin.tools, ["zengin_ocr", "data_table", "exa_web_search", "exa_get_contents"]);
    assert.deepEqual(zengin.skills, ["zengin"]);
    assert.deepEqual(bundleContents("nope"), { tools: [], skills: [] });
  });
});

describe("tool catalog", () => {
  it("tags each catalog tool with its bundle", () => {
    const catalog = listToolCatalog();
    const goto = catalog.find((tool) => tool.id === "browser_goto");
    assert.equal(goto?.bundle, "browser");
    const ocr = catalog.find((tool) => tool.id === "gpt_ocr");
    assert.equal(ocr?.bundle, undefined);
  });
});

describe("withoutBundle", () => {
  it("takes a bundle off whole, riders and brought bundles included", () => {
    const held = expandBundles({ tools: ["write_todos", "youtube_upload"] });
    const after = withoutBundle(held, "youtube");
    assert.deepEqual(after.tools, ["write_todos"]);
    assert.deepEqual(after.skills, []);
    assert.deepEqual(after.keptBy, []);
  });

  it("keeps what another held bundle still needs", () => {
    const held = expandBundles({ tools: ["youtube_upload", "tiktok_post"] });
    const after = withoutBundle(held, "youtube");
    assert.ok(!after.tools.includes("youtube_upload"));
    assert.ok(after.tools.includes("video_edit"), "TikTok still brings Video editing");
    assert.ok(after.tools.includes("tiktok_post"));
  });

  it("reports a bundle another one brings along as kept", () => {
    const held = expandBundles({ tools: ["youtube_upload"] });
    const after = withoutBundle(held, "video-editing");
    assert.deepEqual(after.keptBy, ["youtube"]);
    assert.ok(after.tools.includes("video_edit"));
  });
});
