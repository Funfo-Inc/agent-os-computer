import assert from "node:assert/strict";
import { test } from "node:test";

import { OAUTH_POPUP_LANE_IDS } from "@/lib/connections/lanes";

import { CARD_PAGE_COPY, cardLinkPage, cardLinkRefusalPage } from "./card-page";
import type { startGwsConnect } from "@/lib/serverless/gws-oauth";
import type { startLinkedinConnect } from "@/lib/serverless/linkedin-oauth";

import { cardFinish, laneAccount, laneConnected, laneStartable, signInAddress } from "./card-rules";
import { parseCardId, publicCardId } from "./ids";
import { renderCardEvent, renderEvent, renderReply, type RenderContext } from "./render";
import { parseOpenCard } from "./request";

const MESSAGE = "9f1c2d3e-4b5a-4c6d-8e7f-0a1b2c3d4e5f";
const CONTEXT: RenderContext = { locale: "en", agentName: "Gina", ownOrigins: ["https://www.agent-os.sh"] };

test("a card's id says which reply it is under and which of its requests it is", () => {
  const id = publicCardId(MESSAGE, 2);
  assert.equal(id, "card_9f1c2d3e4b5a4c6d8e7f0a1b2c3d4e5f2");
  assert.deepEqual(parseCardId(id), { messageId: MESSAGE, index: 2 });
  for (const bad of ["card_9f1c2d3e4b5a4c6d8e7f0a1b2c3d4e5f", "msg_9f1c2d3e4b5a4c6d8e7f0a1b2c3d4e5f2", "card_9F1C2D3E4B5A4C6D8E7F0A1B2C3D4E5F2", "card_", "", null, 7]) {
    assert.equal(parseCardId(bad), null, String(bad));
  }
});

test("a reply carries the connect cards the agent put under it", () => {
  const reply = renderReply(
    {
      id: MESSAGE,
      body: "I need your calendar.",
      status: "complete",
      card: {
        state: "done",
        requests: [
          { kind: "connection", lane: "gws", note: "to read the calendar" },
          { kind: "channel", platform: "line", note: null },
          { kind: "connection", lane: "no such lane!", note: null },
        ],
      },
    },
    "done",
    CONTEXT,
  );
  assert.deepEqual(reply.cards, [
    { id: publicCardId(MESSAGE, 0), type: "connection", service: "gws", label: "Google Workspace", note: "to read the calendar" },
    { id: publicCardId(MESSAGE, 1), type: "channel", service: "line", label: "LINE", note: null },
  ]);
});

test("a reply with no request has no card, and an event carries the reply's cards", () => {
  assert.deepEqual(renderReply({ id: MESSAGE, body: "hi", status: "complete", card: { state: "done" } }, "done", CONTEXT).cards, []);
  const event = renderEvent(
    {
      id: "11111111-1111-4111-8111-111111111111",
      type: "turn.completed",
      seq: 3,
      created_at: "2026-11-19T00:00:00Z",
      payload: {
        turn: { id: "22222222-2222-4222-8222-222222222222", agent_slug: "gina", status: "done", created_at: "", completed_at: null },
        message: { id: MESSAGE, body: "I need it.", status: "complete", card: { state: "done", requests: [{ kind: "connection", lane: "freee", note: null }] } },
      },
    },
    { computerId: "33333333-3333-4333-8333-333333333333", conversation: "grp_1", context: CONTEXT },
  );
  assert.deepEqual(event.turn.cards, [{ id: publicCardId(MESSAGE, 0), type: "connection", service: "freee", label: "freee", note: null }]);
});

