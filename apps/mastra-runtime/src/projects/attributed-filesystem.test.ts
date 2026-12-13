/**
 * Naming the agent behind a file it wrote through its own tools
 * (docs/architecture/projects.md §4.4). The cases that matter are the ones
 * where a name would be *wrong*: an edit is not a creation, and an agent's
 * private workspace has no byline to fill in.
 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";

import {
  AttributedFilesystem,
  resolveProjectFile,
  type ProjectFileTarget,
} from "./attributed-filesystem.js";
import { getProjectIndexStore, projectBundleDir } from "./store.js";

const PROJECT = "proj-attributed";
const SLUG = "lark-daily-brief";

describe("AttributedFilesystem", () => {
  let root: string;
  let agentRoot: string;
  let fs: AttributedFilesystem;
  let recorded: Array<{ target: ProjectFileTarget; verb: string; agentSlug: string }>;

  before(async () => {
    root = await mkdtemp(join(tmpdir(), "agent-os-attributed-"));
    agentRoot = join(root, "agents", SLUG);
    await mkdir(join(agentRoot, "projects"), { recursive: true });
    await mkdir(join(projectBundleDir(root, PROJECT), "assets"), { recursive: true });
    // The agent sees the bundle the way materialization presents it: a symlink.
    await symlink(projectBundleDir(root, PROJECT), join(agentRoot, "projects", PROJECT));
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  beforeEach(() => {
    recorded = [];
    fs = new AttributedFilesystem(
      {
        id: "test-fs",
        basePath: agentRoot,
        contained: true,
        allowedPaths: [projectBundleDir(root, PROJECT)],
      },
      {
        root,
        agentSlug: SLUG,
        record: async (target, verb, agentSlug) => {
          recorded.push({ target, verb, agentSlug });
        },
      },
    );
  });

  it("names the agent that created a file in a Project bundle", async () => {
    await fs.writeFile(`projects/${PROJECT}/assets/chart.html`, "<h1>chart</h1>");

    assert.equal(recorded.length, 1);
    assert.deepEqual(recorded[0], {
      target: { projectId: PROJECT, path: "assets/chart.html" },
      verb: "create",
      agentSlug: SLUG,
    });
  });

  it("reports an overwrite as an edit, never a creation", async () => {
    await fs.writeFile(`projects/${PROJECT}/assets/report.html`, "v1");
    recorded = [];
    // What `edit_file` does — an edit must never reassign authorship, but page
    // history still wants to know who made it.
    await fs.writeFile(`projects/${PROJECT}/assets/report.html`, "v2");

    assert.deepEqual(recorded, [
      {
        target: { projectId: PROJECT, path: "assets/report.html" },
        verb: "update",
        agentSlug: SLUG,
      },
    ]);
  });

  it("ignores the agent's own workspace", async () => {
    await fs.writeFile("users/wei/workspace/scratch.txt", "private");

    assert.deepEqual(recorded, []);
  });

  it("records a deletion while the path still resolves", async () => {
    await fs.writeFile(`projects/${PROJECT}/assets/temp.html`, "bye");
    recorded = [];
    await fs.deleteFile(`projects/${PROJECT}/assets/temp.html`);

    assert.equal(recorded.length, 1);
    assert.equal(recorded[0]?.verb, "delete");
    assert.equal(recorded[0]?.target.path, "assets/temp.html");
  });

  it("keeps the write when recording the author fails", async () => {
    const failing = new AttributedFilesystem(
      {
        id: "failing-fs",
        basePath: agentRoot,
        contained: true,
        allowedPaths: [projectBundleDir(root, PROJECT)],
      },
      {
        root,
        agentSlug: SLUG,
        record: async () => {
          throw new Error("store is down");
        },
      },
    );

    await failing.writeFile(`projects/${PROJECT}/assets/resilient.html`, "still here");
    const written = await failing.readFile(`projects/${PROJECT}/assets/resilient.html`);
    assert.equal(written.toString(), "still here");
  });
});

describe("resolveProjectFile", () => {
  let root: string;

  before(async () => {
    root = await mkdtemp(join(tmpdir(), "agent-os-resolve-"));
    await mkdir(join(projectBundleDir(root, PROJECT), "assets"), { recursive: true });
    await mkdir(join(root, "agents", SLUG, "projects"), { recursive: true });
    await symlink(
      projectBundleDir(root, PROJECT),
      join(root, "agents", SLUG, "projects", PROJECT),
    );
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("follows the agent's symlink back to the canonical bundle", async () => {
    const viaSymlink = join(root, "agents", SLUG, "projects", PROJECT, "assets", "x.png");
    assert.deepEqual(await resolveProjectFile(root, viaSymlink), {
      projectId: PROJECT,
      path: "assets/x.png",
    });
  });

  it("resolves a file that does not exist yet", async () => {
    const unwritten = join(projectBundleDir(root, PROJECT), "assets", "not-yet.png");
    assert.deepEqual(await resolveProjectFile(root, unwritten), {
      projectId: PROJECT,
      path: "assets/not-yet.png",
    });
  });

  it("returns nothing for paths outside any bundle", async () => {
    assert.equal(await resolveProjectFile(root, join(root, "agents", SLUG, "notes.txt")), null);
  });

  it("returns nothing for the bundle directory itself", async () => {
    assert.equal(await resolveProjectFile(root, projectBundleDir(root, PROJECT)), null);
  });
});

describe("noteAgentFileWrite", () => {
  let root: string;

  before(async () => {
    root = await mkdtemp(join(tmpdir(), "agent-os-note-write-"));
    await mkdir(join(root, "data"), { recursive: true });
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("puts the agent's name on an asset it wrote itself", async () => {
    const project = "proj-note-asset";
    const index = getProjectIndexStore(root);
    const bundle = projectBundleDir(root, project);
    await mkdir(join(bundle, "assets"), { recursive: true });
    await writeFile(join(bundle, "assets", "digest.html"), "<h1>digest</h1>", "utf8");

    await index.noteAgentFileWrite(project, {
      path: "assets/digest.html",
      verb: "create",
      agentSlug: SLUG,
    });

    const { assets } = await index.listAssetsIn(project);
    const asset = assets.find((a) => a.path === "assets/digest.html");
    assert.equal(asset?.created_by, SLUG);
    assert.equal(asset?.created_by_kind, "agent");
    assert.ok(asset?.created_at);
  });

  it("survives the reconcile that indexes the same file", async () => {
    const project = "proj-note-page";
    const index = getProjectIndexStore(root);
    const bundle = projectBundleDir(root, project);
    await mkdir(join(bundle, "pages"), { recursive: true });
    await writeFile(
      join(bundle, "pages", "brief.md"),
      "---\ntype: Page\ntitle: Brief\n---\n\nwritten through the tool\n",
      "utf8",
    );

    await index.noteAgentFileWrite(project, {
      path: "pages/brief.md",
      verb: "create",
      agentSlug: SLUG,
    });

    // `tree` reconciles, which adopts anything the index has not seen. The
    // adoption must index the Page without renaming it to the filesystem.
    const entries: Array<{ path: string; created_by?: string; kind: string }> = [];
    const walk = (nodes: any[]) =>
      nodes.forEach((n) => (n.kind === "file" ? entries.push(n) : walk(n.children ?? [])));
    walk((await index.tree(project)).entries);

    const page = entries.find((e) => e.path === "pages/brief.md");
    assert.ok(page, "the Page is indexed");
    assert.equal(page?.created_by, SLUG, "and still belongs to the agent that wrote it");
  });
});
