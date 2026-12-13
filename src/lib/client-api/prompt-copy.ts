import { fitContextWindow } from "@/lib/discussion/context-window";
import type { Locale } from "@/lib/i18n/locales";
import { translate } from "@/lib/i18n/translate";

import type { ClientAttachmentNote, ClientConversationKind, ClientRecentMessage } from "./request";

/**
 * What an agent is told about a turn in a client's conversation
 * (docs/client-api.md), in the language of the client's organization. The
 * counterpart of surface-copy.ts for the fourth surface.
 *
 * The audience line carries the weight here. The people in the conversation
 * are the client's users, not members of this agent computer: a link into
 * Agent OS is a dead end for them, and the agent has to be told so, or it
 * offers a page or the web app the way it would in a group.
 *
 * Pure: the lines and the context block are testable without a database.
 */

export function clientIntroLine(
  locale: Locale,
  input: { kind: ClientConversationKind; title: string | null; app: string; sender: string | null },
): string {
  if (input.kind === "dm") {
    return translate(locale, "{name} is messaging you directly in {app}, a chat app outside Agent OS.", {
      name: input.sender ?? translate(locale, "Someone"),
      app: input.app,
    });
  }
  return input.title
    ? translate(locale, 'You were mentioned in "{title}", a group conversation in {app}, a chat app outside Agent OS.', {
        title: input.title,
        app: input.app,
      })
    : translate(locale, "You were mentioned in a group conversation in {app}, a chat app outside Agent OS.", {
        app: input.app,
      });
}

/**
 * Who reads the reply, and how a file reaches them. `files`: the agent
 * computer attaches what the agent links (file-rules.ts
 * `CLIENT_FILES_MIN_RUNTIME`); an older one makes links only members can open,
 * so there the agent is told to keep everything in the reply.
 */
export function clientAudienceLine(locale: Locale, app: string, options: { files: boolean } = { files: false }): string {
  if (options.files) {
    return translate(
      locale,
      "The people in this conversation use {app} and have no Agent OS account. They can't open Agent OS links or pages, and they can't sign in to the Agent OS web app, so never send them there. To send a file you made (a picture, an Excel, CSV, Word, PowerPoint or PDF file), call `file_link` with its path; for an answer too long for a message, write it as a page and call `html_link`. Either one reaches them as a file attached to your reply, so don't paste its address and don't say who can open it or when it expires.",
      { app },
    );
  }
  return translate(
    locale,
    "The people in this conversation use {app} and have no Agent OS account. They can't open Agent OS links, pages or files, and they can't sign in to the Agent OS web app, so never send them there. Give the whole answer in your reply, and don't use `html_link` or `file_link` here.",
    { app },
  );
}

/**
 * How an account gets connected from here. Without this line an agent that
 * finds an account missing does what its own instructions and the token tool
 * say: it points at the card on its page, which nobody in the conversation
 * can open (the first real run, 2026-11-20: two specialists, no card until
 * asked for one by name). The card under the reply is the only way in, and
 * the client's app says how it is finished (`POST /cards/{card}/open`), so
 * the agent names nobody: the rule it knows from a group, that only someone
 * who manages it completes a card, does not hold here.
 */
export function clientConnectLine(locale: Locale, app: string): string {
  return translate(
    locale,
    "When a request needs one of your accounts and it isn't connected (a tool says so, or fails to sign in), call `request_connection` for that service and end your turn. The card appears under your reply, and {app} shows whoever presses it how to finish. Do this even where a tool's message or your own instructions point to the card on your page: nobody here can open that page. Don't say who can complete the card.",
    { app },
  );
}

export function clientReplyInstruction(locale: Locale): string {
  return translate(
    locale,
    "Reply to this message. Your final response is posted into the conversation as your reply, so write it as a message to the people there — no preamble about what you are about to do, and keep it short unless detail was asked for.",
  );
}

/** Files that came with the turn's messages. Their content is not read yet, and the agent says so rather than guess. */
export function clientAttachmentLine(locale: Locale, files: readonly ClientAttachmentNote[]): string | null {
  if (files.length === 0) return null;
  return translate(
    locale,
    "This message came with files that can't be opened in this conversation yet: {files}. If the request depends on them, say so and ask for the content as text.",
    { files: files.map((file) => file.name).join(", ") },
  );
}

/**
 * Files of the turn's messages that did not reach the agent computer: named
 * without an address, or older than our copy is kept. The ones that did reach
 * it need no line here: the agent computer names each where it saved it.
 */
export function clientMissingFilesLine(locale: Locale, files: readonly ClientAttachmentNote[]): string | null {
  if (files.length === 0) return null;
  return translate(
    locale,
    "These files of this message could not be handed to you: {files}. If the request depends on them, say so and ask the person to send them again.",
    { files: files.map((file) => file.name).join(", ") },
  );
}

/** A stored `recent` value, as an array of messages; anything else reads as none. */
export function storedRecent(value: unknown): ClientRecentMessage[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const entry = item as Partial<ClientRecentMessage>;
    if (typeof entry.text !== "string") return [];
    return [
      {
        id: typeof entry.id === "string" ? entry.id : null,
        text: entry.text,
        author: {
          id: typeof entry.author?.id === "string" ? entry.author.id : null,
          name: typeof entry.author?.name === "string" ? entry.author.name : null,
        },
        created_at: typeof entry.created_at === "string" ? entry.created_at : null,
      },
    ];
  });
}

/**
 * The messages the client sent as context (oldest first), as `- Name: text`
 * lines under one header, fitted to `budget` characters with the newest kept
 * whole. Null when nothing is left. The same block the other surfaces read
 * above a turn's messages (context.ts), from the client's copy of the
 * conversation instead of ours.
 */
export function renderRecentContext(input: {
  recent: readonly ClientRecentMessage[];
  locale: Locale;
  budget: number;
}): string | null {
  const entries = input.recent
    .map((message) => ({
      speaker: message.author.name ?? translate(input.locale, "Someone"),
      text: message.text.trim().replace(/\r\n?/g, "\n").replace(/\n/g, "\n  "),
    }))
    .filter((entry) => entry.text.length > 0);
  if (entries.length === 0) return null;
  const fitted = fitContextWindow(
    entries.map((entry) => entry.text),
    input.budget,
  );
  if (fitted.length === 0) return null;
  const shown = entries.slice(entries.length - fitted.length);
  return [
    translate(input.locale, "Recent messages in this thread (oldest first):"),
    ...fitted.map((text, index) => `- ${shown[index]!.speaker}: ${text}`),
  ].join("\n");
}
