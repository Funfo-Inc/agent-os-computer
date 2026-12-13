// The agent's browser at double pixel density: on a person's own computer,
// and in Agent OS Cloud since 0.370.0.
//
// The live view of an agent's browser (browser-takeover.ts) is a picture of
// the page, and Chromium captures it at the pixels the window really has. A
// browser that draws one pixel per CSS pixel gives a 1280 x 800 picture
// whatever is asked of it, which is soft on a Retina screen and softer when
// the panel showing it is wide. `--force-device-scale-factor=2` makes the
// window twice as dense. The page still measures 1280 x 800 and still reads
// `devicePixelRatio` 1, because Playwright's viewport emulation pins both: a
// site lays out, and picks its images, exactly as before, and
// `browser_screenshot` is the size it was. Only the drawing changes: text and
// shapes get four times the pixels, so a frame can be 2560 x 1600. (Measured
// in the image: an override of the page's own density changes nothing, the
// frame stays 1280 x 800. The window has to have the pixels.)
//
// The browser library takes no launch flags, only the path of the program to
// start, so the flag rides in a launcher the image carries
// (`SHARP_BROWSER_PATH`, written by the Dockerfile next to the Chromium it
// starts, and owned by root: nothing an agent's command can write to).
//
// Every edition. It was the Mac's alone until the cloud got the Browser tab
// beside the chat (0.370.0): a cloud picture at one pixel per CSS
// pixel is soft on a Retina screen. Measured on a cloud agent computer
// (2026-12-07, three real pages): page loads no slower, about 100 MB more per
// browser, watched or not, about 2.3 times the CPU while browsing with the
// tab open, frames about 2.5 times the bytes at the same quality. A frame is
// still sized to the place the person draws it in (fitPicture), so a screen
// that is not dense gets a small one.
//
// The launchers also send the browser's connections to `localhost` through
// the proxy that reaches servers on the Mac (browser-loopback.ts), when the
// agent computer gives them its address: a local edition only, so in the
// cloud a launcher only sets the density. So the plain-density switch below
// keeps a launcher too (`LOCAL_BROWSER_PATH`): turning the density down must
// not cut the browser off from the Mac.

import { existsSync } from "node:fs";

/** The launcher the image carries: the bundled Chromium, at double density. */
export const SHARP_BROWSER_PATH = "/usr/local/bin/agent-os-chromium-2x";

/** Device pixels per CSS pixel that launcher draws. */
export const SHARP_BROWSER_SCALE = 2;

/** The same launcher at the browser's own density, for `AGENT_OS_BROWSER_SCALE=1`. */
export const LOCAL_BROWSER_PATH = "/usr/local/bin/agent-os-chromium";

export type BrowserDensity = {
  /** Device pixels per CSS pixel the agent's browser draws. */
  scale: number;
  /** The program to start in place of the bundled Chromium; undefined for the bundled one. */
  executablePath: string | undefined;
};

const PLAIN: BrowserDensity = { scale: 1, executablePath: undefined };

/**
 * How dense this agent computer's browsers draw, and the program that starts them.
 *
 * Double wherever the image has the launcher; plain where it has none, and
 * with `AGENT_OS_BROWSER_SCALE=1`, the switch for an agent computer where four
 * times the drawing turns out to be too much (still through a launcher, which
 * on a Mac is also the way to its servers). The edition no longer decides;
 * callers still pass it, as they did when it did.
 */
export function browserDensity(
  _input: { edition?: string | null },
  deps: { exists?: (path: string) => boolean; setting?: string | undefined } = {},
): BrowserDensity {
  const exists = deps.exists ?? existsSync;
  const setting = "setting" in deps ? deps.setting : process.env.AGENT_OS_BROWSER_SCALE;
  if (setting?.trim() === "1") return exists(LOCAL_BROWSER_PATH) ? { scale: 1, executablePath: LOCAL_BROWSER_PATH } : PLAIN;
  if (!exists(SHARP_BROWSER_PATH)) return PLAIN;
  return { scale: SHARP_BROWSER_SCALE, executablePath: SHARP_BROWSER_PATH };
}
