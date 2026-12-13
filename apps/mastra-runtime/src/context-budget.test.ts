import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";

import { MessageList } from "@mastra/core/agent";
import type { MastraDBMessage } from "@mastra/core/agent";
import type { ProcessLLMRequestArgs } from "@mastra/core/processors";
import { RequestContext } from "@mastra/core/request-context";

import {
  ContextBudget,
  FLAT_IMAGE_TOKENS,
  GROUP_ATTACHMENT_RECALL_MS,
  TOOL_MEDIA_DROPPED_NOTE,
  TOOL_MEDIA_NOT_SENT_NOTE,
  TOOL_MEDIA_EARLIER_BYTES,
  TOOL_MEDIA_TURN_BYTES,
  UNKNOWN_IMAGE_TOKENS,
  appOriginOf,
  fileKey,
  groupAttachmentRecallMsFromEnv,
  isChatPlatformGroupTurn,
  resetImageProbeCache,
  toolMediaBytesFromEnv,
  type ContextBudgetOptions,
} from "./context-budget.js";
import { FILE_REF_NOTE, messagesWithFileRefs, noteFileRead, resetFileReads } from "./file-ref.js";
import { imagePatchTokens, type ImageDimensions } from "./image-dimensions.js";
import { jpegHeader, pngHeader } from "./test-fixtures/image-headers.js";

type Prompt = ProcessLLMRequestArgs["prompt"];

const APP = "https://app.example";
const NOW = Date.parse("2026-11-12T01:22:00Z");
const HOUR = 60 * 60 * 1000;
/** The photo behind the incident, and the size Lark compresses to. */
const ORIGINAL: ImageDimensions = { width: 5712, height: 4284 };
const COMPRESSED: ImageDimensions = { width: 1080, height: 1440 };

const attachmentUrl = (id: string) => `${APP}/api/attachments/${id}?u=u&t=t&exp=1&sig=s`;
const dataUrl = (bytes: Buffer, mime = "image/jpeg") => `data:${mime};base64,${bytes.toString("base64")}`;

type Part = Record<string, unknown>;
const text = (value: string): Part => ({ type: "text", text: value });
/** A stored file part, stamped the way core stamps one when the message arrives. */
const file = (data: string, at: number, mimeType = "image/jpeg"): Part => ({
  type: "file",
  data,
  mimeType,
  createdAt: at,
});

let seq = 0;
function message(role: "signal" | "user" | "assistant", parts: Part[], at: number): MastraDBMessage {
  seq += 1;
  return {
    id: `m${seq}`,
    role,
    // A channel arrival is stored as a signal whose type says who sent it.
    type: role === "signal" ? "user" : "v2",
    threadId: "thread",
    resourceId: "resource",
    createdAt: new Date(at),
    content: { format: 2, parts },
  } as unknown as MastraDBMessage;
}

/**
 * The prompt as the agent loop builds it for a model that takes URLs: a URL
 * string becomes a `URL` and a data URL becomes bare base64, which is what the
 * guard has to recognise its files in.
 */
async function promptOf(list: MessageList): Promise<Prompt> {
  return (await list.get.all.aiV5.llmPrompt({
    downloadConcurrency: 1,
    downloadRetries: 0,
    supportedUrls: { "*/*": [/^https?:\/\/.*$/] },
  })) as Prompt;
}

/** A message list as a turn sees it: `remembered` from memory, `input` new this turn. */
function listOf(remembered: MastraDBMessage[], input: MastraDBMessage[]): MessageList {
  const list = new MessageList({ threadId: "thread", resourceId: "resource" });
  if (remembered.length) list.add(remembered, "memory");
  if (input.length) list.add(input, "input");
  return list;
}

function groupContext(platform = "lark", isDM = false): RequestContext {
  const context = new RequestContext();
  context.set("channel", { platform, isDM, channelId: "oc_1", userId: "ou_1" });
  return context;
}

async function run(
  list: MessageList,
  options: Partial<ContextBudgetOptions> & { sizes?: Record<string, ImageDimensions | null> } = {},
): Promise<{ prompt: Prompt; probed: string[] }> {
  const probed: string[] = [];
  const { sizes = {}, ...rest } = options;
  const model = rest.model ?? "codex/gpt-6.1-sol";
  const budget = new ContextBudget({
    budget: 500_000,
    model,
    appOrigin: APP,
    groupTurn: false,
    now: () => NOW,
    probe: async (url) => {
      probed.push(url);
      const id = new URL(url).pathname.split("/").pop() ?? "";
      return sizes[id] ?? null;
    },
    ...rest,
  });
  const prompt = await promptOf(list);
  const result = await budget.processLLMRequest({
    prompt,
    messageList: list,
    model,
    stepNumber: 0,
    steps: [],
    state: {},
    retryCount: 0,
    abort: (() => {
      throw new Error("aborted");
    }) as never,
  } as unknown as ProcessLLMRequestArgs);
  return { prompt: result?.prompt ?? prompt, probed };
}

