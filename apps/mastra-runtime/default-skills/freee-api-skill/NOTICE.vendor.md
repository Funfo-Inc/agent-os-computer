# Vendored skill — attribution

This directory is a **verbatim copy** of the official `freee-api-skill` Agent
Skill published by freee. It is bundled so the Agent OS freee specialist has the
API references and operation recipes that the freee MCP server's tool
descriptions tell agents to consult (e.g. `freee_auth_status` → "詳細ガイドは
freee-api-skill skillを参照").

- **Source:** https://github.com/freee/freee-mcp — `skills/freee-api-skill/`
- **Pinned commit:** `7140ab57357d0df77f2c349af939b7ad18f6d97e` (2026-06-17)
- **License:** Apache-2.0 (see the upstream repo's `LICENSE`)
- **Author:** freee K.K. (`freee_jp`)

## Re-syncing

To update, re-copy the `skills/freee-api-skill/` subtree from a newer upstream
commit and bump the pin above. Do **not** hand-edit the vendored files — local
changes make re-sync lossy. Agent OS-specific guidance belongs in the specialist's
own system prompt (`src/lib/specialists/freee-copy.ts`), not here.

> Note: in an Agent OS agent computer the freee MCP tools are exposed with a `server_`
> prefix (`server_freee_api_get`, `server_freee_auth_status`, …) because the
> remote MCP is wired under the `server` key. This skill refers to them by their
> bare upstream names (`freee_api_get`, …); the agent bridges the two from
> context.
