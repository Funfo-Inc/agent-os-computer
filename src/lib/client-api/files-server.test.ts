import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { before, beforeEach, test } from "node:test";

import { CLIENT_FILE_MAX_BYTES, publicFileId } from "./file-rules";

const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] } as unknown as NodeModule;
}

type Row = Record<string, unknown>;
let tables: Record<string, Row[]> = {};
let tableError: Record<string, { code: string; message: string }> = {};

/** A small stand-in for the Supabase query builder: the filters these functions use. */
const admin = {
  from(table: string) {
    const filters: ((row: Row) => boolean)[] = [];
    const rows = () => (tables[table] ?? []).filter((row) => filters.every((f) => f(row)));
    const query = {
      select: (_columns?: string, options?: { count?: string; head?: boolean }) => {
        if (options?.head) (query as { counting?: boolean }).counting = true;
        return query;
      },
      eq: (key: string, value: unknown) => { filters.push((row) => row[key] === value); return query; },
      in: (key: string, values: unknown[]) => { filters.push((row) => values.includes(row[key])); return query; },
      not: (key: string) => { filters.push((row) => row[key] !== null && row[key] !== undefined); return query; },
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      then: (resolve: (value: unknown) => unknown) =>
        resolve(
          tableError[table]
            ? { data: null, count: null, error: tableError[table] }
            : (query as { counting?: boolean }).counting
              ? { count: rows().length, error: null }
              : { data: rows(), error: null },
        ),
    };
    return query;
  },
} as never;

let stored = new Map<string, { bytes: Buffer; contentType: string | undefined }>();
let deleted: string[] = [];
let listed: string[] = [];
stub("../r2/client", {
  putObject: async (key: string, body: Uint8Array, opts: { contentType?: string } = {}) => {
    stored.set(key, { bytes: Buffer.from(body), contentType: opts.contentType });
    return { etag: null };
  },
  presignGet: async (key: string, opts: { expiresIn?: number } = {}) => `https://r2.test/${key}?X-Amz-Expires=${opts.expiresIn}`,
  listObjects: async ({ prefix }: { prefix: string }) => ({
    objects: listed.filter((key) => key.startsWith(prefix)).map((key) => ({ key, size: 1 })),
    isTruncated: false,
    nextContinuationToken: null,
  }),
  deleteObject: async (key: string) => { deleted.push(key); },
});
let privateHosts = new Set<string>();
stub("./public-address", { resolvesPublicly: async (host: string) => !privateHosts.has(host) });
stub("server-only", {});

let files: typeof import("./files");
before(async () => { files = await import("./files"); });

const TENANT = "11111111-2222-4333-8444-555555555555";
const OTHER_TENANT = "99999999-2222-4333-8444-555555555555";
const realFetch = globalThis.fetch;
let asked: string[] = [];
let answers: Record<string, () => Response> = {};

beforeEach(() => {
  tables = {
    client_conversations: [], client_messages: [], api_client_computers: [], agent_file_links: [], agent_turns: [],
    // An agent computer on the version that takes files.
    workspace_runtimes: [{ tenant_id: TENANT, runtime_image_ref: "ghcr.io/x/mastra-runtime:0.307.0-abc1234" }],
  };
  tableError = {};
  stored = new Map();
  deleted = [];
  listed = [];
  privateHosts = new Set();
  asked = [];
  answers = {};
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    asked.push(url);
    assert.equal(init?.redirect, "manual", "a redirect is never followed unseen");
    return answers[url]?.() ?? new Response("nope", { status: 404 });
  }) as typeof fetch;
});
test.after(() => { globalThis.fetch = realFetch; });

const take = (attachments: { name: string; type?: string | null; size?: number | null; url?: string | null }[], messageId = "m_1") =>
  files.takeClientFiles(admin, {
    tenantId: TENANT,
    computerId: "cmp-row",
    conversation: "c_1",
    messageId,
    attachments: attachments.map((file) => ({ name: file.name, type: file.type ?? null, size: file.size ?? null, url: file.url ?? null })),
  });