/** The data of every file the model would still receive, oldest first. */
function shownFiles(prompt: Prompt): string[] {
  const shown: string[] = [];
  for (const entry of prompt) {
    if (entry.role !== "user") continue;
    for (const part of entry.content) {
      if (part.type === "file") shown.push(String(part.data));
    }
  }
  return shown;
}

function promptText(prompt: Prompt): string {
  const texts: string[] = [];
  for (const entry of prompt) {
    if (typeof entry.content === "string") {
      texts.push(entry.content);
      continue;
    }
    for (const part of entry.content) {
      if (part.type === "text") texts.push(part.text);
    }
  }
  return texts.join("\n");
}

beforeEach(() => {
  resetImageProbeCache();
  seq = 0;
});

describe("ContextBudget in a chat-platform group", () => {
  it("drops the files of messages older than the recall window and keeps the text that names them", async () => {
    const yesterday = NOW - 24 * HOUR;
    const list = listOf(
      [
        message(
          "signal",
          [
            text("11/10 report [image attached — original file saved to workspace path: lark-inbound/a/1.jpg]"),
            file(attachmentUrl("old-1"), yesterday),
            file(attachmentUrl("old-2"), yesterday),
          ],
          yesterday,
        ),
        message("assistant", [text("registered")], yesterday + 60_000),
      ],
      [message("signal", [text("11/11 report"), file(attachmentUrl("new-1"), NOW)], NOW)],
    );

    const { prompt, probed } = await run(list, { groupTurn: true, sizes: { "new-1": ORIGINAL } });

    assert.deepEqual(shownFiles(prompt), [attachmentUrl("new-1")]);
    const shownText = promptText(prompt);
    assert.match(shownText, /lark-inbound\/a\/1\.jpg/);
    assert.match(shownText, /2 earlier attachments are no longer shown/);
    // A dropped picture is never fetched just to be measured.
    assert.deepEqual(probed, [attachmentUrl("new-1")]);
  });

  it("keeps a picture sent a few hours ago, so a follow-up still sees it", async () => {
    const thisMorning = NOW - 3 * HOUR;
    const list = listOf(
      [
        message("signal", [text("report"), file(attachmentUrl("morning"), thisMorning)], thisMorning),
        message("assistant", [text("which amount is the deposit?")], thisMorning + 60_000),
      ],
      [message("signal", [text("the one at the bottom")], NOW)],
    );

    const { prompt } = await run(list, { groupTurn: true, sizes: { morning: ORIGINAL } });

    assert.deepEqual(shownFiles(prompt), [attachmentUrl("morning")]);
  });

  it("never drops the current turn's own files, however old their stamp", async () => {
    const list = listOf(
      [],
      [message("signal", [text("report"), file(attachmentUrl("late"), NOW - 48 * HOUR)], NOW)],
    );

    const { prompt } = await run(list, { groupTurn: true, sizes: { late: ORIGINAL } });

    assert.deepEqual(shownFiles(prompt), [attachmentUrl("late")]);
  });

  it("treats the newest remembered message as the turn in progress when a run resumes", async () => {
    const earlier = NOW - 20 * HOUR;
    const list = listOf(
      [
        message("signal", [text("old"), file(attachmentUrl("old"), NOW - 40 * HOUR)], NOW - 40 * HOUR),
        message("assistant", [text("ok")], NOW - 39 * HOUR),
        message("signal", [text("needs approval"), file(attachmentUrl("pending"), earlier)], earlier),
      ],
      [],
    );

    const { prompt } = await run(list, { groupTurn: true, sizes: { pending: COMPRESSED } });

    assert.deepEqual(shownFiles(prompt), [attachmentUrl("pending")]);
  });

  it("drops an old non-image file too", async () => {
    const yesterday = NOW - 24 * HOUR;
    const list = listOf(
      [message("signal", [text("the contract"), file(attachmentUrl("pdf"), yesterday, "application/pdf")], yesterday)],
      [message("signal", [text("any update?")], NOW)],
    );

    const { prompt } = await run(list, { groupTurn: true });

    assert.deepEqual(shownFiles(prompt), []);
    assert.match(promptText(prompt), /1 earlier attachment is no longer shown/);
  });
});

