import Script from "next/script";

import { gtmBootstrapScript } from "@/lib/landing/google-tag-manager";

/**
 * Loads the website's Google Tag Manager container after the page becomes
 * interactive. The landing page renders it on production only
 * (`landingGtmContainerId`, read in src/app/page.tsx).
 */
export function LandingGoogleTagManager({ containerId }: { containerId: string }) {
  return (
    <Script id="google-tag-manager" strategy="afterInteractive">
      {gtmBootstrapScript(containerId)}
    </Script>
  );
}
