# Dependency patches

## streamdown 1.6.11

The streaming renderer starts with an empty block list and fills it in an
effect/transition, even when it mounts with a complete answer. Replacing a live
chat row with a saved row therefore briefly collapses the transcript and clamps
the browser's scroll position.

Initialize that state from the already memoized Markdown blocks. Subsequent
updates retain the upstream transition and block memoization. The patch covers
the ESM and CommonJS entry points. `streamdown-first-render.test.ts` exercises
the first render without effects; `/p/chat-stream-preview` exercises the real
chat components in a local development browser.

Recheck this patch when upgrading Streamdown and remove it when upstream
initializes streaming blocks synchronously.
