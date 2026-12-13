---
name: landing-page
description: Build and maintain a customer's static Astro landing page in GitHub, upload each change to their Cloudflare Worker as a version with its own preview link, and publish only the version the owner approved. Covers blog SEO, preview access, custom domains and rollback.
metadata:
  version: "2.0.0"
  tags: "astro landing-page github cloudflare workers wrangler preview domain seo"
---

# Landing pages on Astro, GitHub and Cloudflare Workers

## Establish ownership and boundaries

- Confirm the customer, authorized approver, GitHub owner/repository and site directory, production branch, Cloudflare account and Worker, intended hostname, audience, offer and primary action. Read the repository instructions, build scripts, workflows, Wrangler configuration, redirects and current hosting settings. Compare them with the brief. Pause remote work if the targets or ownership disagree.
- Baseline the existing blog before editing. Record its host/platform, representative post URLs, HTTP status and redirects, canonical URLs, sitemap, robots rules, feeds and internal links. Preserve them all. If the requested hostname also serves the blog, including under a path such as `/blog`, propose only a verified unused, separate hostname. If none is approved, keep the landing page local. Leave the apex, www, existing paths, proxy rules and nameservers alone. Never migrate or rehost the blog to launch the landing page.
- Read the `github`, `git-workspace` and `cloudflare-cli` skills. Use this agent's GitHub identity with read access for an audit and write access limited to the customer's repository for edits. Use a feature branch in its own worktree. Keep tokens out of chat, Git remotes, source, logs and browser code.

## Connect Cloudflare

1. Call `cloudflare_pull_auth`, then run `wrangler whoami`. If there is no token, show the connect card with `request_connection` (lane `cloudflare`). The owner creates the token in their own Cloudflare dashboard from the **Edit Cloudflare Workers** template, for the one account the site lives in, with an expiry, and pastes it into the card. Never ask for a token or a Global API Key in chat, and never use another customer's token.
2. Check that `whoami` shows the account the owner named. If the token reaches several accounts, name the right one with `CLOUDFLARE_ACCOUNT_ID=<id>` on each command, or with `account_id` in the Wrangler configuration once the owner agrees.
3. Run `wrangler` itself, never `npx wrangler` or a package script: only the installed `wrangler` carries this agent's token. Read the live state with `wrangler deployments list --name <worker> --json` and `wrangler versions list --name <worker> --json`.
4. Ask the owner whether the Worker is connected to a Git repository under **Settings → Builds** in the Cloudflare dashboard. If it is, a push to the production branch publishes a build by itself: merge only after the owner's yes, then match the new production version to the merge commit, and do not also publish it with `wrangler versions deploy`. Use one path per Worker.

## Build the page

1. For a new site, use static Astro pages in `src/pages/`, assets in `public/` or `src/assets/` and the repository's package manager and lockfile. Install the project's dependencies (`npm ci`, or `npm install` when there is no lockfile) and run its build script (`astro build` by default). Workers Static Assets serves the generated `dist/` directory. A static-only site needs no Worker entry point, server adapter, bindings or database. A new site's `wrangler.jsonc` in the site directory can contain:

   ```json
   {
     "name": "customer-landing",
     "compatibility_date": "2026-12-01",
     "workers_dev": false,
     "preview_urls": true,
     "assets": { "directory": "./dist" }
   }
   ```

   Use the customer's actual Worker name and a tested compatibility date. Preserve the existing configuration when maintaining a site. If the Worker has bindings (KV, D1, R2, secrets or services), a version preview reads and writes the same data as production: stop and agree on test-only resources with the owner before uploading. Cloudflare Pages is a different product with different commands.
2. Confirm approved copy, claims, assets, tracking consent and form destination. Keep the headline and CTA in the rendered HTML. Reuse the brand's components. Check keyboard navigation, visible focus, form labels, image sizing and mobile and desktop layouts. Check the generated title, description, page language, image alt text, social metadata, production canonical and sitemap. Test form wiring without submitting live leads. Report the checks actually run.

## Upload a version for review

