import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { Analytics } from "@vercel/analytics/next";
import "@copilotkit/react-ui/v2/styles.css";
import "./globals.css";
import "@/components/ui/toaster.css";

import { ChatScrollbarAutoHide } from "@/components/chat/chat-scrollbar-auto-hide";
import { MacDownloadToasts } from "@/components/shell/mac-download-toasts";
import { ThemeSync } from "@/components/theme/theme-sync";
import { TooltipProvider } from "@/components/ui/tooltip";
import { PRODUCT_NAME, SITE_URL, punchLine } from "@/lib/branding";
import { LocaleProvider } from "@/lib/i18n";
import { isLocalEdition } from "@/lib/local-edition";
import { DEFAULT_LOCALE } from "@/lib/i18n/locales";
import { AppQueryProvider } from "@/lib/query/provider";
import { themeScript } from "@/lib/theme";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// The root surface has no signed-in user to read a locale from, so its share
// copy follows the product default — the same locale the <html lang> below
// declares. Owner-scoped surfaces (public pages) resolve a real user instead.
const description = punchLine(DEFAULT_LOCALE);

// `viewportFit: "cover"` lets the page extend under the iPhone home indicator and
// notch, which is what makes `env(safe-area-inset-*)` non-zero — the fixed
// bottom tab bar pads itself by that inset (see application-shell.tsx).
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export const metadata: Metadata = {
  // Resolves the relative share-card image below (and any page's) against the
  // public origin instead of whatever host served the request.
  metadataBase: new URL(SITE_URL),
  title: {
    default: PRODUCT_NAME,
    template: `%s | ${PRODUCT_NAME}`,
  },
  description,
  applicationName: PRODUCT_NAME,
  appleWebApp: {
    title: PRODUCT_NAME,
  },
  // Icons come from the file conventions beside this layout: `icon.svg` (the brand
  // mark), plus `favicon.ico` and `apple-icon.png` drawn from it by
  // `scripts/gen-landing-share-assets.mts`. Setting `icons` here would drop them.
  openGraph: {
    title: PRODUCT_NAME,
    description,
    siteName: PRODUCT_NAME,
    images: [
      {
        // Written by `scripts/gen-agent-os-mark-png.mts` — the same brand mark
        // as the favicon and the in-app logo, rasterized for share cards.
        url: "/images/agent-os-mark.png",
        alt: PRODUCT_NAME,
      },
    ],
  },
  twitter: {
    card: "summary",
    title: PRODUCT_NAME,
    description,
    images: ["/images/agent-os-mark.png"],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // The appearance script updates the root class and styles before hydration.
    <html
      lang={DEFAULT_LOCALE}
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <head>
        {/* Theme and font size before the first paint (src/lib/theme.ts). */}
        <script dangerouslySetInnerHTML={{ __html: themeScript() }} />
      </head>
      <body className="min-h-full flex flex-col">
        <LocaleProvider>
          <AppQueryProvider>
            <TooltipProvider>{children}</TooltipProvider>
          </AppQueryProvider>
          <MacDownloadToasts />
        </LocaleProvider>
        <ChatScrollbarAutoHide />
        <ThemeSync />
        {/* Page analytics belong to the hosted app. The Mac app and other
            local editions send nothing about their pages anywhere. */}
        {isLocalEdition() ? null : <Analytics />}
        {/* Mount point for the Projects data grid's cell editor.
            @glideapps/glide-data-grid renders its overlay editor into
            `#portal` and throws when the node is missing, so opening any cell
            in a Project Table failed until this existed. The library requires
            it to be the LAST child of <body> (it relies on document order for
            stacking) — keep it here, after everything else. */}
        <div
          id="portal"
          style={{ position: "fixed", left: 0, top: 0, zIndex: 9999 }}
        />
      </body>
    </html>
  );
}
