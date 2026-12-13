/** One compact notation across the overview cards, chart and agent rows. */
export function formatUsageCount(value: number): string {
  return new Intl.NumberFormat("en", {
    notation: "compact",
    maximumFractionDigits: value >= 10_000_000 ? 0 : 1,
  }).format(value);
}