describe("ContextBudget outside a group", () => {
  it("leaves a thread of ordinary pictures alone", async () => {
    const yesterday = NOW - 24 * HOUR;
    const list = listOf(
      [
        message("user", [text("first"), file(attachmentUrl("a"), yesterday)], yesterday),
        message("assistant", [text("seen")], yesterday + 1),
      ],
      [message("user", [text("second"), file(attachmentUrl("b"), NOW)], NOW)],
    );

    const { prompt } = await run(list, { sizes: { a: COMPRESSED, b: COMPRESSED } });

    assert.deepEqual(shownFiles(prompt), [attachmentUrl("a"), attachmentUrl("b")]);
    assert.doesNotMatch(promptText(prompt), /no longer shown/);
  });

  it("keeps pictures newest-first within half the budget and drops the oldest", async () => {
    // 15 full-size photos cost 15 x 23,986 = 359,790 tokens; half of 500k holds 10.
    const remembered: MastraDBMessage[] = [];
    const sizes: Record<string, ImageDimensions> = {};
    for (let index = 0; index < 14; index += 1) {
      const at = NOW - (20 - index) * HOUR;
      remembered.push(message("user", [text(`photo ${index}`), file(attachmentUrl(`p${index}`), at)], at));
      remembered.push(message("assistant", [text("ok")], at + 1));
      sizes[`p${index}`] = ORIGINAL;
    }
    sizes.current = ORIGINAL;
    const list = listOf(remembered, [
      message("user", [text("latest"), file(attachmentUrl("current"), NOW)], NOW),
    ]);

    const { prompt, probed } = await run(list, { sizes });

    const shown = shownFiles(prompt);
    assert.equal(shown.length, Math.floor(250_000 / imagePatchTokens(ORIGINAL)));
    assert.equal(shown.at(-1), attachmentUrl("current"));
    assert.equal(shown[0], attachmentUrl("p5"));
    // The oldest ones were dropped without a fetch once the budget was spent.
    assert.ok(!probed.includes(attachmentUrl("p0")));
  });

  it("trims text against what the kept pictures really cost", async () => {
    // Core alone counts each photo as 765 tokens and would keep all of this.
    const filler = "word ".repeat(100_000);
    const old = NOW - 30 * HOUR;
    const remembered = [
      message("user", [text(`OLDEST ${filler}`)], old),
      message("assistant", [text("noted")], old + 1),
      message("user", [text(`RECENT ${filler}`)], old + 2),
      message("assistant", [text("noted again")], old + 3),
    ];
    const sizes: Record<string, ImageDimensions> = {};
    const photos: Part[] = [text("look at these")];
    for (let index = 0; index < 5; index += 1) {
      photos.push(file(attachmentUrl(`c${index}`), NOW));
      sizes[`c${index}`] = ORIGINAL;
    }
    const list = listOf(remembered, [message("user", photos, NOW)]);

    const flat = await run(list, { budget: 260_000, model: "anthropic/claude-sonnet-4-6", sizes });
    const sized = await run(list, { budget: 260_000, sizes });

    assert.match(promptText(flat.prompt), /OLDEST/);
    assert.doesNotMatch(promptText(sized.prompt), /OLDEST/);
    assert.match(promptText(sized.prompt), /RECENT/);
    assert.equal(shownFiles(sized.prompt).length, 5);
    assert.ok(imagePatchTokens(ORIGINAL) > FLAT_IMAGE_TOKENS * 30);
  });

  it("measures a picture carried in the message, with no fetch", async () => {
    const yesterday = NOW - 24 * HOUR;
    const remembered: MastraDBMessage[] = [];
    for (let index = 0; index < 12; index += 1) {
      remembered.push(
        message("user", [text(`inline ${index}`), file(dataUrl(jpegHeader(5712, 4284)), yesterday + index)], yesterday + index),
      );
    }
    const list = listOf(remembered, [
      message("user", [text("and this"), file(dataUrl(pngHeader(1280, 800), "image/png"), NOW, "image/png")], NOW),
    ]);

    const { prompt, probed } = await run(list);

    assert.deepEqual(probed, []);
    assert.equal(shownFiles(prompt).length, 1 + Math.floor((250_000 - 40 * 25) / imagePatchTokens(ORIGINAL)));
  });

  it("counts a picture it cannot measure cautiously, and never fetches another site's URL", async () => {
    const yesterday = NOW - 24 * HOUR;
    const remembered: MastraDBMessage[] = [];
    for (let index = 0; index < 25; index += 1) {
      remembered.push(
        message("user", [text(`n${index}`), file(`https://elsewhere.example/x/${index}.jpg`, yesterday + index)], yesterday + index),
      );
    }
    const list = listOf(remembered, [message("user", [text("go")], NOW)]);

    const { prompt, probed } = await run(list);

    assert.deepEqual(probed, []);
    assert.equal(shownFiles(prompt).length, Math.floor(250_000 / UNKNOWN_IMAGE_TOKENS));
  });

  it("asks for each picture's size once", async () => {
    const list = listOf([], [message("user", [text("one"), file(attachmentUrl("once"), NOW)], NOW)]);

    const first = await run(list, { sizes: { once: ORIGINAL } });
    const second = await run(list, { sizes: { once: ORIGINAL } });

    assert.equal(first.probed.length, 1);
    assert.equal(second.probed.length, 0);
  });

  it("still runs when a size lookup throws", async () => {
    const list = listOf([], [message("user", [text("one"), file(attachmentUrl("boom"), NOW)], NOW)]);
    const budget = new ContextBudget({
      budget: 500_000,
      model: "openai/gpt-6.1-sol",
      appOrigin: APP,
      groupTurn: false,
      now: () => NOW,
      probe: async () => {
        throw new Error("network down");
      },
    });
    const prompt = await promptOf(list);

    const result = await budget.processLLMRequest({
      prompt,
      messageList: list,
      model: "openai/gpt-6.1-sol",
      stepNumber: 0,
      steps: [],
      state: {},
      retryCount: 0,
    } as unknown as ProcessLLMRequestArgs);

    assert.equal(result, undefined);
  });
});

