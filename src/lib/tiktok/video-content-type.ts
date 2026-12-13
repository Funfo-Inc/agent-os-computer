/**
 * The answer's content type when it is a plain video type, else null.
 *
 * Used where video bytes arrive from an agent computer and are served from the
 * app's own origin: the type an agent computer names is passed on only when it
 * is a video, never `text/html` or anything else a browser would run.
 */
export function videoContentType(value: string | null | undefined): string | null {
  const type = (value ?? "").split(";")[0]!.trim().toLowerCase();
  return /^video\/[a-z0-9][a-z0-9.+-]*$/.test(type) ? type : null;
}
