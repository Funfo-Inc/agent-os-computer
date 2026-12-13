/**
 * The email we get when someone reports a shared file ("Report this file"):
 * which file, why, and the command that takes it down. Pure, so the wording
 * is tested without sending (`share-report-alert.ts` sends it).
 */

export type ShareReportAlertInput = {
  publicId: string;
  filename: string;
  kind: "member" | "account";
  reason: string;
  /** The shared file's page, where it can be looked at. */
  pageUrl: string;
};

const TAKEDOWN = "pnpm ops --conditions=react-server scripts/share-reports.mts";

export function buildShareReportAlert(input: ShareReportAlertInput): { subject: string; text: string; html: string } {
  const who = input.kind === "account" ? "a free account (shared from a Mac)" : "an agent computer's member";
  const subject = `[Agent OS] Shared file reported: ${oneLine(input.filename, 80)}`;
  const lines = [
    `Someone reported a shared file. It was shared by ${who}.`,
    "",
    `File: ${input.filename}`,
    `Page: ${input.pageUrl}`,
    `Link id: ${input.publicId}`,
    "",
    "Reason given:",
    input.reason,
    "",
    "Look at it, then take it down or dismiss the report:",
    `  ${TAKEDOWN} takedown ${input.publicId} --apply`,
    `  ${TAKEDOWN} dismiss ${input.publicId} --apply`,
    "",
    "This email comes once a day per file, for its first report. All reports:",
    `  ${TAKEDOWN} list`,
  ];
  const text = lines.join("\n");
  const html = `<pre style="font:13px/1.5 ui-monospace,Menlo,monospace;white-space:pre-wrap">${escapeHtml(text)}</pre>`;
  return { subject, text, html };
}

function oneLine(value: string, max: number): string {
  const flat = value.replace(/[\r\n\t]+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