// --- pictures and files a tool returned ------------------------------------------

/** A picture of `size` bytes whose header reads as `dims`. */
function picture(size: number, dims: ImageDimensions = COMPRESSED): Buffer {
  const header = pngHeader(dims.width, dims.height);
  return Buffer.concat([header, Buffer.alloc(Math.max(0, size - header.length), 7)]);
}

const pagePath = (id: string) => `pages/${id}.png`;

/**
 * A finished `mastra_workspace_read_file` call on a picture, as core stores it:
 * the bytes sit in the result and again in the output core hands the model.
 */
function readPicture(id: string, bytes: Buffer, mediaType = "image/png"): Part {
  const data = bytes.toString("base64");
  const header = `${pagePath(id)} (${bytes.length} bytes, ${mediaType})`;
  return {
    type: "tool-invocation",
    toolInvocation: {
      state: "result",
      toolCallId: `call_${id}`,
      toolName: "mastra_workspace_read_file",
      args: { path: pagePath(id) },
      result: { __workspaceMedia: true, text: header, mediaType, data },
    },
    providerMetadata: {
      mastra: {
        modelOutput: {
          type: "content",
          value: [
            { type: "text", text: header },
            { type: "media", data, mediaType },
          ],
        },
      },
    },
  };
}

const stepStart: Part = { type: "step-start" };

type ToolEntry = { type?: string; text?: string; data?: unknown };

/** Each tool result in the prompt: the file it names, and whether its bytes are still there. */
function toolResults(
  prompt: Prompt,
): Array<{ file: string; shown: boolean; note: boolean; notSent: boolean }> {
  const results: Array<{ file: string; shown: boolean; note: boolean; notSent: boolean }> = [];
  for (const entry of prompt) {
    if (entry.role !== "tool") continue;
    for (const part of entry.content as Array<{ type: string; output?: { type: string; value: unknown } }>) {
      if (part.type !== "tool-result" || part.output?.type !== "content") continue;
      const value = part.output.value as ToolEntry[];
      const texts = value.filter((item) => item.type === "text").map((item) => item.text ?? "");
      results.push({
        file: texts[0]?.split(" ")[0] ?? "",
        shown: value.some((item) => item.type !== "text" && item.data !== undefined),
        note: texts.includes(TOOL_MEDIA_DROPPED_NOTE),
        notSent: texts.includes(TOOL_MEDIA_NOT_SENT_NOTE),
      });
    }
  }
  return results;
}

const shownPages = (prompt: Prompt) =>
  toolResults(prompt).filter((result) => result.shown).map((result) => result.file);

/** A turn in progress: what the agent has done since the user's message arrives as responses. */
function listInTurn(remembered: MastraDBMessage[], input: MastraDBMessage[], steps: Part[][]): MessageList {
  const list = listOf(remembered, input);
  const parts = steps.flatMap((step, index) => (index === 0 ? step : [stepStart, ...step]));
  if (parts.length) list.add([message("assistant", parts, NOW + 1)], "response");
  return list;
}

const KB = 1024;

