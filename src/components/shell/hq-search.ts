/** Match names and handles consistently across the HQ group and agent lists. */
export function matchesHqSearch(query: string, ...values: (string | undefined)[]) {
  const terms = query.normalize("NFKC").toLowerCase().trim().split(/\s+/)
    .map((term) => term.replace(/^[@#]+/, ""))
    .filter(Boolean);
  const text = values.filter(Boolean).join(" ").normalize("NFKC").toLowerCase();
  return terms.every((term) => text.includes(term));
}

/** True when a row matches only through its handle, so the list shows the handle as the reason. */
export function matchesHqSearchOnlyByHandle(query: string, name: string, handle: string | undefined) {
  return Boolean(handle) && !matchesHqSearch(query, name) && matchesHqSearch(query, name, handle);
}