const ok = (body: string | Buffer, headers: Record<string, string> = {}) => () =>
  new Response(typeof body === "string" ? body : new Uint8Array(body), { status: 200, headers });
const redirect = (location: string) => () => new Response(null, { status: 302, headers: { location } });

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6]);

test("a message's files are downloaded once and kept as our own copies", async () => {
  answers["https://files.example/receipt"] = ok(JPEG, { "content-type": "application/octet-stream" });
  answers["https://files.example/notes"] = ok("a,b\n1,2\n", { "content-type": "text/csv; charset=utf-8" });
  const taken = await take([
    { name: "receipt.jpg", type: "image/jpeg", size: 10, url: "https://files.example/receipt" },
    { name: "only-named.pdf", type: "application/pdf", size: 99 },
    { name: "notes.csv", url: "https://files.example/notes" },
  ]);
  assert.ok(taken.ok);
  const [receipt, named, notes] = taken.files;
  assert.match(receipt!.key!, new RegExp(`^client-files/${TENANT}/\\d{4}-\\d{2}-\\d{2}/[0-9a-f]{32}/0-receipt\\.jpg$`));
  assert.deepEqual({ ...receipt, key: null }, { name: "receipt.jpg", type: "image/jpeg", size: 10, key: null }, "the size is what arrived");
  assert.deepEqual(named, { name: "only-named.pdf", type: "application/pdf", size: 99, key: null });
  assert.equal(notes!.type, "text/csv", "the download says the type when the client did not");
  assert.match(notes!.key!, /\/2-notes\.csv$/);
  assert.deepEqual(stored.get(receipt!.key!), { bytes: JPEG, contentType: "image/jpeg" });
  assert.ok(!receipt!.key!.includes("m_1") && !receipt!.key!.includes("c_1"), "a client's ids never go in a key");
});

test("an unlabelled picture is still a picture, and a file that only claims to be one is not", async () => {
  answers["https://files.example/photo"] = ok(JPEG, { "content-type": "binary/octet-stream" });
  answers["https://files.example/fake"] = ok("<html>not a picture</html>", { "content-type": "image/png" });
  const taken = await take([
    { name: "photo.jpg", url: "https://files.example/photo" },
    { name: "fake.png", type: "image/png", url: "https://files.example/fake" },
  ]);
  assert.ok(taken.ok);
  assert.deepEqual(taken.files.map((file) => file.type), ["image/jpeg", "application/octet-stream"]);
});

test("an agent computer too old to take files gets them by name only, and nothing is downloaded", async () => {
  tables.workspace_runtimes = [{ tenant_id: TENANT, runtime_image_ref: "ghcr.io/x/mastra-runtime:0.305.0-8266b06" }];
  const taken = await take([{ name: "receipt.jpg", type: "image/jpeg", size: 10, url: "https://files.example/gone" }]);
  assert.deepEqual(taken, { ok: true, files: [{ name: "receipt.jpg", type: "image/jpeg", size: 10, key: null }] });
  assert.deepEqual(asked, [], "not even a dead address refuses a message there: it is as before files");
  assert.equal(stored.size, 0);
});

test("a message with no address on any file downloads nothing", async () => {
  const taken = await take([{ name: "a.pdf" }]);
  assert.deepEqual(taken, { ok: true, files: [{ name: "a.pdf", type: null, size: null, key: null }] });
  assert.deepEqual(asked, []);
});

test("the same message sent again downloads nothing", async () => {
  tables.client_conversations = [{ id: "conv-1", client_computer_id: "cmp-row", external_id: "c_1" }];
  tables.client_messages = [{ id: "msg-1", conversation_id: "conv-1", external_id: "m_1" }];
  const taken = await take([{ name: "receipt.jpg", url: "https://files.example/receipt" }]);
  assert.ok(taken.ok);
  assert.deepEqual(asked, [], "its files were taken with the first send");
  assert.equal(stored.size, 0);
  // Another message of that conversation is a new one.
  answers["https://files.example/receipt"] = ok("x");
  assert.ok((await take([{ name: "receipt.jpg", url: "https://files.example/receipt" }], "m_2")).ok);
  assert.equal(stored.size, 1);
});

