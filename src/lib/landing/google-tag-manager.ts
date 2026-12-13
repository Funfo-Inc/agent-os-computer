/**
 * The website's Google Tag Manager container. Google Analytics, and any other
 * tag it fires, is set up inside Tag Manager, not here. The privacy policy's
 * #cookies section names Google Analytics on the home page: a tag that adds
 * advertising or sends more needs a policy change first (docs/legal-pages.md).
 */
export const LANDING_GTM_CONTAINER_ID = "";

/**
 * The container the landing page loads, or null. Only Vercel's production
 * deployment (www.agent-os.sh) reports, so branch previews, `pnpm dev` and the
 * Mac app's local edition never count as visits. An empty container id loads
 * nothing, even in production.
 */
export function landingGtmContainerId(
  env: Record<string, string | undefined> = process.env,
  containerId: string = LANDING_GTM_CONTAINER_ID,
): string | null {
  return env.VERCEL_ENV === "production" && containerId ? containerId : null;
}

/**
 * Google's own install snippet: it records when the page started
 * (`gtm.start`, which the container's page-view triggers wait for) and loads
 * the container without holding up the page.
 */
export function gtmBootstrapScript(containerId: string): string {
  return [
    "(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});",
    "var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';",
    "j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);",
    `})(window,document,'script','dataLayer',${JSON.stringify(containerId)});`,
  ].join("");
}