describe("ContextBudget and what tools returned", () => {
  it("keeps a picture a tool returned last turn, so a follow-up still sees it", async () => {
    const list = listOf(
      [
        message("user", [text("what does the chart show?")], NOW - HOUR),
        message("assistant", [readPicture("chart", picture(300 * KB)), stepStart, text("Sales rose.")], NOW - HOUR + 1),
      ],
      [message("user", [text("and the y-axis?")], NOW)],
    );

    const { prompt } = await run(list);

    assert.deepEqual(shownPages(prompt), [pagePath("chart")]);
  });

  it("stops sending a batch of pages with every later step, newest kept, and says so where each one was", async () => {
    // The incident, in miniature: pages read in one turn, more than the cap for earlier turns.
    const pages = ["p1", "p2", "p3", "p4"].map((id) => readPicture(id, picture(1500)));
    const list = listOf(
      [
        message("user", [text("read the receipt pages")], NOW - HOUR),
        message("assistant", [...pages, stepStart, text("I have read all four.")], NOW - HOUR + 1),
      ],
      [message("user", [text("now book them")], NOW)],
    );

    const { prompt } = await run(list, { toolMediaEarlierBytes: 4000 });

    assert.deepEqual(shownPages(prompt), [pagePath("p3"), pagePath("p4")]);
    const results = toolResults(prompt);
    // The line naming each file stays, so the agent can open a dropped one again.
    assert.deepEqual(results.map((result) => result.file), ["p1", "p2", "p3", "p4"].map(pagePath));
    assert.deepEqual(results.map((result) => result.note), [true, true, false, false]);
  });

  it("holds the newest tool step to the cap too: the first ones are sent, the rest are named as not sent", async () => {
    // One step that read five pages at once, more than a request carries.
    const pages = ["p1", "p2", "p3", "p4", "p5"].map((id) => readPicture(id, picture(1000)));
    const list = listInTurn([], [message("user", [text("read the scan")], NOW)], [pages]);

    const { prompt } = await run(list, { toolMediaTurnBytes: 3000 });

    assert.deepEqual(shownPages(prompt), ["p1", "p2", "p3"].map(pagePath));
    const results = toolResults(prompt);
    // Every file is still named, and the ones left out say the model never saw them.
    assert.deepEqual(results.map((result) => result.file), ["p1", "p2", "p3", "p4", "p5"].map(pagePath));
    assert.deepEqual(results.map((result) => result.notSent), [false, false, false, true, true]);
    assert.deepEqual(results.map((result) => result.note), [false, false, false, false, false]);
  });

  it("never sends more than the cap, however the newest step and the earlier ones add up", async () => {
    const list = listInTurn(
      [
        message("user", [text("read the old pages")], NOW - HOUR),
        message(
          "assistant",
          [readPicture("old-1", picture(1000)), readPicture("old-2", picture(1000)), stepStart, text("done")],
          NOW - HOUR + 1,
        ),
      ],
      [message("user", [text("read the new pages")], NOW)],
      [
        [readPicture("a1", picture(1000)), readPicture("a2", picture(1000))],
        [readPicture("b1", picture(1000)), readPicture("b2", picture(1000)), readPicture("b3", picture(1000))],
      ],
    );

    for (const cap of [0, 1000, 2500, 4000, 6000, 20_000]) {
      const { prompt } = await run(list, { toolMediaTurnBytes: cap, toolMediaEarlierBytes: 4000 });
      assert.ok(shownPages(prompt).length * 1000 <= cap, `cap ${cap}: sent ${shownPages(prompt).join(", ")}`);
    }
  });

  it("gives earlier turns only the room the turn in progress leaves", async () => {
    const list = listInTurn(
      [
        message("user", [text("read the old pages")], NOW - HOUR),
        message(
          "assistant",
          [readPicture("old-1", picture(1000)), readPicture("old-2", picture(1000)), stepStart, text("done")],
          NOW - HOUR + 1,
        ),
      ],
      [message("user", [text("read the new pages")], NOW)],
      [[readPicture("new-1", picture(1000)), readPicture("new-2", picture(1000))]],
    );

    // Earlier turns may keep 4000 by their own cap, but the request holds 3000 and the new step took 2000.
    const { prompt } = await run(list, { toolMediaTurnBytes: 3000, toolMediaEarlierBytes: 4000 });

    assert.deepEqual(shownPages(prompt), ["old-2", "new-1", "new-2"].map(pagePath));
  });

  it("counts a PDF a tool read the same way as a picture", async () => {
    const pdf = (id: string) => readPicture(id, Buffer.alloc(2000, 37), "application/pdf");
    const list = listOf(
      [
        message("user", [text("read the three contracts")], NOW - HOUR),
        message("assistant", [pdf("c1"), pdf("c2"), pdf("c3"), stepStart, text("done")], NOW - HOUR + 1),
      ],
      [message("user", [text("which one renews first?")], NOW)],
    );

    const { prompt } = await run(list, { toolMediaEarlierBytes: 4500 });

    assert.deepEqual(shownPages(prompt), ["c2", "c3"].map(pagePath));
  });

  it("leaves out a single file larger than the cap, and says it was not sent", async () => {
    const list = listInTurn(
      [],
      [message("user", [text("read the scan")], NOW)],
      [[readPicture("huge", picture(5000))]],
    );

    const { prompt } = await run(list, { toolMediaTurnBytes: 1000 });

    assert.deepEqual(shownPages(prompt), []);
    assert.deepEqual(toolResults(prompt).map((result) => result.notSent), [true]);
  });

  it("lets a new batch push out the ones read before it in the same turn", async () => {
    const list = listInTurn(
      [],
      [message("user", [text("read all six pages")], NOW)],
      [
        [readPicture("p1", picture(1000)), readPicture("p2", picture(1000))],
        [readPicture("p3", picture(1000)), readPicture("p4", picture(1000))],
        [readPicture("p5", picture(1000)), readPicture("p6", picture(1000))],
      ],
    );

    // The newest step is 2000 bytes, which leaves room for one more page.
    const { prompt } = await run(list, { toolMediaTurnBytes: 3000 });

    assert.deepEqual(shownPages(prompt), [pagePath("p4"), pagePath("p5"), pagePath("p6")]);
  });

  it("counts earlier turns apart from the turn in progress", async () => {
    const list = listInTurn(
      [
        message("user", [text("read the old pages")], NOW - HOUR),
        message(
          "assistant",
          [readPicture("old-1", picture(1000)), readPicture("old-2", picture(1000)), stepStart, text("done")],
          NOW - HOUR + 1,
        ),
      ],
      [message("user", [text("read the new page")], NOW)],
      [[readPicture("new-1", picture(1000))]],
    );

    const { prompt } = await run(list, { toolMediaTurnBytes: 5000, toolMediaEarlierBytes: 1000 });

    assert.deepEqual(shownPages(prompt), [pagePath("old-2"), pagePath("new-1")]);
  });

  it("caps every model, not only the ones that count pictures by size", async () => {
    const pages = ["p1", "p2", "p3"].map((id) => readPicture(id, picture(1500)));
    const list = listOf(
      [
        message("user", [text("read the pages")], NOW - HOUR),
        message("assistant", [...pages, stepStart, text("done")], NOW - HOUR + 1),
      ],
      [message("user", [text("next")], NOW)],
    );

    const { prompt } = await run(list, { model: "anthropic/claude-sonnet-5", toolMediaEarlierBytes: 2000 });

    assert.deepEqual(shownPages(prompt), [pagePath("p3")]);
  });

  it("counts a tool's pictures at what they cost, beside the ones people sent", async () => {
    // Full-size photos fit the byte cap easily and cost 23,986 tokens each; half of 100k holds two.
    const photos = ["a", "b", "c", "d", "e", "f"].map((id) => readPicture(id, picture(2000, ORIGINAL)));
    const list = listOf(
      [
        message("user", [text("look at the photos in the folder")], NOW - HOUR),
        message("assistant", [...photos, stepStart, text("done")], NOW - HOUR + 1),
      ],
      [message("user", [text("which one is blurry?")], NOW)],
    );

    const sized = await run(list, { budget: 100_000 });
    assert.equal(Math.floor(50_000 / imagePatchTokens(ORIGINAL)), 2);
    assert.deepEqual(shownPages(sized.prompt), ["e", "f"].map(pagePath));

    // A provider that resizes pictures itself is charged the flat count, so all six stay.
    const flat = await run(list, { budget: 100_000, model: "anthropic/claude-sonnet-5" });
    assert.equal(shownPages(flat.prompt).length, 6);
  });

  it("leaves the stored messages as they were", async () => {
    const pages = ["p1", "p2", "p3"].map((id) => readPicture(id, picture(1500)));
    const list = listOf(
      [
        message("user", [text("read the pages")], NOW - HOUR),
        message("assistant", [...pages, stepStart, text("done")], NOW - HOUR + 1),
      ],
      [message("user", [text("next")], NOW)],
    );
    const before = JSON.stringify(list.get.all.db());

    const { prompt } = await run(list, { toolMediaEarlierBytes: 2000 });

    assert.equal(shownPages(prompt).length, 1);
    assert.equal(JSON.stringify(list.get.all.db()), before);
  });

  it("leaves a prompt alone when everything fits", async () => {
    const list = listOf(
      [
        message("user", [text("read the page")], NOW - HOUR),
        message("assistant", [readPicture("p1", picture(1000)), stepStart, text("done")], NOW - HOUR + 1),
      ],
      [message("user", [text("next")], NOW)],
    );
    const prompt = await promptOf(list);
    const result = await new ContextBudget({
      budget: 500_000,
      model: "anthropic/claude-sonnet-5",
      appOrigin: APP,
      groupTurn: false,
    }).processLLMRequest({
      prompt,
      messageList: list,
      model: "anthropic/claude-sonnet-5",
      stepNumber: 0,
      steps: [],
      state: {},
      retryCount: 0,
    } as unknown as ProcessLLMRequestArgs);

    assert.equal(result, undefined);
  });
});