1. Commit the change on the feature branch. Show the owner the repository, branch and proposed action, and get permission before pushing or opening a PR. Push before publishing, so that what goes live is always in the customer's repository.
2. Agree on who may see the preview before uploading. A version's preview link is **public** unless the owner has put the Worker's preview addresses behind Cloudflare Access. For a confidential draft, have the owner set up Access first, then check with a harmless upload that an anonymous visitor is denied and the reviewer can sign in. If that can't be verified, review locally (`astro preview` in the background) instead. A private repository, an unlisted link or a noindex header does not protect a preview.
3. From a clean checkout of the pushed commit, build, then run `wrangler versions upload --tag <short-sha> --message "<full-sha>: <what changed>"`. Visitors keep seeing the live version. Record the **Worker Version ID** and the **Version Preview URL** it prints: that link always shows exactly this version. If no preview URL is printed, preview URLs are off for this Worker. Turning them on is an address change (see below), so ask first.
4. A Worker that doesn't exist yet can't take a version upload: the first `wrangler deploy` creates it. With `"workers_dev": false`, `"preview_urls": true` and no routes in the configuration, the new Worker has no public address of its own, only the preview link of its first version. Even so, it creates something in the customer's account: show the local build and get a yes first.
5. Share the PR, full commit SHA, Version ID, Version Preview URL, who can open it, the checks run and any gaps. `--preview-alias` gives an address that moves to each new upload; don't use one for approval.

## Publish the approved version

1. Ask the authorized owner to publish **that Version ID** to the named Worker and hostname. Positive design feedback, a PR review, green CI, preview permission or a schedule alone cannot authorize production. If the source, Worker or destination changed since the review, upload a new version and get a fresh yes.
2. Record what is live now (`wrangler deployments list --name <worker> --json`) as the rollback point. Then run `wrangler versions deploy <version-id>@100% --name <worker> --yes --message "<who approved, when>"`. The exact version that was reviewed goes live; nothing is built again. Never publish with `wrangler deploy` on an existing Worker: it rebuilds, skips the review, and re-applies the addresses in the configuration.
3. Verify live HTTPS, CTA, canonical/indexability, sitemap and the baseline blog URLs. Then bring the repository in line: merge the PR through the customer's protected workflow, binding the published head (for example `gh pr merge <pr> --repo <owner/repo> --match-head-commit <sha>`). Never bypass branch protections.
4. If verification fails, show the impact, the previous version and the recovery plan. Rolling back needs its own yes: `wrangler rollback <previous-version-id> --name <worker> --yes --message "<why>"`. Reconcile Git afterward.

## Bind an approved hostname

- First read authoritative DNS, zone status, current records, the live site, Worker assignments and any routes on that hostname. For a Workers Custom Domain, verify an active Cloudflare zone owned by the customer in the Worker's account and a verified unused hostname. An existing CNAME on the hostname prevents attachment. Stop on conflicts. With external authoritative DNS, hand the prerequisite to the owner and keep the existing site in place. Do not propose a bare CNAME to workers.dev or a nameserver migration as a shortcut.
- Show the exact hostname, zone, Worker, existing and proposed records or routes, traffic impact, managed certificate and rollback plan. Every address change needs its own explicit yes, separate from publishing a version: a custom domain, a route, turning workers.dev or preview URLs on or off. Make it in the Wrangler configuration (for example `"routes": [{ "pattern": "lp.example.com", "custom_domain": true }]`), show `wrangler triggers deploy --dry-run --show-diff`, and run `wrangler triggers deploy` only after the yes. If the token lacks the permission, the owner adds it in the dashboard (**Worker → Settings → Domains & Routes → Add → Custom Domain**) instead of widening the token. Cloudflare creates the DNS record and provisions TLS. Avoid touching apex, www, mail (MX, SPF, DKIM, DMARC), blog records and unrelated records.
- Verify DNS resolution, certificate and HTTPS on the approved hostname, redirects and blog URLs. Report propagation or pending certificate status accurately.

[Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/) · [Versions and deployments](https://developers.cloudflare.com/workers/versions-and-deployments/) · [Preview URLs](https://developers.cloudflare.com/workers/configuration/previews/) · [Workers Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) · [Rollbacks](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/) · [API tokens](https://developers.cloudflare.com/fundamentals/api/get-started/create-token/)
