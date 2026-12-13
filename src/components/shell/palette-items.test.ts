import assert from "node:assert/strict";
import { test } from "node:test";

import { visibleNavModules } from "./navigation";
import {
  buildPaletteItems,
  groupPaletteItems,
  isPinnedThread,
  type PaletteActions,
  type PaletteItem,
  type PaletteSources,
} from "./palette-items";

const t = (key: string, values?: Record<string, string | number>) =>
  key.replace(/\{(\w+)\}/g, (match, token) => String(values?.[token] ?? match));

const ME = "user-me";
const KIRK = "user-kirk";

function sources(over: Partial<PaletteSources> = {}): PaletteSources {
  return {
    workspaceSlug: "ws",
    modules: visibleNavModules("member"),
    agents: [
      { id: "ben", name: "Browser Ben", handle: "@ben", ownerUserId: ME, isOwner: true, canRun: true, runVisibility: "private" },
      { id: "dana", name: "Diagram Dana", handle: "@dana", ownerUserId: KIRK, isOwner: false, canRun: true, runVisibility: "private" },
      { id: "yara", name: "YouTube Yara", handle: "@yara", ownerUserId: KIRK, isOwner: false, canRun: true, runVisibility: "public" },
      { id: "locked", name: "Locked Leo", handle: "@locked", ownerUserId: KIRK, isOwner: false, canRun: false, runVisibility: "private" },
    ],
    conversations: [
      { id: "t1", title: "Quarterly numbers", agents: ["Browser Ben"], saved: true, persisted: true, runtimeAgentSlug: "ben" },
      { id: "t2", title: "Not pinned", agents: ["Browser Ben"], saved: false, persisted: true, runtimeAgentSlug: "ben" },
      { id: "cv_agent_ben", title: "Browser Ben", agents: ["Browser Ben"], saved: true, persisted: false, runtimeAgentSlug: "ben" },
    ],
    members: new Map([
      [ME, { userId: ME, name: "Wei", email: "wei@example.com", avatarUrl: null, role: "owner" }],
      [KIRK, { userId: KIRK, name: "Kirk", email: "kirk@example.com", avatarUrl: null, role: "member" }],
    ]),
    callerUserId: ME,
    projects: [
      { id: "p1", name: "Welcome", archived_at: null },
      { id: "p2", name: "Old launch", archived_at: "2026-01-01" },
    ],
    t,
    ...over,
  };
}

function recorder() {
  const calls: string[] = [];
  const actions: PaletteActions = {
    openModule: (id) => calls.push(`module:${id}`),
    openChat: (id) => calls.push(`chat:${id}`),
    openAgent: (id) => calls.push(`agent:${id}`),
    openPage: (href) => calls.push(`page:${href}`),
    openHref: (href) => calls.push(`href:${href}`),
  };
  return { calls, actions };
}

const build = (over: Partial<PaletteSources> = {}) => {
  const { calls, actions } = recorder();
  const items = buildPaletteItems(sources(over), actions);
  const byId = (id: string) => items.find((item) => item.id === id);
  return { calls, items, byId };
};

const labels = (items: readonly PaletteItem[], group: PaletteItem["group"]) =>
  items.filter((item) => item.group === group).map((item) => item.label);

test("agents are split by the viewer's relationship, and one they can't run is left out", () => {
  const { items, byId } = build();
  assert.deepEqual(labels(items, "My agents"), ["Browser Ben"]);
  assert.deepEqual(labels(items, "Agents shared with me"), ["Diagram Dana"]);
  assert.deepEqual(labels(items, "Public agents"), ["YouTube Yara"]);
  assert.equal(byId("agent:locked"), undefined);
  assert.equal(byId("agent-settings:locked"), undefined);
  // Own agents show their handle; someone else's show who owns them.
  assert.equal(byId("agent:ben")!.hint, "@ben");
  assert.equal(byId("agent:dana")!.hint, "Kirk");
  assert.match(byId("agent:dana")!.keywords!, /^@dana /);
});

test("an agent row opens a chat and its settings row opens its page", () => {
  const { calls, byId } = build();
  byId("agent:ben")!.onRun();
  byId("agent-settings:ben")!.onRun();
  assert.deepEqual(calls, ["chat:cv_agent_ben", "agent:ben"]);
  assert.equal(byId("agent-settings:ben")!.label, "Browser Ben settings");
});

