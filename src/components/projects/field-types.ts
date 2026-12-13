/** The field types the table UI offers. Stored values stay lowercase in
 * `_schema.md` ("boolean" not "Checkbox") — agents read the same schema. */
export const FIELD_TYPES = ["text", "number", "date", "boolean", "select", "url"] as const;

type TranslateFn = (key: string) => string;

export function fieldTypeLabel(t: TranslateFn, type: string): string {
  switch (type) {
    case "number":
      return t("Number");
    case "date":
      return t("Date");
    case "boolean":
      return t("Checkbox");
    case "select":
      return t("Select");
    case "url":
    case "uri":
    case "link":
      return t("URL");
    case "text":
      return t("Text");
    default:
      return type;
  }
}