describe("fileKey", () => {
  it("gives a stored file and its prompt form the same key", () => {
    const bytes = jpegHeader(5712, 4284);
    const stored = dataUrl(bytes);
    assert.equal(fileKey(stored), fileKey(bytes.toString("base64")));
    assert.equal(fileKey(stored), fileKey(new Uint8Array(bytes)));
    assert.equal(fileKey(attachmentUrl("a")), fileKey(new URL(attachmentUrl("a"))));
    // The signature changes when a link is minted again; the file does not.
    assert.equal(fileKey(attachmentUrl("a")), fileKey(`${APP}/api/attachments/a?sig=other`));
    assert.notEqual(fileKey(attachmentUrl("a")), fileKey(attachmentUrl("b")));
    assert.equal(fileKey(undefined), null);
  });
});

describe("isChatPlatformGroupTurn", () => {
  it("is true only for a group on a chat platform", () => {
    assert.equal(isChatPlatformGroupTurn(groupContext("lark", false)), true);
    assert.equal(isChatPlatformGroupTurn(groupContext("slack", false)), true);
    assert.equal(isChatPlatformGroupTurn(groupContext("lark", true)), false);
    // In-app groups, discussions and tickets keep their history as it is.
    assert.equal(isChatPlatformGroupTurn(groupContext("agentos", false)), false);
    assert.equal(isChatPlatformGroupTurn(new RequestContext()), false);
    assert.equal(isChatPlatformGroupTurn(undefined), false);
  });
});

