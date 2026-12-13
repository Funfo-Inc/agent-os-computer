// Running an agent's LINE Official Account: its rich menu and its numbers.
//
// Both tools act on the calling agent's own channel, with the token its LINE
// connection stored. Neither reaches a visitor (visitor-turn.ts): on an open
// account a stranger can write to the agent, and these are the owner's.
//
// Only `message` and `uri` buttons are offered. The webhook handler keeps message
// events and drops postbacks (line-adapter.ts), so a postback or date picker button
// would look fine on the phone and reach nobody.
//
// See docs/channels/line-official-account.md.

import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { readJson } from "./common.js";
import { callingAgentSlug, channelAccessToken } from "./line.js";

export const LINE_RICH_MENU_TOOL_ID = "line_rich_menu";
export const LINE_STATS_TOOL_ID = "line_stats";

const LINE_API = "https://api.line.me";
// Images go through a different host from everything else.
const LINE_DATA_API = "https://api-data.line.me";

// LINE's "Requirements for rich menu image" and rich menu object.
const MIN_WIDTH = 800;
const MAX_WIDTH = 2500;
const MIN_HEIGHT = 250;
const MIN_ASPECT_RATIO = 1.45;
const MAX_IMAGE_BYTES = 1_000_000;
const MAX_AREAS = 20;
const MAX_CHAT_BAR_TEXT = 14;

export const LINE_ACCOUNT_SYSTEM_PROMPT = [
  "Running the LINE Official Account:",
  "1. `line_stats` reads the account's numbers: messages sent this month and the monthly limit, followers, demographics, deliveries, and a rich menu's views and taps. Check `messages` before a large send. Most numbers are ready the next day, not the same day.",
  "2. `line_rich_menu` changes what every follower sees under the chat. Before `publish`, `set_default`, `clear_default` or `delete`, show the user the image and what each button does, and get their go-ahead.",
  "3. Buttons either send their text as the person's own message, which you answer like anything else they write (`message`), or open a link (`uri`).",
  "4. The image is a PNG or JPEG file in your workspace: 800 to 2500 pixels wide, at least 250 tall, at least 1.45 times as wide as it is tall, and at most 1 MB. A menu's image can't be replaced, so to change it publish a new menu, then delete the old one.",
  "5. Only menus published here show up here. A menu made in LINE Official Account Manager can't be read or edited with this tool, and one published here takes priority over it.",
].join("\n");

/** A PNG or JPEG's real size and type, from its header. */
export function readImageSize(
  bytes: Buffer,
): { width: number; height: number; mimeType: "image/png" | "image/jpeg" } | null {
  const isPng =
    bytes.length >= 24 &&
    bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (isPng) {
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), mimeType: "image/png" };
  }
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  // A JPEG is a run of segments; the frame header holds the size. Skip until it.
  let offset = 2;
  while (offset + 9 <= bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1]!;
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    const isFrameHeader = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isFrameHeader) {
      return { height: bytes.readUInt16BE(offset + 5), width: bytes.readUInt16BE(offset + 7), mimeType: "image/jpeg" };
    }
    offset += 2 + bytes.readUInt16BE(offset + 2);
  }
  return null;
}

const areaSchema = z.object({
  x: z.number().int().min(0).describe("Left edge of the tappable area, in pixels of the image."),
  y: z.number().int().min(0).describe("Top edge of the tappable area, in pixels of the image."),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  action: z
    .enum(["message", "uri", "postback", "datetime"])
    .describe(
      "`message` sends `text` as the person's own message, which you then answer. `uri` opens `uri`. `postback` sends you `data` without the person typing it (you receive `[Tapped: <data>]`). `datetime` opens a date/time picker and sends you the pick with `data`.",
    ),
  text: z
    .string()
    .optional()
    .describe("For `message`: what the person appears to send, up to 300 characters. For `postback`: optional text shown in the chat."),
  uri: z.string().optional().describe("For `uri`: an http, https, tel or line link."),
  data: z.string().optional().describe("For `postback` and `datetime`: what you receive when it's tapped, up to 300 characters."),
  mode: z.enum(["date", "time", "datetime"]).optional().describe("For `datetime`: what to pick. Defaults to `datetime`."),
  label: z.string().optional().describe("Optional, up to 20 characters. Read out by the phone's accessibility feature."),
});
type Area = z.infer<typeof areaSchema>;

