import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { __resetProductCatalogTurns, createProductCatalogTool, MAX_CATALOGS_PER_TURN } from "./product-catalog.js";

type Result = { sent: boolean; delivered: string[]; note: string };
type Posted = { markdown?: string; files?: { data: Buffer; filename: string; mimeType: string }[] };

const offers = [
  { name: "Official", site: "OPPO 公式ストア", url: "https://shop.example.jp/x9", price: 225336, shipping: 0 },
  {
    name: "Find X9 Ultra",
    site: "Yahoo!ショッピング",
    shop: "らいぶshop",
    url: "https://store.shopping.yahoo.co.jp/light/1.html",
    imageUrl: "https://img.example.jp/a.jpg",
    price: 211447,
    shipping: 0,
    points: [{ label: "PayPay", amount: 12686 }],
  },
];
const call = (extra: Record<string, unknown> = {}) => ({
  title: "OPPO Find X9 Ultra 日本比价",
  language: "zh-CN",
  checkedAt: "2026-11-11T14:20:00+09:00",
  offers,
  ...extra,
});

function harness(options: { failRender?: boolean; refuse?: (message: Posted) => boolean } = {}) {
  const posted: Posted[] = [];
  const rendered: { html: string; scale: number | undefined; format: string | undefined }[] = [];
  const imageRequests: string[][] = [];
  const tool = createProductCatalogTool({
    render: async (html, renderOptions) => {
      rendered.push({ html, scale: renderOptions?.deviceScaleFactor, format: renderOptions?.format });
      if (options.failRender) throw new Error("chromium did not start");
      return renderOptions?.format === "pdf" ? { pdf: Buffer.from("PDF") } : { picture: Buffer.from("PNG") };
    },
    loadImages: async (urls) => {
      imageRequests.push([...urls]);
      return new Map(urls.map((url) => [url, "data:image/jpeg;base64,AAAA"]));
    },
  });
  const execute = tool.execute as unknown as (input: unknown, context: unknown) => Promise<Result>;
  const context = (entries: Record<string, unknown>) => ({ requestContext: { get: (key: string) => entries[key] } });
  const channel = (messageId = "m1", platform = "wechat") =>
    context({
      channel: { platform, threadId: "wechat:buyer", messageId, isDM: true, userId: "buyer" },
      __mastra_chat_channel_render: {
        platform,
        chatThread: {
          post: async (message: Posted) => {
            if (options.refuse?.(message)) throw new Error("The chat app refused the file");
            posted.push(message);
            return { id: `sent-${posted.length}` };
          },
        },
      },
    });
  return { execute, context, channel, posted, rendered, imageRequests };
}

beforeEach(() => __resetProductCatalogTurns());

