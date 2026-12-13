// The shared email design lives beside the Supabase Auth hook so Deno can bundle
// it with `send-email`; the control plane's mail renders through the same file.
export {
  EMAIL_BRAND,
  EMAIL_PHONE_STYLE,
  EMAIL_WRAP,
  emailBrandMarkUrl,
  emailButton,
  emailCode,
  emailContext,
  emailLayout,
  emailNote,
  emailPanel,
  emailQuote,
  escapeHtml,
} from "../../../supabase/functions/_shared/email-layout";
