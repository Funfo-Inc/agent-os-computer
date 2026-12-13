import { SANDBOXED_HTML_NAV_MESSAGE } from "@/lib/html-sandbox";

// Template-shipped agent profiles (`SpecialistCopy.profileHtml`) are BESPOKE:
// each copy module authors its own document — palette, layout, and motion
// art-directed to that agent's job (see the `agent-profile` default skill) —
// so no two specialists look interchangeable. What they share is the soft
// foundation (rounded surfaces, hairline borders, tinted fills) and the hero
// mark: the specialist's own blob identity from the hub, re-exported here as
// `specialistMarkSvg`. Server-free, like the copy modules that call it.

/**
 * Inline-SVG hero mark for a specialist — the seeded blob + pinned hue +
 * white emblem the hub renders, as a string (`blob.ts`). Throws at module
 * init for an unknown slug, so a typo fails the build/tests instead of
 * shipping a blank hero.
 */
export { specialistMarkSvg } from "@/components/agent-art/blob";

/**
 * The "Try asking" chips every specialist profile renders. Each profile
 * styles `.ask` in its own palette; this helper only fixes the markup so the
 * copy behavior below has a stable target (and keyboard access). The trailing
 * inline-SVG copy glyph advertises the click-to-copy affordance; it inherits
 * `currentColor` so it matches whatever palette the profile gives the chip.
 * The ask text lives in `.ask-text` so the copy script never picks up glyph
 * artifacts.
 */
export function askChipsHtml(asks: string[]): string {
  const icon =
    '<svg class="ask-copy" viewBox="0 0 16 16" aria-hidden="true">' +
    '<path fill="currentColor" d="M5 1h9v9h-3V4H5V1Z"/>' +
    '<path fill="currentColor" d="M2 4h9v10H2V4Zm2 2v6h5V6H4Z"/></svg>';
  return asks
    .map(
      (a) =>
        `<span class="ask" role="button" tabindex="0"><span class="ask-text">${a}</span>${icon}</span>`,
    )
    .join("");
}

/**
 * An inline control that takes the reader to the app surface a setup step
 * refers to — "open my Channels tab" being the case that motivated it.
 *
 * A plain `<a href>` cannot work here: the profile renders in a
 * `sandbox="allow-scripts"` iframe with no `allow-popups` and no
 * `allow-top-navigation`, so a link silently does nothing. Worse, loosening
 * that sandbox would let ANY agent-authored profile open arbitrary URLs.
 * Instead the document names a DESTINATION and the host resolves it
 * (`AgentProfileFrame`'s `onNavigate`) — a profile can ask to go somewhere the
 * app already knows about, and can never invent a URL.
 *
 * Renders as a button so it is keyboard-reachable and announces itself as
 * interactive; a host that ignores navigation simply leaves it inert, which is
 * why the label must still read correctly as plain text.
 */
export function profileNavHtml(target: string, label: string): string {
  return `<button type="button" class="nav" data-nav="${target}">${label}</button>`;
}

/**
 * Posts the `data-nav` destination to the host. Paired with `profileNavHtml`
 * and appended once per profile that uses it. `"*"` as target origin matches
 * the height reporter's reasoning — the frame is opaque, and the payload is a
 * short destination name the host validates anyway.
 */
export const PROFILE_NAV_SNIPPET = `<style>
.nav{font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer;font-weight:700;text-decoration:underline;text-underline-offset:2px}
.nav:hover{opacity:.75}
</style><script>(function(){document.addEventListener("click",function(e){var el=e.target&&e.target.closest?e.target.closest("[data-nav]"):null;if(!el)return;try{parent.postMessage({type:"${SANDBOXED_HTML_NAV_MESSAGE}",target:el.getAttribute("data-nav")},"*")}catch(err){}})})()</script>`;

/**
 * Click-to-copy for the `.ask` chips — appended by each profile's render()
 * after its markup. Self-contained (inline style + script; the profile CSP
 * allows both). The profile iframe runs on an opaque origin where
 * `navigator.clipboard` is commonly rejected, so a hidden-textarea
 * `execCommand("copy")` is the fallback. Feedback is a language-neutral "✓"
 * suffix via `::after` (the copy glyph hides while it shows), so no
 * per-locale strings are needed.
 */
export const ASK_COPY_SNIPPET = `<style>
.ask{cursor:pointer;user-select:none}
.ask .ask-copy{width:.8em;height:.8em;margin-left:.45em;vertical-align:-.05em;opacity:.45}
.ask:hover .ask-copy{opacity:.9}
.ask.copied .ask-copy{display:none}
.ask:active{transform:translate(1px,1px)}
.ask.copied::after{content:" ✓";font-weight:800}
</style><script>(function(){function fallback(text){var ta=document.createElement("textarea");ta.value=text;ta.style.position="fixed";ta.style.opacity="0";document.body.appendChild(ta);ta.select();try{document.execCommand("copy")}catch(e){}ta.remove()}function copyChip(el){var tEl=el.querySelector(".ask-text");var text=((tEl?tEl.textContent:el.textContent)||"").trim();if(!text)return;var done=function(){el.classList.add("copied");setTimeout(function(){el.classList.remove("copied")},1200)};if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(text).then(done,function(){fallback(text);done()})}else{fallback(text);done()}}document.addEventListener("click",function(e){var el=e.target&&e.target.closest?e.target.closest(".ask"):null;if(el)copyChip(el)});document.addEventListener("keydown",function(e){if(e.key!=="Enter"&&e.key!==" ")return;var el=e.target&&e.target.closest?e.target.closest(".ask"):null;if(el){e.preventDefault();copyChip(el)}})})()</script>`;
