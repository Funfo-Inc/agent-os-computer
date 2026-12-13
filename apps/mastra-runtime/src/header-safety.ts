// Keep an outgoing header value inside the byte range HTTP allows, so a
// Japanese artifact title can't kill an agent run.
//
// Per the Fetch spec a header value is a ByteString: every character must be
// U+0000–U+00FF. Node throws on anything else — `Cannot convert argument to a
// ByteString because the character at index N has a value of NNNNN which is
// greater than 255` — and because that throw happens while the request is
// being *built*, it is not an HTTP error the model call can recover from. It
// escapes the agent loop and fails the whole run before a single byte reaches
// the provider.
//
// Which is what happened on 2026-09-14. Mastra attaches the memory
// context to every model call as `x-thread-id` / `x-resource-id` (for
// server-side memory enrichment, which we don't use), and this platform's
// artifact-discussion resources embed the artifact's own ref:
//
//   project_artifact:<project uuid>:table:todoリスト
//                                              ^ index 64, U+30EA
//
// A database table titled `ToDoリスト` is an ordinary thing for a Japanese
// workspace to own, so every agent mention in that table's discussion died
// with a ByteString error and no reply. Any non-Latin-1 title — Japanese,
// Chinese, an emoji — did the same, on tables, pages and apps alike.
//
// The resource id itself is left alone: it is the memory storage key on both
// planes (src/lib/discussion/memory-resources.ts is shared by the writer and
// the transcript reader), and rewriting it to be ASCII would orphan threads
// to fix a problem that only exists on the wire. So the encoding happens at
// the last possible moment, per request, and only to the header copy.
//
// Percent-encoding (rather than stripping) keeps the value reversible and
// collision-free, which matters if anything downstream ever does read it.

// Exactly the ByteString constraint, no wider: control characters are left
// alone, so a value Node already rejects as malformed keeps being rejected
// rather than being quietly encoded into an acceptable one.
const NON_LATIN1 = /[^\u0000-\u00FF]/u;
const NON_LATIN1_GLOBAL = /[^\u0000-\u00FF]/gu;

/**
 * One out-of-range character as percent-encoded UTF-8. Same output as
 * `encodeURIComponent` for every character this is called with (they are all
 * outside its unreserved set), but it encodes the bytes directly so a lone
 * surrogate in a malformed string becomes U+FFFD instead of a thrown
 * `URIError` — this runs on the request path and must not add a failure mode
 * of its own.
 */
function percentEncodeUtf8(char: string): string {
  let encoded = "";
  for (const byte of Buffer.from(char, "utf8")) {
    encoded += `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
  }
  return encoded;
}

/**
 * `value` with every out-of-range character percent-encoded. Values that are
 * already legal are returned unchanged, which is the overwhelming case.
 */
export function toLatin1HeaderValue(value: string): string {
  if (!NON_LATIN1.test(value)) return value;
  // The `u` flag makes `replace` iterate by code point, so an astral character
  // is encoded whole rather than as two lone surrogates.
  return value.replace(NON_LATIN1_GLOBAL, percentEncodeUtf8);
}

/**
 * A `RequestInit` whose plain-object / entry-list headers all hold legal
 * header values. Returned as-is when there is nothing to fix, and when the
 * headers are already a `Headers` instance — constructing one validates its
 * values, so by then an out-of-range value cannot be present.
 */
export function withSafeHeaders(init: RequestInit | undefined): RequestInit | undefined {
  const source = init?.headers;
  if (!source || source instanceof Headers) return init;
  const entries: Array<[string, string]> = Array.isArray(source)
    ? source.map(([name, value]) => [name, String(value)])
    : Object.entries(source).map(([name, value]) => [name, String(value)]);
  if (!entries.some(([, value]) => NON_LATIN1.test(value))) return init;
  return { ...init, headers: entries.map(([name, value]) => [name, toLatin1HeaderValue(value)]) };
}