test("a file that cannot be read refuses the message, and says which and why", async () => {
  const refused = async (attachments: Parameters<typeof take>[0], pattern: RegExp) => {
    const taken = await take(attachments);
    assert.equal(taken.ok, false);
    if (!taken.ok) assert.match(taken.message, pattern);
    assert.equal(stored.size, 0, "nothing is kept of a refused message");
  };
  await refused([{ name: "gone.pdf", url: "https://files.example/gone" }], /"gone\.pdf" could not be taken: its address answered 404/);

  // Told too large before a byte is asked for.
  asked = [];
  await refused([{ name: "big.mov", size: CLIENT_FILE_MAX_BYTES + 1, url: "https://files.example/big" }], /larger than 20 MB/);
  assert.deepEqual(asked, []);

  // Too large whatever it claimed: by its header, and by what actually arrives.
  answers["https://files.example/header"] = ok("x", { "content-length": String(CLIENT_FILE_MAX_BYTES + 1) });
  await refused([{ name: "a.bin", url: "https://files.example/header" }], /larger than 20 MB/);
  answers["https://files.example/lying"] = ok(Buffer.alloc(CLIENT_FILE_MAX_BYTES + 1));
  await refused([{ name: "b.bin", size: 5, url: "https://files.example/lying" }], /larger than 20 MB/);

  answers["https://files.example/empty"] = ok("");
  await refused([{ name: "empty.txt", url: "https://files.example/empty" }], /it is empty/);

  // A name that leads into a private network.
  privateHosts.add("inside.example");
  await refused([{ name: "c.pdf", url: "https://inside.example/c" }], /does not lead to a public server/);
});

test("a redirect is followed only to another public https address", async () => {
  answers["https://files.example/start"] = redirect("https://cdn.example/final");
  answers["https://cdn.example/final"] = ok("pdf-bytes");
  const followed = await take([{ name: "a.pdf", url: "https://files.example/start" }]);
  assert.ok(followed.ok);
  assert.deepEqual(asked, ["https://files.example/start", "https://cdn.example/final"]);

  for (const [location, pattern] of [
    ["http://cdn.example/plain", /not a public https address/],
    ["https://169.254.169.254/latest/meta-data", /not a public https address/],
    ["https://localhost/x", /not a public https address/],
    ["file:///etc/passwd", /not a public https address/],
  ] as const) {
    asked = [];
    answers["https://files.example/start"] = redirect(location);
    const taken = await take([{ name: "a.pdf", url: "https://files.example/start" }], `m_${location}`);
    assert.equal(taken.ok, false, location);
    if (!taken.ok) assert.match(taken.message, pattern);
    assert.deepEqual(asked, ["https://files.example/start"], "the place it pointed to is never asked");
  }

  // A public-looking name that resolves inside, reached by redirect.
  privateHosts.add("rebound.example");
  asked = [];
  answers["https://files.example/start"] = redirect("https://rebound.example/x");
  const rebound = await take([{ name: "a.pdf", url: "https://files.example/start" }], "m_rebound");
  assert.equal(rebound.ok, false);
  assert.deepEqual(asked, ["https://files.example/start"]);

  // A loop ends.
  privateHosts = new Set();
  answers["https://files.example/start"] = redirect("https://files.example/start");
  const loop = await take([{ name: "a.pdf", url: "https://files.example/start" }], "m_loop");
  assert.equal(loop.ok, false);
  if (!loop.ok) assert.match(loop.message, /redirects too many times/);
});

test("the files of one message are limited together", async () => {
  const part = Buffer.alloc(16 * 1024 * 1024, 1);
  for (const n of [1, 2, 3, 4]) answers[`https://files.example/${n}`] = ok(part);
  const taken = await take([1, 2, 3, 4].map((n) => ({ name: `${n}.bin`, url: `https://files.example/${n}` })));
  assert.equal(taken.ok, false);
  if (!taken.ok) assert.match(taken.message, /60 MB together at most/);
  assert.deepEqual(asked.length, 4);
  assert.equal(stored.size, 0, "the three that fitted are not kept either");
});

