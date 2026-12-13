import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { createTool } from "@mastra/core/tools";

import { resolveToolsByName } from "../tools";
import {
  makeBrowserUploadTool,
  resolveUploadPath,
  type FileChooserLike,
  type UploadManagerLike,
} from "./browser-upload";

/**
 * Drives `browser_upload` end-to-end against a fake BrowserManager and a
 * temp MASTRA_ROOT — the full execute path (identity resolution, which files
 * may leave the box, input-vs-picker targeting) with no Chromium involved.
 */

const SLUG = "browser-bot";
const USER = "wei_example.com";
const ATTACHMENT_REL = `users/${USER}/workspace/thread-1/attachments/obj-1/receipt.pdf`;

function freshRoot(): string {
  process.env.TENANT_ID = "test-tenant";
  process.env.FUNFO_GATEWAY_SECRET = "test-gateway-secret";
  process.env.MASTRA_ROOT = mkdtempSync(join(tmpdir(), "browser-upload-"));
  return process.env.MASTRA_ROOT;
}

function agentRoot(root: string): string {
  return join(root, "agents", SLUG);
}

function writeAgentFile(root: string, rel: string, body = "bytes"): string {
  const abs = join(agentRoot(root), rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, body);
  return realpathSync(abs);
}

type ExecContext = Parameters<NonNullable<ReturnType<typeof createTool>["execute"]>>[1];

function contextWith(values: Record<string, unknown>): ExecContext {
  return { requestContext: { get: (key: string) => values[key] } } as unknown as ExecContext;
}

/** The context an interactive web chat carries. */
function chatContext(): ExecContext {
  return contextWith({ user_email: "wei@example.com", session_id: "thread-1" });
}

type Calls = { setInputFiles: string[][]; clicks: number; chooserFiles: string[][] };

function fakeManager(input: {
  /** What `setInputFiles` on the target throws; omitted = the target is a file input. */
  inputError?: string;
  /** The chooser a click opens; omitted = the click opens nothing. */
  chooser?: boolean;
  chooserError?: string;
}): { manager: UploadManagerLike; calls: Calls } {
  const calls: Calls = { setInputFiles: [], clicks: 0, chooserFiles: [] };
  const chooser: FileChooserLike = {
    setFiles: async (files) => {
      if (input.chooserError) throw new Error(input.chooserError);
      calls.chooserFiles.push(files);
    },
  };
  return {
    calls,
    manager: {
      getPage: () => ({
        waitForEvent: () =>
          input.chooser ? Promise.resolve(chooser) : Promise.reject(new Error("Timeout 10000ms exceeded")),
      }),
      getLocator: () => ({
        setInputFiles: async (files) => {
          if (input.inputError) throw new Error(input.inputError);
          calls.setInputFiles.push(files);
        },
        click: async () => {
          calls.clicks += 1;
        },
      }),
    },
  };
}

function uploadTool(manager: UploadManagerLike, slug: string = SLUG) {
  return makeBrowserUploadTool(async () => manager, slug);
}

test("a file input gets the chat attachment's bytes straight from the workspace", async () => {
  const root = freshRoot();
  const abs = writeAgentFile(root, ATTACHMENT_REL);
  const { manager, calls } = fakeManager({});

  const result = (await uploadTool(manager).execute!(
    { ref: "@e7", paths: [ATTACHMENT_REL] },
    chatContext(),
  )) as Record<string, unknown>;

  assert.equal(result.success, true);
  assert.deepEqual(calls.setInputFiles, [[abs]]);
  assert.equal(calls.clicks, 0, "a real file input is never clicked");
  assert.deepEqual(result.attached, [{ path: ATTACHMENT_REL, filename: "receipt.pdf", bytes: 5 }]);
  assert.match(String(result.hint), /submit/);
});

