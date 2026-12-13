# mdxcn components

Source: https://github.com/shadcn-labs/mdxcn
Pinned commit: `884eba5356762cf49f8828db8f861dc2f33d65e4` (2026-11-16).
MIT license; see LICENSE.

The 47 catalog components and their shared primitives are copied here.
Import paths target this directory; `motion/react` uses the existing compatible
`framer-motion` dependency. Agent OS supplies inert Markdown children and
validated presentation options, never evaluates MDX.

Local adaptations: figures remain visible on first paint and in print;
clock subscriptions are shared and pause when the document is hidden;
labeled table headers align with their values even with a named row-axis
header, numeric cells preserve thousands separators, and invoice totals keep
explicit currency amounts.
See ../mdxcn-figure.tsx and ../../../../docs/markdown-figures.md for the adapter.