/** Why LINE would refuse this image and these buttons, before anything is created. */
export function richMenuProblem(
  image: { width: number; height: number; byteLength: number },
  chatBarText: string,
  areas: readonly Area[],
): string | null {
  const { width, height, byteLength } = image;
  if (byteLength > MAX_IMAGE_BYTES) {
    return `the image is ${byteLength} bytes and LINE accepts at most 1 MB. Compress it and try again.`;
  }
  if (width < MIN_WIDTH || width > MAX_WIDTH) {
    return `the image is ${width} pixels wide and LINE needs ${MIN_WIDTH} to ${MAX_WIDTH}.`;
  }
  if (height < MIN_HEIGHT) return `the image is ${height} pixels tall and LINE needs at least ${MIN_HEIGHT}.`;
  if (width / height < MIN_ASPECT_RATIO) {
    return `the image is ${width}x${height} and LINE needs it at least ${MIN_ASPECT_RATIO} times as wide as it is tall.`;
  }
  if (!chatBarText.trim() || chatBarText.length > MAX_CHAT_BAR_TEXT) {
    return `chatBarText must be 1 to ${MAX_CHAT_BAR_TEXT} characters.`;
  }
  if (areas.length === 0 || areas.length > MAX_AREAS) return `a menu needs 1 to ${MAX_AREAS} areas.`;
  for (const [index, area] of areas.entries()) {
    const which = `area ${index + 1}`;
    if (area.x + area.width > width || area.y + area.height > height) {
      return `${which} runs outside the ${width}x${height} image.`;
    }
    if (area.action === "message" && !area.text?.trim()) return `${which} is a \`message\` button with no text.`;
    if (area.action === "uri" && !area.uri?.trim()) return `${which} is a \`uri\` button with no link.`;
    if ((area.action === "postback" || area.action === "datetime") && !area.data?.trim()) {
      return `${which} is a \`${area.action}\` button with no data.`;
    }
  }
  return null;
}

/** The rich menu object LINE takes. The image decides the size, so the two can't disagree. */
export function buildRichMenu(input: {
  width: number;
  height: number;
  name: string;
  chatBarText: string;
  openByDefault: boolean;
  areas: readonly Area[];
}) {
  return {
    size: { width: input.width, height: input.height },
    selected: input.openByDefault,
    name: input.name,
    chatBarText: input.chatBarText,
    areas: input.areas.map((area) => ({
      bounds: { x: area.x, y: area.y, width: area.width, height: area.height },
      action: areaAction(area),
    })),
  };
}

/** What tapping an area does, as the action object LINE takes. */
function areaAction(area: Area): Record<string, unknown> {
  const label = area.label ? { label: area.label } : {};
  switch (area.action) {
    case "message":
      return { type: "message", text: area.text, ...label };
    case "uri":
      return { type: "uri", uri: area.uri, ...label };
    case "postback":
      return {
        type: "postback",
        data: area.data,
        ...(area.text?.trim() ? { displayText: area.text.trim() } : {}),
        ...label,
      };
    case "datetime":
      return { type: "datetimepicker", data: area.data, mode: area.mode ?? "datetime", ...label };
  }
}

/** LINE's error, with the field-by-field detail the model needs to fix it. */
function lineFailure(toolId: string, doing: string, status: number, body: unknown): Error {
  const error = (body ?? {}) as { message?: unknown; details?: unknown };
  const details = Array.isArray(error.details)
    ? error.details
        .map((detail: { message?: unknown; property?: unknown }) =>
          [detail?.property, detail?.message].filter(Boolean).join(": "),
        )
        .filter(Boolean)
        .join("; ")
    : "";
  const message = typeof error.message === "string" ? error.message : "no reason given";
  return new Error(`${toolId} could not ${doing} (HTTP ${status}): ${message}${details ? ` (${details})` : ""}`);
}

