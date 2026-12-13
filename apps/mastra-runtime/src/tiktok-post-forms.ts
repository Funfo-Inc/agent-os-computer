import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { WorkspaceScope } from "./workspace-scope.js";
import type { Hono, Env } from "hono";
import { loadEnv } from "./config.js";
import { fetchTiktokAuth, parseTiktokPostSettings, runTiktokPost, reviewedVideo, tiktokPostInput, workspaceVideo } from "./tools/tiktok.js";

/** Only the authenticated control plane supplies these segments. Older callers
 * keep access to agent-shared videos and cannot open personal folders. */
function memberScope(value: { kind?: string; person?: string; conversation?: string } | undefined): WorkspaceScope {
  if (value?.kind === "person" && typeof value.person === "string" && /^[a-z0-9._-]{1,128}$/i.test(value.person)) {
    return { kind: "person", key: `p-${value.person}`, person: value.person };
  }
  if (value?.kind === "conversation" && /^[0-9a-f-]{36}$/i.test(value.conversation ?? "")) {
    return { kind: "conversation", key: `c-${value.conversation}`, person: null, conversation: value.conversation! };
  }
  return { kind: "none", key: "none" };
}

/** Gateway-authenticated, called only by the member's posting form. Never
 * resumes an agent, and keeps a durable idempotency marker across HTTP retries. */
type PostFormDependencies = {
  root: () => string;
  auth: typeof fetchTiktokAuth;
  post: typeof runTiktokPost;
};
const defaults: PostFormDependencies = { root: () => loadEnv().root, auth: fetchTiktokAuth, post: runTiktokPost };
export function registerTiktokPostFormRoutes<E extends Env>(app: Hono<E>, deps: PostFormDependencies = defaults) {
  app.post("/admin/tiktok/post-form", async c => {
    const body = await c.req.json().catch(() => null);
    const input = tiktokPostInput.safeParse(body?.input);
    const settings = parseTiktokPostSettings(body?.settings);
    if (typeof body?.accountOpenId !== "string" || !body.accountOpenId || !input.success || !settings || !/^[a-z0-9][a-z0-9._-]{0,127}$/i.test(body?.agentSlug ?? "") || !/^[0-9a-f-]{36}$/i.test(body?.formId ?? "") || !/^[0-9a-f]{64}$/.test(body?.videoSha256 ?? "")) return c.json({ error: "Invalid posting form" }, 400);
    const dir = join(deps.root(), "agents", body.agentSlug, "tiktok-post-forms");
    await mkdir(dir, { recursive: true });
    const file = join(dir, `${body.formId}.json`);
    try { await writeFile(file, JSON.stringify({ status: "posting" }), { flag: "wx" }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      // A concurrent request can see the exclusive marker before its write finishes.
      const previous = await readFile(file, "utf8").then(text => JSON.parse(text)).catch(() => ({}));
      return c.json(previous.result ?? { error: "This post was already submitted. Check the account before posting again." }, previous.status === "complete" ? 200 : 409);
    }
    try {
      const auth = await deps.auth(body.agentSlug);
      if (auth.openId !== body.accountOpenId) throw new Error("The connected TikTok account changed. Prepare a new posting form.");
      const result = await deps.post(body.agentSlug, auth, input.data, null, settings, body.videoSha256, memberScope(body.workspaceScope));
      await writeFile(file, JSON.stringify({ status: "complete", result }));
      return c.json(result);
    } catch (error) {
      const result = { error: error instanceof Error ? error.message : "Posting failed" };
      await writeFile(file, JSON.stringify({ status: "failed", result }));
      return c.json(result, 400);
    }
  });
  app.post("/admin/tiktok/post-form/video", async c => {
    const body = await c.req.json().catch(() => null);
    const input = tiktokPostInput.safeParse(body?.input);
    if (!input.success || !/^[a-z0-9][a-z0-9._-]{0,127}$/i.test(body?.agentSlug ?? "")) return c.json({ error: "Invalid posting form" }, 400);
    if (!/^[0-9a-f]{64}$/.test(body.videoSha256 ?? "")) return c.json({ error: "Invalid video fingerprint" }, 400);
    let file;
    let video;
    try {
      file = await workspaceVideo(body.agentSlug, input.data.video, memberScope(body.workspaceScope));
      video = await reviewedVideo(file, body.videoSha256);
    } catch {
      return c.json({ error: "Video unavailable. Ask the agent to prepare a new posting form." }, 404);
    }
    const range = typeof body.range === "string" ? /^bytes=(\d+)-(\d*)$/.exec(body.range) : null;
    const start = range ? Number(range[1]) : 0;
    const end = range?.[2] ? Math.min(Number(range[2]), file.size - 1) : file.size - 1;
    if (!Number.isSafeInteger(start) || start > end || end >= file.size) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${file.size}` } });
    const headers = new Headers({ "Content-Type": file.mime, "Content-Length": String(end - start + 1), "Accept-Ranges": "bytes", "Cache-Control": "private, no-store" });
    if (range) headers.set("Content-Range", `bytes ${start}-${end}/${file.size}`);
    return new Response(video.slice(start, end + 1).stream(), { status: range ? 206 : 200, headers });
  });
}
