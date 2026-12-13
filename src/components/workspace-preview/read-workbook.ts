/**
 * Excel on Windows still exports Shift_JIS CSV/TSV by default in Japanese
 * locales; `XLSX.read(type: "array")` assumes UTF-8 and mojibakes them.
 * For delimited-text formats, decode strictly as UTF-8 first and fall back
 * to Shift_JIS when that fails. Binary workbook formats stay on the array
 * path (XLSX is zip/XML, internally UTF-8).
 */
export function readWorkbook(
  XLSX: typeof import("xlsx"),
  buf: ArrayBuffer,
  name: string,
  options: import("xlsx").ParsingOptions = {},
): import("xlsx").WorkBook {
  if (/\.(csv|tsv)$/i.test(name)) {
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(buf);
    } catch {
      text = new TextDecoder("shift_jis").decode(buf);
    }
    return XLSX.read(text, { ...options, type: "string" });
  }
  return XLSX.read(buf, { ...options, type: "array" });
}