test("a button that opens the picker is clicked with the chooser intercepted", async () => {
  const root = freshRoot();
  const abs = writeAgentFile(root, ATTACHMENT_REL);
  const { manager, calls } = fakeManager({
    inputError: "Error: Node is not an HTMLInputElement",
    chooser: true,
  });

  const result = (await uploadTool(manager).execute!(
    { ref: "@e3", paths: [ATTACHMENT_REL] },
    chatContext(),
  )) as Record<string, unknown>;

  assert.equal(result.success, true);
  assert.equal(calls.clicks, 1);
  assert.deepEqual(calls.chooserFiles, [[abs]]);
});

test("a click that opens no picker says how to target the field instead", async () => {
  const root = freshRoot();
  writeAgentFile(root, ATTACHMENT_REL);
  const { manager } = fakeManager({ inputError: "Error: Not an input[type=file] element" });

  const result = (await uploadTool(manager).execute!(
    { ref: "@e3", paths: [ATTACHMENT_REL] },
    chatContext(),
  )) as Record<string, unknown>;

  assert.equal(result.success, false);
  assert.match(String(result.hint), /did not open a file picker/);
  assert.match(String(result.hint), /input\[type=file\]/);
});

test("several files on a single-file field come back as a hint, not a stack trace", async () => {
  const root = freshRoot();
  writeAgentFile(root, ATTACHMENT_REL);
  const second = `users/${USER}/workspace/thread-1/outputs/summary.csv`;
  writeAgentFile(root, second);
  const { manager } = fakeManager({
    inputError: "Error: Non-multiple file input can only accept single file",
  });

  const result = (await uploadTool(manager).execute!(
    { ref: "@e7", paths: [ATTACHMENT_REL, second] },
    chatContext(),
  )) as Record<string, unknown>;

  assert.equal(result.success, false);
  assert.match(String(result.hint), /one file at a time/);
});

test("other target failures (a stale ref) surface as a failed upload", async () => {
  const root = freshRoot();
  writeAgentFile(root, ATTACHMENT_REL);
  const { manager, calls } = fakeManager({ inputError: "Timeout 10000ms exceeded." });

  const result = (await uploadTool(manager).execute!(
    { ref: "@e99", paths: [ATTACHMENT_REL] },
    chatContext(),
  )) as Record<string, unknown>;

  assert.equal(result.success, false);
  assert.match(String(result.hint), /Upload failed: Timeout/);
  assert.equal(calls.clicks, 0, "only a not-a-file-input refusal falls back to clicking");
});

test("an absolute path inside the agent root is accepted like its relative form", async () => {
  const root = freshRoot();
  const abs = writeAgentFile(root, ATTACHMENT_REL);
  const { manager, calls } = fakeManager({});

  const result = (await uploadTool(manager).execute!(
    { ref: "@e7", paths: [join(agentRoot(root), ATTACHMENT_REL)] },
    chatContext(),
  )) as Record<string, unknown>;

  assert.equal(result.success, true);
  assert.deepEqual(calls.setInputFiles, [[abs]]);
});

