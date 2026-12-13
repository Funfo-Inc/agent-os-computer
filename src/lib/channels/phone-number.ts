/** Phone numbers people type, made into E.164 for Photon (imessage-contacts.ts). */

const E164_RE = /^\+[1-9]\d{6,14}$/;

/**
 * Normalize what someone typed into E.164. A leading `+` or `00` carries the
 * country code; a national number (`090-1234-5678`) needs `defaultCallingCode`
 * (`"81"` for Japan), which replaces its trunk `0`. A 10-digit number with
 * calling code `"1"` gets `+1`. Returns null when it can't be made valid.
 */
export function normalizePhoneNumber(
  input: string,
  options: { defaultCallingCode?: string | null } = {},
): string | null {
  // NFKC: full-width digits and ＋ (common on Japanese keyboards) become ASCII.
  const trimmed = input.normalize("NFKC").trim();
  if (!trimmed) return null;
  const hasPlus = trimmed.startsWith("+");
  const digits = trimmed.replace(/[^\d]/g, "");
  if (!digits) return null;
  let e164: string;
  if (hasPlus) {
    e164 = `+${digits}`;
  } else if (digits.startsWith("00")) {
    e164 = `+${digits.slice(2)}`;
  } else if (options.defaultCallingCode) {
    const code = options.defaultCallingCode.replace(/[^\d]/g, "");
    if (code === "1") {
      e164 = digits.length === 11 && digits.startsWith("1") ? `+${digits}` : `+1${digits}`;
    } else {
      e164 = `+${code}${digits.startsWith("0") ? digits.slice(1) : digits}`;
    }
  } else {
    return null;
  }
  return E164_RE.test(e164) ? e164 : null;
}