function lineFetch(token: string, path: string, init: RequestInit = {}, base = LINE_API): Promise<Response> {
  return fetch(`${base}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init.headers as Record<string, string> | undefined) },
  });
}

function jsonPost(body: unknown): RequestInit {
  return { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

/** The default set through this API. LINE answers 404 when there's none and 403 when the Manager set it. */
async function currentDefaultMenu(token: string): Promise<{ id: string | null; setInManager: boolean }> {
  const response = await lineFetch(token, "/v2/bot/user/all/richmenu");
  if (response.status === 404) return { id: null, setInManager: false };
  if (response.status === 403) return { id: null, setInManager: true };
  const body = (await readJson(response)) as { richMenuId?: unknown };
  if (!response.ok) throw lineFailure(LINE_RICH_MENU_TOOL_ID, "read the default menu", response.status, body);
  return { id: typeof body?.richMenuId === "string" ? body.richMenuId : null, setInManager: false };
}

async function setDefaultMenu(token: string, richMenuId: string): Promise<void> {
  const response = await lineFetch(token, `/v2/bot/user/all/richmenu/${encodeURIComponent(richMenuId)}`, {
    method: "POST",
  });
  if (!response.ok) {
    throw lineFailure(LINE_RICH_MENU_TOOL_ID, "set the default menu", response.status, await readJson(response));
  }
}

async function readWorkspaceImage(context: unknown, path: string): Promise<Buffer> {
  const filesystem = (context as { workspace?: { filesystem?: { readFile?: (p: string) => Promise<unknown> } } })
    ?.workspace?.filesystem;
  if (!filesystem?.readFile) {
    throw new Error(`${LINE_RICH_MENU_TOOL_ID} has no workspace files to read on this turn.`);
  }
  let raw: unknown;
  try {
    raw = await filesystem.readFile(path);
  } catch (error) {
    throw new Error(
      `${LINE_RICH_MENU_TOOL_ID} could not read ${path}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (Buffer.isBuffer(raw)) return raw;
  if (raw instanceof Uint8Array) return Buffer.from(raw);
  throw new Error(`${LINE_RICH_MENU_TOOL_ID} could not read ${path} as an image file.`);
}

async function publishRichMenu(
  token: string,
  bytes: Buffer,
  input: { name: string; chatBarText: string; openByDefault: boolean; areas: readonly Area[] },
): Promise<{ richMenuId: string; previousDefault: { id: string | null; setInManager: boolean } }> {
  const image = readImageSize(bytes);
  if (!image) throw new Error(`${LINE_RICH_MENU_TOOL_ID} needs a PNG or JPEG image, and this file is neither.`);
  const problem = richMenuProblem({ ...image, byteLength: bytes.byteLength }, input.chatBarText, input.areas);
  if (problem) throw new Error(`${LINE_RICH_MENU_TOOL_ID} can't publish this menu: ${problem}`);

  const menu = buildRichMenu({ ...image, ...input });
  const validated = await lineFetch(token, "/v2/bot/richmenu/validate", jsonPost(menu));
  if (!validated.ok) {
    throw lineFailure(LINE_RICH_MENU_TOOL_ID, "validate the menu", validated.status, await readJson(validated));
  }
  const previousDefault = await currentDefaultMenu(token);

  const created = await lineFetch(token, "/v2/bot/richmenu", jsonPost(menu));
  const createdBody = (await readJson(created)) as { richMenuId?: unknown };
  if (!created.ok || typeof createdBody?.richMenuId !== "string") {
    throw lineFailure(LINE_RICH_MENU_TOOL_ID, "create the menu", created.status, createdBody);
  }
  const richMenuId = createdBody.richMenuId;

  // All or nothing: a menu with no image, or one nobody sees, is only clutter
  // against the account's limit. Followers keep the menu they already have.
  try {
    const uploaded = await lineFetch(
      token,
      `/v2/bot/richmenu/${encodeURIComponent(richMenuId)}/content`,
      { method: "POST", headers: { "Content-Type": image.mimeType }, body: new Uint8Array(bytes) },
      LINE_DATA_API,
    );
    if (!uploaded.ok) {
      throw lineFailure(LINE_RICH_MENU_TOOL_ID, "upload the image", uploaded.status, await readJson(uploaded));
    }
    await setDefaultMenu(token, richMenuId);
  } catch (error) {
    await lineFetch(token, `/v2/bot/richmenu/${encodeURIComponent(richMenuId)}`, { method: "DELETE" }).catch(() => null);
    throw error;
  }
  return { richMenuId, previousDefault };
}

const richMenuOutput = z.object({
  menus: z
    .array(
      z.object({
        richMenuId: z.string(),
        name: z.string(),
        chatBarText: z.string(),
        buttons: z.number(),
        isDefault: z.boolean(),
      }),
    )
    .optional(),
  defaultMenuId: z.string().nullable().optional(),
  richMenuId: z.string().optional(),
  previousDefaultMenuId: z.string().nullable().optional(),
  note: z.string().nullable(),
});

const MANAGER_DEFAULT_NOTE =
  "The default menu was set in LINE Official Account Manager, so it can't be read here. A menu published here takes priority over it.";

export const lineRichMenuTool = createTool({
  id: LINE_RICH_MENU_TOOL_ID,
  description:
    "Manage the rich menu of this agent's LINE Official Account: the tappable picture every follower sees under the chat. `list` shows menus published here and which is the default. `publish` creates a menu from an image and buttons and makes it the default in one step. `set_default` switches back to an earlier menu, `clear_default` removes the default, `delete` removes a menu. Everything except `list` changes what real people see.",
  inputSchema: z.object({
    action: z.enum(["list", "publish", "set_default", "clear_default", "delete"]),
    richMenuId: z.string().optional().describe("For `set_default` and `delete`. Ids come from `list`."),
    imagePath: z
      .string()
      .optional()
      .describe(
        "For `publish`: workspace path of a PNG or JPEG, 800 to 2500 pixels wide, at least 250 tall, at least 1.45 times as wide as tall, at most 1 MB. The menu takes its size from the image.",
      ),
    name: z.string().optional().describe("For `publish`: a name for your own records, up to 300 characters. People don't see it."),
    chatBarText: z.string().optional().describe("For `publish`: the label on the chat bar, up to 14 characters."),
    openByDefault: z
      .boolean()
      .optional()
      .describe("For `publish`: show the menu open when someone opens the chat. Defaults to true."),
    areas: z.array(areaSchema).optional().describe("For `publish`: the tappable areas, up to 20."),
  }),
  outputSchema: richMenuOutput,
  execute: async (input, context) => {
    const agentSlug = callingAgentSlug(context, LINE_RICH_MENU_TOOL_ID);
    const token = channelAccessToken(agentSlug);

    if (input.action === "list") {
      const response = await lineFetch(token, "/v2/bot/richmenu/list");
      const body = (await readJson(response)) as { richmenus?: unknown };
      if (!response.ok) throw lineFailure(LINE_RICH_MENU_TOOL_ID, "list menus", response.status, body);
      const current = await currentDefaultMenu(token);
      const rows = (Array.isArray(body?.richmenus) ? body.richmenus : []) as {
        richMenuId: string;
        name: string;
        chatBarText: string;
        areas?: unknown[];
      }[];
      return {
        menus: rows.map((row) => ({
          richMenuId: row.richMenuId,
          name: row.name,
          chatBarText: row.chatBarText,
          buttons: row.areas?.length ?? 0,
          isDefault: row.richMenuId === current.id,
        })),
        defaultMenuId: current.id,
        note: current.setInManager ? MANAGER_DEFAULT_NOTE : null,
      };
    }

    if (input.action === "publish") {
      if (!input.imagePath || !input.name?.trim() || !input.chatBarText || !input.areas) {
        throw new Error(`${LINE_RICH_MENU_TOOL_ID} publish needs imagePath, name, chatBarText and areas.`);
      }
      const bytes = await readWorkspaceImage(context, input.imagePath);
      const { richMenuId, previousDefault } = await publishRichMenu(token, bytes, {
        name: input.name,
        chatBarText: input.chatBarText,
        openByDefault: input.openByDefault ?? true,
        areas: input.areas,
      });
      return {
        richMenuId,
        previousDefaultMenuId: previousDefault.id,
        note: [
          "Published as the default. People see it within about a minute of reopening the chat.",
          previousDefault.id ? "The earlier menu still exists: delete it once you're happy with this one." : null,
          previousDefault.setInManager ? "This now takes priority over the menu set in LINE Official Account Manager." : null,
        ]
          .filter(Boolean)
          .join(" "),
      };
    }

    if (input.action === "clear_default") {
      const response = await lineFetch(token, "/v2/bot/user/all/richmenu", { method: "DELETE" });
      if (!response.ok) {
        throw lineFailure(LINE_RICH_MENU_TOOL_ID, "clear the default menu", response.status, await readJson(response));
      }
      return { defaultMenuId: null, note: "Cleared. Any default set in LINE Official Account Manager shows again." };
    }

    if (!input.richMenuId) throw new Error(`${LINE_RICH_MENU_TOOL_ID} ${input.action} needs richMenuId.`);

    if (input.action === "set_default") {
      await setDefaultMenu(token, input.richMenuId);
      return { defaultMenuId: input.richMenuId, note: "People see it within about a minute of reopening the chat." };
    }

    const response = await lineFetch(token, `/v2/bot/richmenu/${encodeURIComponent(input.richMenuId)}`, {
      method: "DELETE",
    });
    if (!response.ok) {
      throw lineFailure(LINE_RICH_MENU_TOOL_ID, "delete the menu", response.status, await readJson(response));
    }
    return { richMenuId: input.richMenuId, note: "Deleted. It can't be brought back." };
  },
});

/** yyyyMMdd in Japan time, the zone LINE's statistics are counted in. */
export function japanDate(daysAgo: number, now = Date.now()): string {
  const shifted = new Date(now + 9 * 60 * 60 * 1000 - daysAgo * 24 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 10).replaceAll("-", "");
}

const dateSchema = z.string().regex(/^\d{8}$/);

export const lineStatsTool = createTool({
  id: LINE_STATS_TOOL_ID,
  description:
    "Read the numbers for this agent's LINE Official Account. `messages`: sent this month and the monthly limit. `followers`: friends added, reachable by targeted messages, and blocks, as of a date. `demographics`: followers by age, gender, area and more. `deliveries`: messages sent on a date. `rich_menu`: a menu's views and taps over a period. Reads only.",
  inputSchema: z.object({
    report: z.enum(["messages", "followers", "demographics", "deliveries", "rich_menu"]),
    date: dateSchema
      .optional()
      .describe("For `followers` and `deliveries`: yyyyMMdd in Japan time. Defaults to yesterday, the latest day usually ready."),
    richMenuId: z.string().optional().describe("For `rich_menu`. Ids come from `line_rich_menu`."),
    from: dateSchema.optional().describe("For `rich_menu`: first day, yyyyMMdd in Japan time. Defaults to 7 days ago."),
    to: dateSchema.optional().describe("For `rich_menu`: last day, yyyyMMdd in Japan time. Defaults to yesterday."),
  }),
  outputSchema: z.object({
    report: z.string(),
    data: z.record(z.string(), z.unknown()),
    note: z.string().nullable(),
  }),
  execute: async (input, context) => {
    const agentSlug = callingAgentSlug(context, LINE_STATS_TOOL_ID);
    const token = channelAccessToken(agentSlug);
    const read = async (path: string, doing: string): Promise<Record<string, unknown>> => {
      const response = await lineFetch(token, path);
      const body = (await readJson(response)) as Record<string, unknown>;
      if (!response.ok) throw lineFailure(LINE_STATS_TOOL_ID, doing, response.status, body);
      return body;
    };
    const notReady = (data: Record<string, unknown>) =>
      data.status === "unready"
        ? "LINE hasn't finished counting this day. It usually takes about a day."
        : data.status === "out_of_service"
          ? "This date is earlier than LINE started counting."
          : null;

    switch (input.report) {
      case "messages": {
        const [quota, consumption] = await Promise.all([
          read("/v2/bot/message/quota", "read the monthly limit"),
          read("/v2/bot/message/quota/consumption", "read messages sent this month"),
        ]);
        const limit = quota.type === "limited" && typeof quota.value === "number" ? quota.value : null;
        const used = typeof consumption.totalUsage === "number" ? consumption.totalUsage : null;
        return {
          report: input.report,
          data: { limit, used, remaining: limit !== null && used !== null ? limit - used : null },
          note:
            limit === null
              ? "No target limit is set on this account. Used is approximate and includes LINE Official Account Manager."
              : "Used is approximate and includes LINE Official Account Manager.",
        };
      }
      case "followers": {
        const date = input.date ?? japanDate(1);
        const data = await read(`/v2/bot/insight/followers?date=${date}`, "read followers");
        return {
          report: input.report,
          data: { date, ...data },
          note:
            notReady(data) ??
            "`followers` counts first-time adds and doesn't go down when someone blocks the account; `blocks` does that.",
        };
      }
      case "deliveries": {
        const date = input.date ?? japanDate(1);
        const data = await read(`/v2/bot/insight/message/delivery?date=${date}`, "read deliveries");
        return { report: input.report, data: { date, ...data }, note: notReady(data) };
      }
      case "demographics": {
        const data = await read("/v2/bot/insight/demographic", "read demographics");
        return {
          report: input.report,
          data,
          note:
            data.available === false
              ? "LINE only shows this with a target reach of 20 or more, for accounts created in Japan, Thailand or Taiwan."
              : "About 3 days old.",
        };
      }
      case "rich_menu": {
        if (!input.richMenuId) throw new Error(`${LINE_STATS_TOOL_ID} rich_menu needs richMenuId.`);
        const from = input.from ?? japanDate(7);
        const to = input.to ?? japanDate(1);
        const id = encodeURIComponent(input.richMenuId);
        const data = await read(`/v2/bot/insight/richmenu/${id}/summary?from=${from}&to=${to}`, "read menu statistics");
        return {
          report: input.report,
          data,
          note: "Usually ready the next day. LINE shows less when fewer than 20 people tapped the menu in the period.",
        };
      }
    }
  },
});
