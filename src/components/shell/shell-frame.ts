/**
 * What the shell and its loading screen (app/[workspaceSlug]/…/loading.tsx)
 * share, so the loading screen is drawn at the shell's own size and nothing
 * moves when the shell replaces it. A plain module, not a client one: the
 * loading screen is a server component and reads these as values.
 */

/** The sidebar's width, icon rail and list together, until it is dragged. */
export const SIDEBAR_DEFAULT_WIDTH = 270;

/**
 * The Mac app's two marks (local/mac/AppWindow.swift, "Window top"; see
 * mac-window.tsx):
 *
 *   - `data-mac-chrome="page"` says the page draws the top of the window
 *     itself. Without it the app starts the page under a strip of its own.
 *   - `data-mac-drag` marks what moves the window when pressed, as a title bar
 *     would. Controls inside it keep their clicks.
 */
export const MAC_CHROME_PAGE = { "data-mac-chrome": "page" } as const;
export const MAC_DRAG = { "data-mac-drag": "" } as const;