describe("settings", () => {
  it("reads the recall window in hours and falls back to the default", () => {
    assert.equal(groupAttachmentRecallMsFromEnv({}), GROUP_ATTACHMENT_RECALL_MS);
    assert.equal(groupAttachmentRecallMsFromEnv({ CHANNEL_GROUP_ATTACHMENT_HOURS: "2" }), 2 * HOUR);
    assert.equal(groupAttachmentRecallMsFromEnv({ CHANNEL_GROUP_ATTACHMENT_HOURS: "0" }), 0);
    assert.equal(groupAttachmentRecallMsFromEnv({ CHANNEL_GROUP_ATTACHMENT_HOURS: "soon" }), GROUP_ATTACHMENT_RECALL_MS);
  });

  it("reads the caps for what tools returned in megabytes and falls back to the defaults", () => {
    assert.deepEqual(toolMediaBytesFromEnv({}), {
      turn: TOOL_MEDIA_TURN_BYTES,
      earlier: TOOL_MEDIA_EARLIER_BYTES,
    });
    assert.deepEqual(toolMediaBytesFromEnv({ TOOL_MEDIA_TURN_MB: "8", TOOL_MEDIA_EARLIER_MB: "0" }), {
      turn: 8 * 1024 * 1024,
      earlier: 0,
    });
    assert.deepEqual(toolMediaBytesFromEnv({ TOOL_MEDIA_TURN_MB: "lots", TOOL_MEDIA_EARLIER_MB: "" }), {
      turn: TOOL_MEDIA_TURN_BYTES,
      earlier: TOOL_MEDIA_EARLIER_BYTES,
    });
  });

  it("derives the app origin, or null", () => {
    assert.equal(appOriginOf("https://www.agent-os.sh/"), "https://www.agent-os.sh");
    assert.equal(appOriginOf(null), null);
    assert.equal(appOriginOf("not a url"), null);
  });
});

