import {
  ATTACHMENT_NOTICE_TAG,
  wrapTemplateBlock,
} from "@/components/chat/slash-command-templates";

/**
 * The note for a turn whose attached files didn't all open: `requested` is
 * how many the person attached, `opened` how many `loadAttachments` could
 * verify (it drops the rest without a word: deleted, in the trash, no longer
 * shared with them, or a storage error). Without it the agent saw the file
 * names in the text and nothing else, and looked for files that never reached
 * it. Only a count: the names are already in the person's own message, and a
 * file they can't open is not one to describe. Null when everything opened.
 */
export function unopenedAttachmentNotice(requested: number, opened: number): string | null {
  const missing = requested - opened;
  if (missing <= 0) return null;
  const one = missing === 1;
  const which =
    requested === 1
      ? "The file attached to this message could not be opened"
      : missing === requested
        ? `None of the ${requested} files attached to this message could be opened`
        : `${missing} of the ${requested} files attached to this message could not be opened`;
  return wrapTemplateBlock(
    ATTACHMENT_NOTICE_TAG,
    `${which}: deleted, moved to the trash, or no longer shared with the sender. ` +
      `${one ? "It" : "They"} never reached this agent computer, so don't look for ${one ? "it" : "them"} in the files. ` +
      `Tell the person which ${one ? "file is" : "files are"} missing (their message shows the names) and ask them to attach ${one ? "it" : "them"} again.`,
  );
}
