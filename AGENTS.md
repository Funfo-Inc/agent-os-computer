# Working on Agent OS

Notes for coding agents (and people) changing this repository.

## The parts

- **The web app**: Next.js 16 in `src/` (pnpm workspace at the root). Its
  conventions differ from older versions (`src/proxy.ts`, for one, is what
  older versions called middleware), so check the version's docs before you
  write Next.js code.
- **The agent computer**: `apps/mastra-runtime`, a separate npm project (not
  part of the pnpm workspace), a Hono server on port 8080. Install it with
  `npm --prefix apps/mastra-runtime ci`.
- **The schema**: `supabase/migrations/`. A migration only ever adds; a column
  or table is removed in a later change, once no released code reads it. The
  first file is the baseline, the whole schema in one file: never edit it.
- **One machine and the Mac app**: `local/` ([`local/README.md`](local/README.md)).

The web app talks to an agent computer only through
`src/lib/runtime/client.ts` (`tenantRuntimeFetch`, `runtimeExec`,
`ensureTenantRuntimeReady`); feature code never calls a provider directly.

## Checks

```bash
pnpm typecheck && pnpm test
pnpm typecheck:runtime && npm --prefix apps/mastra-runtime test
```

## Words

- The product is **Agent OS**. The machine the agents work on is an **agent
  computer** (エージェントコンピューター, 智能体电脑), never "workspace" or
  "runtime" in anything a person reads.
- Text a person reads comes in English, Japanese and Simplified Chinese; change
  all three together. Keep identifiers, commands and URLs in English.
- Never show a raw tool id in the interface.

## Never

- Switch on Mastra's enterprise features (auth, RBAC, FGA, a licence key).
- Put a secret, a real person's address or a customer's name in code, tests,
  comments or commit messages.
