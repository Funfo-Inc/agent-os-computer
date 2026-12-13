import type { Metadata } from "next";
import { Comic_Neue, Noto_Sans_JP, Noto_Sans_SC } from "next/font/google";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";

import { LANDING_META, LANDING_SHARE_CARD_SIZE, landingShareCardUrl } from "@/components/landing/copy";
import { LandingPage } from "@/components/landing/landing-page";
import { LANDING_LOCALE_COOKIE, negotiateLandingLocale } from "@/components/landing/negotiate-locale";
import { PRODUCT_NAME, SITE_URL } from "@/lib/branding";
import { landingContactChannels } from "@/lib/landing/contact-channels";
import { landingGtmContainerId } from "@/lib/landing/google-tag-manager";
import { landingMacDownload } from "@/lib/landing/mac-download";
import type { Locale } from "@/lib/i18n/locales";
import { languageAlternates, languageHref } from "@/lib/i18n/language-urls";
import { isLocalEdition } from "@/lib/local-edition";
import { MAC_CLOUD_LEAVES_LANDING } from "@/lib/mac-app";
import { MacCloudLeavesLanding } from "@/components/shell/mac-place-switch";
import { LANDING_SPECIALISTS } from "@/components/landing/talent-catalog";
import { supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{ lang?: string | string[] }>;

// The hand-drawn agent names in the landing chart (see landing.css, `.fa-hero .nm`).
const hand = Comic_Neue({
  weight: "700",
  subsets: ["latin"],
  variable: "--font-hand",
  display: "swap",
});

// Japanese and Chinese behind Geist, so every visitor gets the weight a Mac
// shows (Windows would otherwise fall to Yu Gothic / Meiryo / SimSun). Google
// serves these sliced by unicode-range, so a page fetches only the slices for
// the glyphs it renders; nothing is preloaded, and an English page loads none.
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

// Share one auth read between page content and metadata within this request.
const landingUser = cache(async () => {
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  return user;
});

async function landingLocale(searchParams: SearchParams): Promise<Locale> {
  const [{ lang }, requestHeaders, cookieStore, user] = await Promise.all([
    searchParams, headers(), cookies(), landingUser(),
  ]);
  return negotiateLandingLocale(lang, requestHeaders.get("accept-language"), {
    savedLocale: cookieStore.get(LANDING_LOCALE_COOKIE)?.value,
    accountLocale: user?.user_metadata?.locale,
    country: requestHeaders.get("x-vercel-ip-country"),
  });
}

const OG_LOCALE: Record<Locale, string> = { en: "en_US", ja: "ja_JP", "zh-CN": "zh_CN" };

/**
 * Share-card metadata for the public landing page in the negotiated language.
 * `openGraph` replaces the layout's rather than merging with it, hence the
 * site name repeated here. The wide card is this page's alone: everything else
 * keeps the layout's square mark, so a file link agents post in a team chat
 * doesn't unfurl as a banner for the product.
 */
export async function generateMetadata({
  searchParams,
}: {
  searchParams: SearchParams;
}): Promise<Metadata> {
  const locale = await landingLocale(searchParams);
  const meta = LANDING_META[locale];
  const image = { url: landingShareCardUrl(locale), ...LANDING_SHARE_CARD_SIZE, type: "image/png", alt: meta.title };
  return {
    metadataBase: new URL(SITE_URL),
    title: { absolute: meta.title },
    description: meta.description,
    alternates: {
      canonical: languageHref("/", locale),
      languages: languageAlternates("/"),
    },
    openGraph: {
      type: "website",
      url: languageHref("/", locale),
      siteName: PRODUCT_NAME,
      title: meta.title,
      description: meta.description,
      locale: OG_LOCALE[locale],
      images: [image],
    },
    twitter: { card: "summary_large_image", title: meta.title, description: meta.description, images: [image] },
  };
}

export default async function RootLandingPage({ searchParams }: { searchParams: SearchParams }) {
  // A local edition is the app itself, with nothing to sell: go straight in.
  if (isLocalEdition()) redirect("/app");

  const [user, locale] = await Promise.all([landingUser(), landingLocale(searchParams)]);

  return (
    <>
      {/* Agent OS Cloud in the Mac app's window goes on to the app: sign-in, or the agent computer. */}
      <script dangerouslySetInnerHTML={{ __html: MAC_CLOUD_LEAVES_LANDING }} />
      <MacCloudLeavesLanding />
      <LandingPage
        locale={locale}
        specialists={LANDING_SPECIALISTS}
        signedIn={Boolean(user)}
        contact={landingContactChannels()}
        macDownload={landingMacDownload()}
        gtmContainerId={landingGtmContainerId()}
        className={`${hand.variable} ${notoJp.variable} ${notoSc.variable}`}
      />
    </>
  );
}
