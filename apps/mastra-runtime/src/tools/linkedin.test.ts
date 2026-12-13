import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";

import { TOOL_AUTH_REQUIREMENTS } from "./auth-requirements.js";
import {
  LINKEDIN_API_VERSION,
  buildLinkedinPostBody,
  describeLinkedinError,
  escapeLittleText,
  parseLinkPreview,
  parseLinkedinPostUrn,
  uploadLinkedinVideo,
  type FetchLike,
  type LinkedinAuth,
} from "./linkedin-api.js";
import {
  LINKEDIN_TOOL_IDS,
  linkedinDeletePostTool,
  linkedinEditPostTool,
  linkedinEditProblem,
  linkedinExpiryNote,
  linkedinPostProblem,
  linkedinPostTool,
  publishLinkedinPost,
  readLinkedinLedger,
  setLinkedinLedgerPath,
  setLinkedinMediaSettleMs,
  setLinkedinTestHooks,
  type LinkedinPostInput,
} from "./linkedin.js";

const AUTH: LinkedinAuth = {
  accessToken: "token-abc",
  personUrn: "urn:li:person:Xy12AbC",
  name: "Mei Tanaka",
  expiresAt: Date.now() + 50 * 86_400_000,
};

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };

/** A scripted LinkedIn: each handler matches a URL fragment and answers once or forever. */
function fakeLinkedin(
  routes: Array<{ match: (call: Call) => boolean; respond: (call: Call) => Response }>,
): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries((init.headers ?? {}) as Record<string, string>)) {
      headers[key.toLowerCase()] = value;
    }
    let body: unknown = init.body;
    if (typeof init.body === "string") {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    const call: Call = { url, method: init.method ?? "GET", headers, body };
    calls.push(call);
    const route = routes.find((candidate) => candidate.match(call));
    if (!route) return new Response(JSON.stringify({ message: `unexpected ${call.method} ${url}` }), { status: 599 });
    return route.respond(call);
  };
  return { fetch: fetchImpl, calls };
}

const json = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" }, ...init });

const postCreated = (urn = "urn:li:share:7390000000000000001") =>
  new Response(null, { status: 201, headers: { "x-restli-id": urn } });

let root = "";
const SLUG = "linkedin-lena";

before(() => {
  process.env.TENANT_ID = "test-tenant";
  process.env.FUNFO_GATEWAY_SECRET = "test-gateway-secret";
  root = mkdtempSync(join(tmpdir(), "linkedin-"));
  process.env.MASTRA_ROOT = root;
  mkdirSync(join(root, "agents", SLUG), { recursive: true });
  setLinkedinMediaSettleMs(0);
});

beforeEach(() => {
  const ledgerDir = mkdtempSync(join(tmpdir(), "linkedin-ledger-"));
  setLinkedinLedgerPath((slug) => join(ledgerDir, `${slug}.json`));
});

after(() => {
  setLinkedinTestHooks(null);
  setLinkedinLedgerPath(null);
});

describe("little text", () => {
  it("escapes every reserved character LinkedIn would read as markup", () => {
    assert.equal(
      escapeLittleText("Q3 (draft) *bold* _x_ ~y~ a|b {c} [d] <e> @f \\g"),
      "Q3 \\(draft\\) \\*bold\\* \\_x\\_ \\~y\\~ a\\|b \\{c\\} \\[d\\] \\<e\\> \\@f \\\\g",
    );
  });

  it("keeps hashtags live, in any script, and escapes a # that isn't one", () => {
    assert.equal(escapeLittleText("#hiring #採用 now"), "#hiring #採用 now");
    assert.equal(escapeLittleText("C# and # alone and x#y"), "C\\# and \\# alone and x\\#y");
    assert.equal(escapeLittleText("(#tag)"), "\\(#tag\\)");
  });
});