test("the agent computer gets an address of our copy, and only for a file we still hold", async () => {
  const now = Date.parse("2026-11-21T09:00:00Z");
  const key = `client-files/${TENANT}/2026-11-20/${"a".repeat(32)}/0-receipt.jpg`;
  const swept = `client-files/${TENANT}/2026-11-01/${"a".repeat(32)}/0-old.jpg`;
  const handed = await files.deliveryFiles(
    [
      { id: "msg-1", attachments: [{ name: "receipt.jpg", type: "image/jpeg", size: 10, key }, { name: "named.pdf", type: null, size: null, key: null }] },
      { id: "msg-2", attachments: null },
      { id: "msg-3", attachments: [{ name: "elsewhere.pdf", key: "tenants/other/secret.pdf" }] },
      // Past its week: the sweep may have taken it, so no dead address is handed over.
      { id: "msg-4", attachments: [{ name: "old.jpg", type: "image/jpeg", size: 10, key: swept }] },
    ],
    now,
  );
  assert.deepEqual(handed, {
    "msg-1": [{ name: "receipt.jpg", type: "image/jpeg", size: 10, url: `https://r2.test/${key}?X-Amz-Expires=3600` }],
  });
  assert.equal(files.clientFileHandable({ name: "old.jpg", type: null, size: null, key: swept }, now), false);
  assert.equal(files.clientFileHandable({ name: "named.pdf", type: null, size: null, key: null }, now), false);
});

test("the sweep deletes only copies past their week, only for agent computers a client reaches", async () => {
  const now = Date.parse("2026-11-30T12:00:00Z");
  tables.api_client_computers = [{ tenant_id: TENANT }, { tenant_id: TENANT }, { tenant_id: null }];
  const old = `client-files/${TENANT}/2026-11-20/m/0-old.jpg`;
  const edge = `client-files/${TENANT}/2026-11-22/m/0-edge.jpg`; // its week ended with the 29th
  const kept = `client-files/${TENANT}/2026-11-23/m/0-kept.jpg`; // its week ends with the 30th: still here today
  const fresh = `client-files/${TENANT}/2026-11-29/m/0-new.jpg`;
  const odd = `client-files/${TENANT}/README`;
  const others = `client-files/${OTHER_TENANT}/2026-01-01/m/0-x.jpg`;
  listed = [old, edge, kept, fresh, odd, others];
  assert.equal(await files.sweepClientFiles(admin, now), 2);
  assert.deepEqual(deleted.sort(), [old, edge].sort());

  // The app was deployed before the client API's tables: nothing to do, no error.
  deleted = [];
  tableError.api_client_computers = { code: "PGRST205", message: "no such table" };
  assert.equal(await files.sweepClientFiles(admin, now), 0);
  assert.deepEqual(deleted, []);
});

const ORIGIN = "https://www.agent-os.sh";
const MESSAGE = "9d0c1d3e-aaaa-4bbb-8ccc-000000000001";
const LINK = "Ab3_-".repeat(6) + "xY";
const HIDDEN = "Zz9_-".repeat(6) + "Qq";
const TURN = { agentSlug: "freee", startedAt: "2026-11-20T01:00:00.000Z" };
const link = (over: Row = {}): Row => ({
  link_id: LINK, tenant_id: TENANT, agent_slug: "freee", channel_platform: "agentos-client", created_at: "2026-11-20T01:00:30.000Z",
  filename: "sales.xlsx", title: null, mime_type: "application/vnd.ms-excel", size_bytes: 10,
  status: "ready", expires_at: null, r2_key: `file-links/${TENANT}/obj`, ...over,
});
const card = (...ids: string[]) => ({ state: "done", steps: [], buttons: ids.map((id) => ({ label: "File", url: `${ORIGIN}/app/files/${id}` })) });

