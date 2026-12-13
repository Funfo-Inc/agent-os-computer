"use client";

import { useT } from "@/lib/i18n";

/**
 * A page's type and properties as its PDF prints them (`.paper-type`,
 * `.paper-properties` in paginated-page.css). The paper view prints them, and
 * the paper editor shows the same block on its first sheet (with the editable
 * fields above the sheet), so both lay out — and break — the same way.
 * Inside `.paper-document`, whose rules they take their look from.
 */

export function PaperType({ type }: { type: string }) {
  return type && type !== "Page" ? <div className="paper-type">{type}</div> : null;
}

export function PaperProperties({ tags, properties }: {
  tags: readonly string[];
  properties: readonly (readonly [string, string])[];
}) {
  const t = useT();
  if (!tags.length && !properties.length) return null;
  return (
    <dl className="paper-properties">
      {tags.length > 0 && <div className="paper-property"><dt>{t("Tags")}</dt><dd>{tags.join(" · ")}</dd></div>}
      {properties.map(([key, value]) => <div key={key} className="paper-property"><dt>{key}</dt><dd>{value}</dd></div>)}
    </dl>
  );
}