describe("post ids", () => {
  it("reads share and ugcPost URNs from links and URNs", () => {
    assert.equal(
      parseLinkedinPostUrn("https://www.linkedin.com/feed/update/urn:li:share:7390000000000000001/"),
      "urn:li:share:7390000000000000001",
    );
    assert.equal(
      parseLinkedinPostUrn("https://www.linkedin.com/feed/update/urn%3Ali%3AugcPost%3A7390000000000000002"),
      "urn:li:ugcPost:7390000000000000002",
    );
    assert.equal(parseLinkedinPostUrn("urn:li:share:7390000000000000003"), "urn:li:share:7390000000000000003");
  });

  it("refuses activity URNs and other links", () => {
    assert.equal(parseLinkedinPostUrn("https://www.linkedin.com/feed/update/urn:li:activity:7390000000000000004/"), null);
    assert.equal(parseLinkedinPostUrn("https://example.com/post/1"), null);
  });
});

describe("post body", () => {
  it("is a published member post on the main feed with escaped text", () => {
    assert.deepEqual(
      buildLinkedinPostBody({ author: AUTH.personUrn, text: "Hello (world)", visibility: "PUBLIC" }),
      {
        author: "urn:li:person:Xy12AbC",
        commentary: "Hello \\(world\\)",
        visibility: "PUBLIC",
        distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
        lifecycleState: "PUBLISHED",
        isReshareDisabledByAuthor: false,
      },
    );
  });
});

describe("describeLinkedinError", () => {
  it("asks for a reconnect on 401", () => {
    const err = describeLinkedinError(401, { message: "Invalid access token" });
    assert.equal(err.needsReconnect, true);
    assert.match(err.message, /request_connection/);
  });

  it("names the daily limit, duplicates and a retired version", () => {
    assert.match(describeLinkedinError(429, {}).message, /daily limit/);
    assert.match(
      describeLinkedinError(422, { message: "Content is a duplicate of urn:li:share:1" }).message,
      /duplicate/,
    );
    assert.match(describeLinkedinError(426, {}).message, new RegExp(LINKEDIN_API_VERSION));
  });
});

describe("linkedinPostProblem", () => {
  const ok: LinkedinPostInput = { text: "Hello" };

  it("accepts a plain post and each single attachment", () => {
    assert.equal(linkedinPostProblem(ok), null);
    assert.equal(linkedinPostProblem({ ...ok, images: ["a.png", "b.jpg"] }), null);
    assert.equal(linkedinPostProblem({ ...ok, document: { path: "deck.pdf", title: "Deck" } }), null);
    assert.equal(linkedinPostProblem({ ...ok, video: { path: "clip.mp4" } }), null);
    assert.equal(linkedinPostProblem({ ...ok, link: { url: "https://example.com" } }), null);
    assert.equal(
      linkedinPostProblem({ ...ok, poll: { question: "Which?", options: ["A", "B"] } }),
      null,
    );
  });

  it("rejects what LinkedIn would", () => {
    assert.match(linkedinPostProblem({ text: "  " })!, /empty/);
    assert.match(linkedinPostProblem({ text: "x".repeat(3001) })!, /3001 characters/);
    assert.match(
      linkedinPostProblem({ ...ok, images: ["a.png"], poll: { question: "Q", options: ["A", "B"] } })!,
      /one kind of attachment/,
    );
    assert.match(linkedinPostProblem({ ...ok, images: Array.from({ length: 21 }, (_, i) => `${i}.png`) })!, /20 images/);
    assert.match(linkedinPostProblem({ ...ok, images: ["a.webp"] })!, /JPG, PNG or GIF/);
    assert.match(linkedinPostProblem({ ...ok, document: { path: "a.key", title: "x" } })!, /PDF/);
    assert.match(linkedinPostProblem({ ...ok, video: { path: "a.mov" } })!, /MP4/);
    assert.match(linkedinPostProblem({ ...ok, link: { url: "ftp://x" } })!, /https/);
    assert.match(linkedinPostProblem({ ...ok, poll: { question: "Q", options: ["A"] } })!, /2 to 4/);
    assert.match(
      linkedinPostProblem({ ...ok, poll: { question: "Q", options: ["A", "x".repeat(31)] } })!,
      /30/,
    );
    assert.match(linkedinPostProblem({ ...ok, poll: { question: "Q", options: ["A", "a"] } })!, /same/);
  });

  it("checks edits too", () => {
    assert.equal(linkedinEditProblem({ post: "urn:li:share:7390000000000000001", text: "New" }), null);
    assert.match(linkedinEditProblem({ post: "urn:li:activity:7390000000000000001", text: "New" })!, /link or URN/);
  });
});