test("the event for a finished card names the card, the account and the turn it was under", () => {
  const event = renderCardEvent(
    {
      id: "11111111-1111-4111-8111-111111111111",
      type: "card.completed",
      seq: 6,
      created_at: "2026-11-19T00:00:00Z",
      payload: {
        card: {
          message_id: MESSAGE,
          index: 1,
          kind: "connection",
          target: "gws",
          turn_id: "22222222-2222-4222-8222-222222222222",
          account: "tanaka@example.com",
          opened_by: "u_42",
        },
      },
    },
    { computerId: "33333333-3333-4333-8333-333333333333", conversation: "grp_1" },
  );
  assert.deepEqual(event, {
    id: "evt_11111111111141118111111111111111",
    type: "card.completed",
    created_at: "2026-11-19T00:00:00Z",
    computer: "cmp_33333333333343338333333333333333",
    conversation: "grp_1",
    seq: 6,
    card: {
      id: publicCardId(MESSAGE, 1),
      type: "connection",
      service: "gws",
      label: "Google Workspace",
      note: null,
      account: "tanaka@example.com",
      opened_by: "u_42",
    },
    turn: { id: "turn_22222222222242228222222222222222", message: "msg_9f1c2d3e4b5a4c6d8e7f0a1b2c3d4e5f" },
  });
});

test("our page finishes a card whose whole connect is a sign-in; the rest is finished in Agent OS", () => {
  for (const lane of OAUTH_POPUP_LANE_IDS) {
    assert.equal(cardFinish({ kind: "connection", lane, note: null }, "openai/gpt-6.1-terra"), "link", lane);
  }
  for (const lane of ["line", "x", "lark", "aws", "exa", "slack", "claude-code", "browser-credential", "nope"]) {
    assert.equal(cardFinish({ kind: "connection", lane, note: null }, "openai/gpt-6.1-terra"), "agent_os", lane);
  }
  assert.equal(cardFinish({ kind: "channel", platform: "line", note: null }, "openai/gpt-6.1-terra"), "agent_os");
});

test("a Google account for an agent on a personal ChatGPT plan is never connected from our page", () => {
  // The person has to confirm model training is off, in the web app.
  assert.equal(cardFinish({ kind: "connection", lane: "gws", note: null }, "codex/gpt-6.1-terra"), "agent_os");
  assert.equal(cardFinish({ kind: "connection", lane: "gws", note: null }, "anthropic/claude-sonnet-5-5"), "link");
  assert.equal(cardFinish({ kind: "connection", lane: "freee", note: null }, "codex/gpt-6.1-terra"), "link");
});

test("only the agent's own account finishes a card, never its owner's own", () => {
  assert.equal(laneConnected({ status: "active", source: "agent" }), true);
  assert.equal(laneConnected({ status: "active" }), true, "a lane with one kind of row");
  // The owner connected Google for themselves long ago: nobody finished this card.
  assert.equal(laneConnected({ status: "active", source: "member" }), false);
  assert.equal(laneConnected({ status: "pending", source: "agent" }), false);
  assert.equal(laneConnected({ status: "error" }), false);
  assert.equal(laneConnected({ status: "disconnected", source: null }), false);
});

// The lanes' own start results, by type: if one renames the address, this file stops compiling.
const ADDRESS_KEYS: [keyof Awaited<ReturnType<typeof startGwsConnect>>, keyof Awaited<ReturnType<typeof startLinkedinConnect>>] = [
  "authUrl",
  "authUrl",
];

test("the address a sign-in starts at is read under the name the lanes give it", () => {
  assert.deepEqual(ADDRESS_KEYS, ["authUrl", "authUrl"]);
  assert.equal(signInAddress({ authUrl: "https://accounts.google.com/o/oauth2/v2/auth?state=x" }), "https://accounts.google.com/o/oauth2/v2/auth?state=x");
  assert.equal(signInAddress({ url: "https://accounts.google.com/" }), null, "not under another name");
  assert.equal(signInAddress({ authUrl: "javascript:alert(1)" }), null);
  assert.equal(signInAddress({ authUrl: "http://accounts.example.com/" }), null);
  assert.equal(signInAddress({ authUrl: 7 }), null);
  assert.equal(signInAddress({}), null);
});