test("a reply's files are the links its agent made for that turn, whatever else its buttons point at", async () => {
  const MEMBERS = "M".repeat(32);
  const OLDER = "O".repeat(32);
  const OTHERS = "S".repeat(32);
  tables.agent_file_links = [
    link(),
    link({ link_id: HIDDEN, tenant_id: OTHER_TENANT }),
    link({ link_id: "P".repeat(32), status: "pending" }),
    // Real links of this agent computer that a reply was talked into pointing at.
    link({ link_id: MEMBERS, channel_platform: "agentos", filename: "payroll.xlsx" }),
    link({ link_id: OLDER, created_at: "2026-11-19T08:00:00.000Z", filename: "yesterday.pdf" }),
    link({ link_id: OTHERS, agent_slug: "sales-sam", filename: "pipeline.xlsx" }),
  ];
  const found = await files.loadReplyFiles(admin, {
    tenantId: TENANT,
    turn: TURN,
    replies: [
      { id: MESSAGE, card: card(LINK, HIDDEN, "P".repeat(32), MEMBERS, OLDER, OTHERS) as never },
      { id: "9d0c1d3e-aaaa-4bbb-8ccc-000000000002", card: null },
    ],
    ownOrigins: [ORIGIN],
    origin: ORIGIN,
  });
  assert.deepEqual([...found.keys()], [MESSAGE]);
  assert.deepEqual(found.get(MESSAGE)!.map((file) => file.id), [publicFileId(MESSAGE, LINK)]);
});

test("a client downloads only a file under a reply of its own conversations", async () => {
  const auth = { clientId: "client-1", clientName: "Buddy", mode: "live" } as never;
  const MEMBERS = "M".repeat(32);
  const reply = (ids: string[], over: Row = {}): Row => ({
    id: MESSAGE, tenant_id: TENANT, conversation_id: "conv-1", agent_id: "agent-1", turn_id: "turn-1", card: card(...ids), ...over,
  });
  tables.client_messages = [reply([LINK, MEMBERS])];
  tables.client_conversations = [{ id: "conv-1", client_computer_id: "cmp-row" }];
  tables.api_client_computers = [{ id: "cmp-row", client_id: "client-1", mode: "live" }];
  tables.agent_turns = [{ id: "turn-1", tenant_id: TENANT, agent_slug: "freee", created_at: TURN.startedAt }];
  tables.agent_file_links = [link(), link({ link_id: HIDDEN }), link({ link_id: MEMBERS, channel_platform: "agentos" })];
  const get = (id: string, as: unknown = auth) => files.clientFileDownload(admin, as as never, id, [ORIGIN]);

  assert.deepEqual(await get(publicFileId(MESSAGE, LINK)), {
    key: `file-links/${TENANT}/obj`, name: "sales.xlsx", contentType: "application/vnd.ms-excel", size: 10,
  });
  // Under that reply as a button, but a link made for members: not a client's to download.
  assert.equal(await get(publicFileId(MESSAGE, MEMBERS)), null);
  // A link that exists on this agent computer but is not under that reply.
  assert.equal(await get(publicFileId(MESSAGE, HIDDEN)), null);
  // Another client, and the same client's test key.
  assert.equal(await get(publicFileId(MESSAGE, LINK), { clientId: "client-2", clientName: "Other", mode: "live" }), null);
  assert.equal(await get(publicFileId(MESSAGE, LINK), { clientId: "client-1", clientName: "Buddy", mode: "test" }), null);
  // A person's message, not a reply; an id that is not one; a link that ended.
  tables.client_messages = [reply([LINK], { agent_id: null })];
  assert.equal(await get(publicFileId(MESSAGE, LINK)), null);
  assert.equal(await get("file_nope"), null);
  tables.client_messages = [reply([LINK])];
  tables.agent_file_links = [link({ expires_at: "2020-01-01T00:00:00.000Z" })];
  assert.equal(await get(publicFileId(MESSAGE, LINK)), null);
  // A link from before the reply's turn began, or made by another agent.
  tables.agent_file_links = [link({ created_at: "2026-11-19T00:00:00.000Z" })];
  assert.equal(await get(publicFileId(MESSAGE, LINK)), null);
  tables.agent_file_links = [link({ agent_slug: "sales-sam" })];
  assert.equal(await get(publicFileId(MESSAGE, LINK)), null);
  tables.agent_file_links = [link()];
  assert.ok(await get(publicFileId(MESSAGE, LINK)));
});