describe("link previews", () => {
  it("reads Open Graph tags in either attribute order and resolves the image", () => {
    const html = `<html><head>
      <meta content="Launch day &amp; more" property="og:title">
      <meta name="description" content="Plain description">
      <meta property="og:image" content="/img/card.png">
      <title>Fallback</title></head></html>`;
    assert.deepEqual(parseLinkPreview(html, "https://example.com/blog/post"), {
      title: "Launch day & more",
      description: "Plain description",
      imageUrl: "https://example.com/img/card.png",
    });
  });

  it("falls back to the page title", () => {
    assert.deepEqual(parseLinkPreview("<title>Only a title</title>", "https://example.com"), {
      title: "Only a title",
      description: null,
      imageUrl: null,
    });
  });
});

describe("publishLinkedinPost", () => {
  it("posts text once and records it", async () => {
    const li = fakeLinkedin([{ match: (c) => c.url.endsWith("/rest/posts"), respond: () => postCreated() }]);
    setLinkedinTestHooks({ fetch: li.fetch });
    const result = await publishLinkedinPost(SLUG, AUTH, { text: "We're hiring (Tokyo) #hiring" });
    assert.equal(result.urn, "urn:li:share:7390000000000000001");
    assert.equal(result.url, "https://www.linkedin.com/feed/update/urn:li:share:7390000000000000001/");
    assert.equal(result.reconnectSoon, false);
    assert.equal(li.calls.length, 1);
    const call = li.calls[0]!;
    assert.equal(call.headers["linkedin-version"], LINKEDIN_API_VERSION);
    assert.equal(call.headers["x-restli-protocol-version"], "2.0.0");
    assert.equal(call.headers.authorization, "Bearer token-abc");
    assert.equal((call.body as { commentary: string }).commentary, "We're hiring \\(Tokyo\\) #hiring");
    const ledger = await readLinkedinLedger(SLUG);
    assert.equal(ledger.length, 1);
    assert.equal(ledger[0]!.kind, "text");
    assert.equal(ledger[0]!.text, "We're hiring (Tokyo) #hiring");
  });

  it("uploads images, then posts them as a gallery with alt text", async () => {
    writeFileSync(join(root, "agents", SLUG, "a.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    writeFileSync(join(root, "agents", SLUG, "b.jpg"), Buffer.from([0xff, 0xd8, 0xff]));
    let n = 0;
    const li = fakeLinkedin([
      {
        match: (c) => c.url.includes("/rest/images?action=initializeUpload"),
        respond: () => {
          n += 1;
          return json({ value: { uploadUrl: `https://upload.example/img${n}`, image: `urn:li:image:I${n}` } });
        },
      },
      { match: (c) => c.url.startsWith("https://upload.example/"), respond: () => new Response(null, { status: 201 }) },
      { match: (c) => c.url.endsWith("/rest/posts"), respond: () => postCreated() },
    ]);
    setLinkedinTestHooks({ fetch: li.fetch });
    await publishLinkedinPost(SLUG, AUTH, {
      text: "Team day",
      images: ["a.png", "b.jpg"],
      image_alt_texts: ["The team"],
    });
    const init = li.calls.find((c) => c.url.includes("initializeUpload"))!;
    assert.deepEqual(init.body, { initializeUploadRequest: { owner: AUTH.personUrn } });
    const put = li.calls.find((c) => c.method === "PUT")!;
    assert.equal(put.headers["content-type"], "image/png");
    const post = li.calls.at(-1)!;
    assert.deepEqual((post.body as { content: unknown }).content, {
      multiImage: { images: [{ id: "urn:li:image:I1", altText: "The team" }, { id: "urn:li:image:I2" }] },
    });
  });

  it("builds a link card from the page when no title is given", async () => {
    const li = fakeLinkedin([
      {
        match: (c) => c.url === "https://example.com/launch",
        respond: () =>
          new Response(
            `<meta property="og:title" content="Launch"><meta property="og:description" content="We shipped"><meta property="og:image" content="https://example.com/card.png">`,
            { status: 200, headers: { "content-type": "text/html" } },
          ),
      },
      {
        match: (c) => c.url === "https://example.com/card.png",
        respond: () => new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "image/png" } }),
      },
      {
        match: (c) => c.url.includes("/rest/images?action=initializeUpload"),
        respond: () => json({ value: { uploadUrl: "https://upload.example/thumb", image: "urn:li:image:T1" } }),
      },
      { match: (c) => c.url === "https://upload.example/thumb", respond: () => new Response(null, { status: 201 }) },
      { match: (c) => c.url.endsWith("/rest/posts"), respond: () => postCreated() },
    ]);
    setLinkedinTestHooks({ fetch: li.fetch });
    await publishLinkedinPost(SLUG, AUTH, { text: "Read this", link: { url: "https://example.com/launch" } });
    assert.deepEqual((li.calls.at(-1)!.body as { content: unknown }).content, {
      article: { source: "https://example.com/launch", title: "Launch", description: "We shipped", thumbnail: "urn:li:image:T1" },
    });
  });

  it("sends a poll with LinkedIn's shape and the default duration", async () => {
    const li = fakeLinkedin([{ match: (c) => c.url.endsWith("/rest/posts"), respond: () => postCreated() }]);
    setLinkedinTestHooks({ fetch: li.fetch });
    await publishLinkedinPost(SLUG, AUTH, { text: "Vote", poll: { question: "Office or remote?", options: ["Office", "Remote"] } });
    assert.deepEqual((li.calls[0]!.body as { content: unknown }).content, {
      poll: { question: "Office or remote?", options: [{ text: "Office" }, { text: "Remote" }], settings: { duration: "SEVEN_DAYS" } },
    });
  });

  it("never retries a publish that timed out, and says the post may be live", async () => {
    const li = fakeLinkedin([
      {
        match: (c) => c.url.endsWith("/rest/posts"),
        respond: () => {
          throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
        },
      },
    ]);
    setLinkedinTestHooks({ fetch: li.fetch });
    await assert.rejects(publishLinkedinPost(SLUG, AUTH, { text: "Hello" }), /MAY be live/);
    assert.equal(li.calls.length, 1);
    assert.deepEqual(await readLinkedinLedger(SLUG), []);
  });

  it("fails before LinkedIn for a file outside the workspace", async () => {
    const li = fakeLinkedin([]);
    setLinkedinTestHooks({ fetch: li.fetch });
    await assert.rejects(publishLinkedinPost(SLUG, AUTH, { text: "x", images: ["../../etc/x.png"] }), /escapes/);
    assert.equal(li.calls.length, 0);
  });
});