// Upload sends bytes OFF the box, so which files it may read is the security
// boundary — none of these may reach the browser.
for (const [label, rel] of [
  ["another user's attachment", "users/someone_else.com/workspace/t/attachments/o/payroll.xlsx"],
  ["a credential home", ".config/gws/token"],
  ["the browser profile", ".config/browser/profile/Default/Cookies"],
  ["a path escaping the agent root", "../other-agent/users/wei_example.com/workspace/secret.txt"],
] as const) {
  test(`refuses ${label}`, async () => {
    const root = freshRoot();
    writeAgentFile(root, ATTACHMENT_REL);
    mkdirSync(join(root, "agents", "other-agent", "users", USER, "workspace"), { recursive: true });
    writeFileSync(join(root, "agents", "other-agent", "users", USER, "workspace", "secret.txt"), "x");
    if (!rel.startsWith("..")) writeAgentFile(root, rel);
    const { manager, calls } = fakeManager({});

    const result = (await uploadTool(manager).execute!(
      { ref: "@e7", paths: [ATTACHMENT_REL, rel] },
      chatContext(),
    )) as Record<string, unknown>;

    assert.equal(result.success, false);
    assert.match(String(result.hint), /can't be uploaded/);
    assert.equal(calls.setInputFiles.length, 0, "nothing is attached when any path is refused");
  });
}

test("a symlink in the user's folder can't smuggle out a hidden file", async () => {
  const root = freshRoot();
  writeAgentFile(root, ".config/gh/hosts.yml", "oauth_token: ghp_x");
  const link = join(agentRoot(root), `users/${USER}/workspace/thread-1/outputs/hosts.yml`);
  mkdirSync(dirname(link), { recursive: true });
  symlinkSync(join(agentRoot(root), ".config/gh/hosts.yml"), link);

  const resolved = await resolveUploadPath(
    agentRoot(root),
    USER,
    `users/${USER}/workspace/thread-1/outputs/hosts.yml`,
  );

  assert.equal(resolved.ok, false);
  assert.match(!resolved.ok ? resolved.hint : "", /hidden folders/);
});

test("a run with no user may upload agent files but nothing under users/", async () => {
  const root = freshRoot();
  writeAgentFile(root, "outputs/brochure.pdf");
  writeAgentFile(root, ATTACHMENT_REL);

  const shared = await resolveUploadPath(agentRoot(root), null, "outputs/brochure.pdf");
  const personal = await resolveUploadPath(agentRoot(root), null, ATTACHMENT_REL);

  assert.equal(shared.ok, true);
  assert.equal(personal.ok, false);
  assert.match(!personal.ok ? personal.hint : "", /no user/);
});

test("missing files and folders are refused with a pointer to the right path", async () => {
  const root = freshRoot();
  writeAgentFile(root, ATTACHMENT_REL);

  const missing = await resolveUploadPath(agentRoot(root), USER, `users/${USER}/workspace/nope.pdf`);
  const folder = await resolveUploadPath(agentRoot(root), USER, `users/${USER}/workspace`);

  assert.equal(missing.ok, false);
  assert.match(!missing.ok ? missing.hint : "", /raw/);
  assert.equal(folder.ok, false);
  assert.match(!folder.ok ? folder.hint : "", /folder, not a file/);
});

test("the schema rejects a call with no files before anything runs", async () => {
  freshRoot();
  const { manager, calls } = fakeManager({});

  const result = (await uploadTool(manager).execute!(
    { ref: "@e7", paths: [] },
    chatContext(),
  )) as Record<string, unknown>;

  assert.notEqual(result.success, true);
  assert.equal(calls.setInputFiles.length, 0);
});

// Agents installed before the tool existed carry no `browser_upload` in their
// tool_names — like the takeover card, it rides along with any browser tool.
test("any browser tool attaches browser_upload; no browser tool attaches nothing", () => {
  freshRoot();
  const browsing = resolveToolsByName(["browser_goto"], { agentSlug: SLUG });
  const notBrowsing = resolveToolsByName(["group_read"], { agentSlug: SLUG });

  assert.ok(browsing.browser_upload, "browser_upload rides along with browser_goto");
  assert.ok(browsing.browser_request_takeover, "the takeover card still rides along too");
  assert.equal(notBrowsing.browser_upload, undefined);
});

test("with per-request scoping, a group conversation uploads only its own files", async () => {
  const root = freshRoot();
  const group = `users/${USER}/workspace/g1/table.csv`;
  const personal = `users/${USER}/workspace/dm/payslip.pdf`;
  const otherPersonGroup = "users/someone_else/workspace/g1/notes.txt";
  for (const rel of [group, personal, otherPersonGroup]) writeAgentFile(root, rel);
  const scope = { kind: "conversation", key: "c-g1", person: USER, conversation: "g1" } as const;
  assert.equal((await resolveUploadPath(agentRoot(root), USER, group, scope)).ok, true);
  assert.equal((await resolveUploadPath(agentRoot(root), USER, otherPersonGroup, scope)).ok, true);
  const refused = await resolveUploadPath(agentRoot(root), USER, personal, scope);
  assert.equal(refused.ok, false);
  assert.match(refused.ok ? "" : refused.hint, /another person or conversation/);
});