test("in a chat channel it renders and posts only the picture by default, with the ranking", async () => {
  const h = harness();
  const result = await h.execute(call(), h.channel());
  assert.equal(result.sent, true);
  assert.deepEqual(result.delivered, ["picture"]);
  assert.equal(h.posted.length, 1);
  // One file per post, the way core posts a generated file.
  assert.deepEqual(
    h.posted.map((message) => [message.markdown, message.files?.length, message.files?.[0]?.mimeType, message.files?.[0]?.filename]),
    [
      [" ", 1, "image/png", "OPPO-Find-X9-Ultra-日本比价-2026-11-11.png"],
    ],
  );
  assert.equal(h.posted[0]?.files?.[0]?.data.toString(), "PNG");
  assert.equal(h.rendered[0]?.format, "image");
  assert.doesNotMatch(result.note, /PDF/);
  // Only the offers' own photo addresses are fetched, and the page gets the fetched copy.
  assert.deepEqual(h.imageRequests, [["https://img.example.jp/a.jpg"]]);
  assert.match(h.rendered[0]?.html ?? "", /src="data:image\/jpeg;base64,AAAA"/);
  assert.equal(h.rendered[0]?.scale, 3);
  assert.match(result.note, /1\. offers\[1\] Yahoo!ショッピング · らいぶshop \[推荐\]: 积分后参考价 198,761 日元/);
  assert.match(result.note, /2\. offers\[0\] OPPO 公式ストア/);
  assert.match(result.note, /Don't repeat the whole list/);
});

test("web chat is sent to its own card, and nothing is drawn", async () => {
  const h = harness();
  const result = await h.execute(call(), h.context({ session_id: "thread", user_id: "alice" }));
  assert.equal(result.sent, false);
  assert.match(result.note, /present_visual/);
  assert.equal(h.rendered.length, 0);
  assert.equal(h.posted.length, 0);
});

test("a run with no chat to answer sends nothing", async () => {
  const h = harness();
  for (const entries of [
    { trigger_kind: "schedule", session_id: "thread", user_id: "alice" },
    { assessment_mode: true, session_id: "thread", user_id: "alice" },
    // A channel turn whose chat thread can't be reached.
    { channel: { platform: "wechat", threadId: "wechat:buyer", messageId: "m1" } },
  ]) {
    const result = await h.execute(call(), h.context(entries));
    assert.equal(result.sent, false, JSON.stringify(entries));
    assert.deepEqual(result.delivered, []);
  }
  assert.equal(h.rendered.length, 0);
  assert.equal(h.posted.length, 0);
});

for (const platform of ["wechat", "line", "lark", "slack"]) {
  test(`${platform} sends an image by default and only a PDF when requested`, async () => {
    const h = harness();
    const image = await h.execute(call(), h.channel("m1", platform));
    assert.deepEqual(image.delivered, ["picture"]);
    const pdf = await h.execute(call({ format: "pdf" }), h.channel("m2", platform));
    assert.equal(pdf.sent, true);
    assert.deepEqual(pdf.delivered, ["pdf"]);
    assert.deepEqual(h.rendered.map((r) => r.format), ["image", "pdf"]);
    assert.deepEqual(h.posted.map((p) => p.files?.[0]?.mimeType), ["image/png", "application/pdf"]);
    assert.equal(h.posted[1]?.files?.[0]?.filename, "OPPO-Find-X9-Ultra-日本比价-2026-11-11.pdf");
    assert.equal(h.posted[1]?.files?.[0]?.data.toString(), "PDF");
    assert.match(pdf.note, /requested PDF catalog/);
    assert.match(pdf.note, /1\. offers\[1\]/);
    assert.match(h.rendered[1]?.html ?? "", /2026-11-11 14:20 \(UTC\+9\)/);
  });
}

for (const format of ["image", "pdf"]) {
  test(`a refused ${format} falls back to text without sending another format`, async () => {
    const h = harness({ refuse: () => true });
    const result = await h.execute(call({ format }), h.channel());
    assert.equal(result.sent, false);
    assert.deepEqual(result.delivered, []);
    assert.equal(h.rendered.length, 1);
    assert.equal(h.rendered[0]?.format, format);
    assert.equal(h.posted.length, 0);
    assert.match(result.note, /Give the full comparison as text/);
    assert.match(result.note, /offers\[1\]/);
  });
}

test("a render that fails sends nothing and still hands back the ranking", async () => {
  const h = harness({ failRender: true });
  const result = await h.execute(call(), h.channel());
  assert.equal(result.sent, false);
  assert.equal(h.posted.length, 0);
  assert.match(result.note, /could not be drawn/);
  assert.match(result.note, /1\. offers\[1\]/);
});

test("data the web card would refuse is refused here, in the same words", async () => {
  const h = harness();
  const bad = (offer: Record<string, unknown>) => h.execute(call({ offers: [{ ...offers[0], ...offer }] }), h.channel());
  await assert.rejects(bad({ discount: 999_999_999 }), /discount/);
  await assert.rejects(bad({ price: 100.5 }), /whole number of yen/);
  await assert.rejects(bad({ url: "http://shop.example.jp/x9" }), /HTTPS link/);
  await assert.rejects(bad({ imageUrl: "javascript:alert(1)" }), /HTTPS link/);
  await assert.rejects(h.execute(call({ checkedAt: "yesterday" }), h.channel()), /checkedAt/);
  await assert.rejects(h.execute(call({ pick: 9 }), h.channel()), /pick/);
  await assert.rejects(h.execute(call({ reference: { label: "官方价", price: 1.5 } }), h.channel()), /reference\.price/);
  assert.equal(h.posted.length, 0);
  assert.equal(h.rendered.length, 0);
});

test("null for a field the model left out is the same as leaving it out", async () => {
  const h = harness();
  const result = await h.execute(
    call({
      description: null,
      pick: null,
      reference: null,
      assumptions: null,
      cnyExchangeRate: null,
      notListed: null,
      footer: null,
      offers: [
        {
          name: "Find X9 Ultra",
          site: "楽天市場",
          shop: null,
          url: "https://item.rakuten.co.jp/oppo/x9/",
          imageUrl: null,
          condition: null,
          price: 211725,
          shipping: null,
          discount: null,
          discountLabel: null,
          points: [{ label: "通常", amount: 1924, limited: null, conditional: null }],
          details: null,
          note: null,
        },
      ],
    }),
    h.channel(),
  );
  assert.equal(result.sent, true);
  assert.deepEqual(h.imageRequests, [[]]);
});

test("a long list is drawn lighter, and the extras reach the page", async () => {
  const h = harness();
  const many = Array.from({ length: 7 }, (_, index) => ({ ...offers[0], name: `Offer ${index}`, price: 200000 + index }));
  await h.execute(call({ offers: many, reference: { label: "官方价", price: 225336 }, notListed: ["ヨドバシ.com"], footer: "回复编号" }), h.channel());
  assert.equal(h.rendered[0]?.scale, 2);
  const html = h.rendered[0]?.html ?? "";
  assert.match(html, /官方价/);
  assert.match(html, /ヨドバシ\.com/);
  assert.match(html, /回复编号/);
});

test("one message gets at most two catalogs", async () => {
  const h = harness();
  for (let i = 0; i < MAX_CATALOGS_PER_TURN; i += 1) assert.equal((await h.execute(call(), h.channel())).sent, true);
  const third = await h.execute(call(), h.channel());
  assert.equal(third.sent, false);
  assert.match(third.note, /already has 2 catalogs/);
  assert.equal(h.posted.length, MAX_CATALOGS_PER_TURN);
  // The next message starts over.
  assert.equal((await h.execute(call(), h.channel("m2"))).sent, true);
});