describe("uploadLinkedinVideo", () => {
  it("uploads each part, finalizes with the ETags, and waits for AVAILABLE", async () => {
    let polls = 0;
    const li = fakeLinkedin([
      {
        match: (c) => c.url.includes("action=initializeUpload"),
        respond: () =>
          json({
            value: {
              video: "urn:li:video:V1",
              uploadToken: "tok",
              uploadInstructions: [
                { uploadUrl: "https://upload.example/p1", firstByte: 0, lastByte: 3 },
                { uploadUrl: "https://upload.example/p2", firstByte: 4, lastByte: 5 },
              ],
            },
          }),
      },
      {
        match: (c) => c.url.startsWith("https://upload.example/p"),
        respond: (c) => new Response(null, { status: 200, headers: { etag: `etag-${c.url.slice(-1)}` } }),
      },
      { match: (c) => c.url.includes("action=finalizeUpload"), respond: () => new Response(null, { status: 200 }) },
      {
        match: (c) => c.url.includes("/rest/videos/urn%3Ali%3Avideo%3AV1"),
        respond: () => {
          polls += 1;
          return json({ status: polls < 2 ? "PROCESSING" : "AVAILABLE" });
        },
      },
    ]);
    const bytes = new Uint8Array([0, 1, 2, 3, 4, 5]);
    const urn = await uploadLinkedinVideo(
      AUTH,
      { size: bytes.length, readPart: async (first, last) => bytes.slice(first, last + 1) },
      li.fetch,
      { pollIntervalMs: 1, maxWaitMs: 1000 },
    );
    assert.equal(urn, "urn:li:video:V1");
    const finalize = li.calls.find((c) => c.url.includes("finalizeUpload"))!;
    assert.deepEqual(finalize.body, {
      finalizeUploadRequest: { video: "urn:li:video:V1", uploadToken: "tok", uploadedPartIds: ["etag-1", "etag-2"] },
    });
    assert.equal(polls, 2);
  });
});