test("pinned threads: only saved, session-backed threads, with the agent's name", () => {
  const { calls, items, byId } = build();
  assert.deepEqual(labels(items, "Pinned"), ["Quarterly numbers"]);
  assert.equal(byId("pinned:t1")!.hint, "Browser Ben");
  byId("pinned:t1")!.onRun();
  assert.deepEqual(calls, ["chat:t1"]);
  assert.equal(isPinnedThread({ saved: true, persisted: true, runtimeAgentSlug: undefined }), false);
});

test("a pinned thread whose agent is gone keeps the name it was saved with", () => {
  const { byId } = build({ agents: [] });
  assert.equal(byId("pinned:t1")!.hint, "Browser Ben");
});

test("members: everyone but the viewer, opening their team on the org chart", () => {
  const { calls, items, byId } = build();
  assert.deepEqual(labels(items, "Members"), ["Kirk"]);
  assert.equal(byId("member:user-kirk")!.keywords, "kirk@example.com");
  byId("member:user-kirk")!.onRun();
  assert.deepEqual(calls, ["href:/ws/hq/home?member=user-kirk"]);
});

test("no member rows until the roster says who is looking", () => {
  const { items } = build({ callerUserId: null });
  assert.deepEqual(labels(items, "Members"), []);
});

test("a member without a name is listed by email", () => {
  const { byId } = build({
    members: new Map([[KIRK, { userId: KIRK, name: null, email: "kirk@example.com", avatarUrl: null, role: "member" }]]),
  });
  assert.equal(byId("member:user-kirk")!.label, "kirk@example.com");
});

test("archived projects are left out, and a project opens its Overview", () => {
  const { calls, items, byId } = build();
  assert.deepEqual(labels(items, "Projects"), ["Welcome"]);
  byId("proj:p1")!.onRun();
  assert.deepEqual(calls, ["href:/ws/projects/p1/overview"]);
});

test("pages: hidden ones are left out, and Audit only shows to owners and admins", () => {
  const member = build();
  assert.ok(member.byId("page:settings:Keychain"));
  // HQ's views are tabs, not sidebar pages.
  assert.equal(member.byId("page:chat:skills"), undefined);
  assert.equal(member.byId("mod:audit"), undefined);
  assert.equal(labels(member.items, "Pages").includes("Traces"), false);

  const owner = build({ modules: visibleNavModules("owner") });
  assert.ok(owner.byId("mod:audit"));
  assert.ok(labels(owner.items, "Pages").includes("Traces"));

  member.byId("page:settings:Keychain")!.onRun();
  member.byId("mod:inbox")!.onRun();
  assert.deepEqual(member.calls, ["page:/ws/settings/keychain", "module:inbox"]);
});

const found = (query: string, over: Partial<PaletteSources> = {}) =>
  groupPaletteItems(build(over).items, query).map(([group, items]) => [group, items.map((item) => item.label)]);

test("an empty query lists everything, sections in their fixed order", () => {
  const groups = found("").map(([group]) => group);
  assert.deepEqual(groups, [
    "Pinned", "My agents", "Agents shared with me", "Public agents", "Members", "Projects", "Pages", "Agent settings", "Modules",
  ]);
});

test("every word has to match, anywhere in the row", () => {
  assert.deepEqual(found("ben settings"), [["Agent settings", ["Browser Ben settings"]]]);
  // The words need not be next to each other, or in this order.
  assert.deepEqual(found("settings ben"), [["Agent settings", ["Browser Ben settings"]]]);
  assert.deepEqual(found("ben nothing"), []);
});

test("a person's name finds them and the agents they own", () => {
  assert.deepEqual(found("kirk"), [
    ["Agents shared with me", ["Diagram Dana"]],
    ["Public agents", ["YouTube Yara"]],
    ["Members", ["Kirk"]],
    ["Agent settings", ["Diagram Dana settings", "YouTube Yara settings"]],
  ]);
  // Their email finds the person alone.
  assert.deepEqual(found("kirk@example.com"), [["Members", ["Kirk"]]]);
});

test("a section's name lists the section, in any language", () => {
  assert.deepEqual(found("pinned"), [["Pinned", ["Quarterly numbers"]]]);
  assert.deepEqual(found("ピン留め"), [["Pinned", ["Quarterly numbers"]]]);
  assert.deepEqual(found("成员").find(([group]) => group === "Members"), ["Members", ["Kirk"]]);
});

test("a pinned thread is found by its agent's name or handle", () => {
  assert.deepEqual(found("quarterly"), [["Pinned", ["Quarterly numbers"]]]);
  assert.equal(found("@ben")[0]![0], "Pinned");
});

test("case and character width don't matter", () => {
  assert.deepEqual(found("ＢＥＮ　ＳＥＴＴＩＮＧＳ"), [["Agent settings", ["Browser Ben settings"]]]);
});