describe("ContextBudget and files stored as pointers", () => {
  let root: string;

  before(async () => {
    root = await mkdtemp(join(tmpdir(), "mastra-runtime-budget-refs-"));
    await mkdir(join(root, "agents", "reader", "pages"), { recursive: true });
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  beforeEach(() => {
    resetFileReads();
  });

  const diskPath = (id: string) => join(root, "agents", "reader", pagePath(id));

  /** A page of its own: the id is in its last bytes, so no two pages hold the same thing. */
  function page(id: string, size: number): Buffer {
    const bytes = picture(size);
    bytes.write(id.padEnd(16, "."), size - 16, "latin1");
    return bytes;
  }

  /** The file on disk, and its read as the store saved it: a pointer, no bytes. */
  async function storedRead(id: string, bytes: Buffer): Promise<Part> {
    await writeFile(diskPath(id), bytes);
    await noteFileRead(diskPath(id), bytes.toString("base64"));
    const [saved] = await messagesWithFileRefs([message("assistant", [readPicture(id, bytes)], NOW)], root);
    const part = (saved as unknown as { content: { parts: Part[] } }).content.parts[0]!;
    assert.ok(!JSON.stringify(part).includes(bytes.toString("base64").slice(0, 64)), "stored without bytes");
    return part;
  }

  /** The bytes each tool result still hands the model, by the file it names. */
  function shownBytes(prompt: Prompt): Record<string, string> {
    const shown: Record<string, string> = {};
    for (const entry of prompt) {
      if (entry.role !== "tool") continue;
      for (const part of entry.content as Array<{ type: string; output?: { type: string; value: unknown } }>) {
        if (part.type !== "tool-result" || part.output?.type !== "content") continue;
        const value = part.output.value as ToolEntry[];
        const name = value.find((item) => item.type === "text")?.text?.split(" ")[0] ?? "";
        const data = value.find((item) => item.type !== "text" && typeof item.data === "string")?.data;
        if (typeof data === "string") shown[name] = data;
      }
    }
    return shown;
  }

  /** How many tool results carry the pointer's note where the bytes would be. */
  const pointerNotes = (prompt: Prompt) =>
    JSON.stringify(
      prompt
        .filter((entry) => entry.role === "tool")
        .flatMap((entry) => entry.content as Array<{ output?: unknown }>)
        .map((part) => part.output),
    ).split(FILE_REF_NOTE).length - 1;

  it("loads last turn's picture back from the file, so a follow-up still sees it", async () => {
    const chart = page("chart", 300 * KB);
    const list = listOf(
      [
        message("user", [text("what does the chart show?")], NOW - HOUR),
        message("assistant", [await storedRead("chart", chart), stepStart, text("Sales rose.")], NOW - HOUR + 1),
      ],
      [message("user", [text("and the y-axis?")], NOW)],
    );

    const { prompt } = await run(list, { filesRoot: root });

    assert.deepEqual(shownBytes(prompt), { [pagePath("chart")]: chart.toString("base64") });
    assert.equal(pointerNotes(prompt), 0);
  });

  it("leaves the note when it has no data root to load from", async () => {
    const list = listOf(
      [
        message("user", [text("what does the chart show?")], NOW - HOUR),
        message("assistant", [await storedRead("chart", page("chart", 300 * KB)), stepStart, text("Sales rose.")], NOW - HOUR + 1),
      ],
      [message("user", [text("and the y-axis?")], NOW)],
    );

    const { prompt } = await run(list);

    assert.deepEqual(shownBytes(prompt), {});
    assert.equal(pointerNotes(prompt), 1);
    // The tool's own line still names the file to open again.
    assert.deepEqual(toolResults(prompt).map((result) => result.file), [pagePath("chart")]);
  });

  it("loads only what the cap for earlier turns has room for, newest first", async () => {
    const ids = ["p1", "p2", "p3", "p4"];
    const pages = await Promise.all(ids.map((id) => storedRead(id, page(id, 60 * KB))));
    const list = listOf(
      [
        message("user", [text("read the receipt pages")], NOW - HOUR),
        message("assistant", [...pages, stepStart, text("I have read all four.")], NOW - HOUR + 1),
      ],
      [message("user", [text("now book them")], NOW)],
    );

    const { prompt } = await run(list, { filesRoot: root, toolMediaEarlierBytes: 130 * KB });

    assert.deepEqual(Object.keys(shownBytes(prompt)), [pagePath("p3"), pagePath("p4")]);
    // All four files are still on disk. The older two kept the pointer's own
    // note, not the one for bytes that were dropped: they were never read.
    assert.equal(pointerNotes(prompt), 2);
    const results = toolResults(prompt);
    assert.deepEqual(results.map((result) => result.note), [false, false, false, false]);
    assert.deepEqual(results.map((result) => result.file), ids.map(pagePath));
  });

  it("weighs pointers and bytes already in the prompt by one rule", async () => {
    // Oldest to newest: a pointer, a pointer, and a picture stored with its bytes
    // (read before this version, or not from a file). Room for two of the three.
    const older = await storedRead("older", page("older", 60 * KB));
    const newer = await storedRead("newer", page("newer", 60 * KB));
    const inline = page("inline", 60 * KB);
    const list = listOf(
      [
        message("user", [text("read them")], NOW - HOUR),
        message("assistant", [older, newer, readPicture("inline", inline), stepStart, text("Read.")], NOW - HOUR + 1),
      ],
      [message("user", [text("compare them")], NOW)],
    );

    const { prompt } = await run(list, { filesRoot: root, toolMediaEarlierBytes: 130 * KB });

    assert.deepEqual(Object.keys(shownBytes(prompt)), [pagePath("newer"), pagePath("inline")]);
    assert.equal(pointerNotes(prompt), 1);
  });

  it("does not load a file that changed since it was read", async () => {
    const list = listOf(
      [
        message("user", [text("what does the chart show?")], NOW - HOUR),
        message("assistant", [await storedRead("chart", page("chart", 300 * KB)), stepStart, text("Sales rose.")], NOW - HOUR + 1),
      ],
      [message("user", [text("and the y-axis?")], NOW)],
    );
    await writeFile(diskPath("chart"), page("other", 300 * KB));

    const { prompt } = await run(list, { filesRoot: root });

    assert.deepEqual(shownBytes(prompt), {});
    assert.equal(pointerNotes(prompt), 1);
  });

  it("loads a pointer of the turn in progress too, within the turn's cap", async () => {
    // What the turn's own messages look like once core works from the saved copies.
    const first = await storedRead("t1", page("t1", 60 * KB));
    const second = await storedRead("t2", page("t2", 60 * KB));
    const list = listInTurn([], [message("user", [text("read both pages")], NOW)], [[first], [second]]);

    const { prompt } = await run(list, { filesRoot: root, toolMediaTurnBytes: 70 * KB });

    // The newest step's file comes first, as it does for bytes.
    assert.deepEqual(Object.keys(shownBytes(prompt)), [pagePath("t2")]);
    assert.equal(pointerNotes(prompt), 1);
  });

  it("leaves a result alone when its note is no longer where the pointer says", async () => {
    const part = await storedRead("chart", page("chart", 300 * KB));
    const output = (part.providerMetadata as { mastra: { modelOutput: { value: Part[] } } }).mastra.modelOutput;
    output.value[1] = text("[summarised by something else]");
    const list = listOf(
      [
        message("user", [text("what does the chart show?")], NOW - HOUR),
        message("assistant", [part, stepStart, text("Sales rose.")], NOW - HOUR + 1),
      ],
      [message("user", [text("and the y-axis?")], NOW)],
    );

    const { prompt } = await run(list, { filesRoot: root });

    assert.deepEqual(shownBytes(prompt), {});
    assert.ok(JSON.stringify(prompt).includes("[summarised by something else]"));
  });
});