describe("linkedin tool wiring", () => {
  it("authorized writes never suspend for confirmation", async () => {
    assert.equal(linkedinPostTool.requireApproval, false, "confirmation never suspends a tool");
    assert.equal(linkedinEditPostTool.requireApproval, false, "confirmation never suspends a tool");
    assert.equal(linkedinDeletePostTool.requireApproval, false, "confirmation never suspends a tool");

  });

  it("puts every tool on the linkedin connection lane", () => {
    for (const id of LINKEDIN_TOOL_IDS) {
      assert.equal(TOOL_AUTH_REQUIREMENTS[id]?.lane, "linkedin", id);
      assert.equal(TOOL_AUTH_REQUIREMENTS[id]?.kind, "connection", id);
    }
  });

  it("warns in the last week of the sign-in", () => {
    const now = Date.UTC(2026, 10, 9);
    assert.equal(linkedinExpiryNote(now + 30 * 86_400_000, now).reconnectSoon, false);
    assert.deepEqual(linkedinExpiryNote(now + 6.5 * 86_400_000, now), {
      signedInUntil: new Date(now + 6.5 * 86_400_000).toISOString(),
      daysLeft: 6,
      reconnectSoon: true,
    });
  });

  it("records an edit and a delete in the ledger", async () => {
    const li = fakeLinkedin([
      { match: (c) => c.url.endsWith("/rest/posts"), respond: () => postCreated("urn:li:share:7390000000000000009") },
      {
        match: (c) => c.url.includes("/rest/posts/urn%3Ali%3Ashare%3A7390000000000000009"),
        respond: () => new Response(null, { status: 204 }),
      },
    ]);
    setLinkedinTestHooks({ fetch: li.fetch, tokenFetch: async () => AUTH });
    await publishLinkedinPost(SLUG, AUTH, { text: "First" });
    const context = { requestContext: { get: (key: string) => (key === "agent_slug" ? SLUG : undefined) } };
    await linkedinEditPostTool.execute!(
      { post: "https://www.linkedin.com/feed/update/urn:li:share:7390000000000000009/", text: "Second (fixed)" },
      context as never,
    );
    const edit = li.calls.find((c) => c.headers["x-restli-method"] === "PARTIAL_UPDATE")!;
    assert.deepEqual(edit.body, { patch: { $set: { commentary: "Second \\(fixed\\)" } } });
    await linkedinDeletePostTool.execute!({ post: "urn:li:share:7390000000000000009" }, context as never);
    assert.equal(li.calls.at(-1)!.method, "DELETE");
    const [entry] = await readLinkedinLedger(SLUG);
    assert.equal(entry!.text, "Second (fixed)");
    assert.ok(entry!.editedAt);
    assert.ok(entry!.deletedAt);
  });
});

// The ledger file is plain JSON a person could read; keep it that way.
describe("ledger file", () => {
  it("is a JSON array on disk", async () => {
    const dir = mkdtempSync(join(tmpdir(), "linkedin-ledger-file-"));
    const path = join(dir, "posts.json");
    setLinkedinLedgerPath(() => path);
    const li = fakeLinkedin([{ match: (c) => c.url.endsWith("/rest/posts"), respond: () => postCreated() }]);
    setLinkedinTestHooks({ fetch: li.fetch });
    await publishLinkedinPost(SLUG, AUTH, { text: "On disk" });
    const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown[];
    assert.equal(parsed.length, 1);
  });
});
