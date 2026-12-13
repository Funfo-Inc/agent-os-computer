import { Noto_Sans_JP, Noto_Sans_SC } from "next/font/google";

// The landing page's CJK families (src/app/page.tsx), behind Geist, so the
// Japanese and Chinese policies set the same on every OS. Sliced by
// unicode-range and not preloaded: an English page fetches none of them.
const notoJp = Noto_Sans_JP({
  weight: "variable",
  subsets: ["latin"],
  variable: "--font-jp",
  display: "swap",
  preload: false,
});
const notoSc = Noto_Sans_SC({
  weight: "variable",
  subsets: ["latin"],
  variable: "--font-sc",
  display: "swap",
  preload: false,
});

export const LEGAL_FONT_VARIABLES = `${notoJp.variable} ${notoSc.variable}`;