test("our page starts a sign-in only where the agent has no connection of its own", () => {
  assert.equal(laneStartable({ status: "disconnected", source: null }), true);
  assert.equal(laneStartable({ status: "pending", source: "agent" }), true, "started before and never finished");
  // The owner's own account, working or not, says the agent has none.
  assert.equal(laneStartable({ status: "active", source: "member" }), true);
  assert.equal(laneStartable({ status: "error", source: "member" }), true);
  // A connection of the agent's that exists is never reset from a link.
  assert.equal(laneStartable({ status: "error", source: "agent" }), false);
  assert.equal(laneStartable({ status: "error" }), false);
  assert.equal(laneStartable({ status: "active", source: "agent" }), false);
  assert.equal(laneStartable({ status: "active" }), false);
});

test("the account a lane names is passed on, when it names one", () => {
  assert.equal(laneAccount({ status: "active", accountEmail: " tanaka@example.com " }), "tanaka@example.com");
  assert.equal(laneAccount({ status: "active", accountEmail: null, login: "tanaka" }), "tanaka");
  assert.equal(laneAccount({ status: "active" }), null);
  assert.equal(laneAccount({ accountEmail: 7 }), null);
});

test("opening a card may say who pressed it", () => {
  assert.deepEqual(parseOpenCard(null), { ok: true, user: null });
  assert.deepEqual(parseOpenCard({}), { ok: true, user: null });
  assert.deepEqual(parseOpenCard({ user: { id: "u_42", name: "田中" } }), { ok: true, user: { id: "u_42", name: "田中" } });
  assert.deepEqual(parseOpenCard({ user: { id: "u_42" } }), { ok: true, user: { id: "u_42", name: null } });
  for (const body of ["x", [], { user: {} }, { user: { id: "" } }, { user: { id: "u", name: "" } }, { user: "u_42" }]) {
    const parsed = parseOpenCard(body);
    assert.equal(parsed.ok, false, JSON.stringify(body));
  }
});

const VIEW = {
  state: "open" as const,
  label: "Google Workspace",
  note: 'calendar <script>alert("x")</script>',
  agentName: "Gina & <b>co</b>",
  computerName: "焼肉たなか",
  appName: "Buddy",
};

test("the page says what is connected to which agent, and escapes every name it shows", async () => {
  const response = cardLinkPage({ locale: "en", view: VIEW, token: "tok_abc-123" });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  const html = await response.text();
  assert.ok(html.includes("Connect Google Workspace"));
  assert.ok(html.includes("焼肉たなか"));
  assert.ok(html.includes("Gina &amp; &lt;b&gt;co&lt;/b&gt;"));
  assert.ok(!html.includes('<script>alert("x")</script>'), "the agent's note is text, never markup");
  assert.ok(html.includes('method="post" action="/api/connect/tok_abc-123/start" target="_blank"'), "going on is a POST, in a new tab");
  assert.ok(html.includes('"/api/connect/tok_abc-123/status"'));
});

test("a link that is done, run out or no longer usable says so and offers nothing to press", async () => {
  for (const [state, status] of [["connected", 200], ["expired", 410], ["unavailable", 409]] as const) {
    const response = cardLinkPage({ locale: "ja", view: { ...VIEW, state }, token: "tok" });
    assert.equal(response.status, status, state);
    assert.ok(!(await response.text()).includes("<form"), state);
  }
  assert.equal(cardLinkRefusalPage("en", "not_found", null).status, 404);
  const busy = cardLinkRefusalPage("en", "busy", VIEW);
  assert.equal(busy.status, 409);
  assert.match(await busy.text(), /Someone else is signing in/);
  assert.equal(cardLinkRefusalPage("zh-CN", "connected", VIEW).status, 200);
});

test("the page's words exist in every language", () => {
  const keys = Object.keys(CARD_PAGE_COPY.en).sort();
  for (const locale of ["ja", "zh-CN"] as const) {
    assert.deepEqual(Object.keys(CARD_PAGE_COPY[locale]).sort(), keys, locale);
    for (const [key, value] of Object.entries(CARD_PAGE_COPY[locale])) {
      const text = typeof value === "function" ? value("X") : value;
      assert.ok(text.trim().length > 0, `${locale}.${key}`);
    }
  }
});
