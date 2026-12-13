# Query Conventions

TanStack Query is the client-side server-state layer for JSON request/response
surfaces in the Next.js app. It does not replace route-handler logic, runtime
HTTP clients, or SSE streams.

## Defaults

`src/lib/query/client.ts` defines the shared defaults:

- `staleTime: 30_000`
- `gcTime: 5 * 60_000`
- `refetchOnWindowFocus: true`
- `refetchOnReconnect: true`
- query `retry: 1`
- mutation `retry: 0`

Override these only when a surface has a clear reason. For example, task detail
queries can use a short `refetchInterval` while `run_status === "running"`;
static catalogs can use a longer `staleTime`.

## Keys

Keys live in `src/lib/query/keys.ts`. Do not inline free-form keys in
components. Add a key helper first, then import it where needed.

Examples:

```ts
tasksKeys.list(workspaceSlug);
tasksKeys.detail(ticketId);
tasksKeys.comments(ticketId);
approvalsKeys.byThread(sessionId);
notificationsKeys.list(workspaceSlug);
```

### Workspace scoping

The browser `QueryClient` is a singleton shared across workspaces, and a real
workspace switch remounts the shell (so the cross-workspace `queryClient.clear()`
in `application-shell.tsx` usually does not fire). The cache key is therefore the
only reliable isolation between workspaces.

Any key whose data is workspace-scoped — fetched through `useWorkspaceApi` /
`useWorkspaceJsonFetcher`, or served by a route that resolves the tenant via
`currentTenant()` — MUST encode the workspace. Pass the real slug from
`useWorkspaceSlug()` at the call site; the `(workspaceSlug = "current")` default
is only a signature fallback and does **not** isolate workspaces on its own.
Keys identified solely by a globally-unique id (ticket/session/object id) are
exempt because the id can't collide across workspaces. Account-level surfaces
(e.g. `invitationsKeys.list()`, resolved by auth email) stay un-scoped.

Keys should be hierarchical arrays so mutations can invalidate broad or narrow
scopes:

```ts
queryClient.invalidateQueries({ queryKey: tasksKeys.all });
queryClient.invalidateQueries({ queryKey: tasksKeys.detail(ticketId) });
```

## Mutations

Mutations own cache invalidation. Components should not call raw `refetch()`
after a mutation unless the API has no useful key relationship.

Preferred shape:

```ts
const queryClient = useQueryClient();
const mutation = useMutation({
  mutationFn: submitPatch,
  onSuccess: () =>
    queryClient.invalidateQueries({ queryKey: tasksKeys.detail(ticketId) }),
});
```

For optimistic updates, use `onMutate` to snapshot and `onError` to roll back.
Keep optimistic writes local to the exact key being changed.

## SSR

Most current surfaces are client-only. If a future page prefetches on the
server, create a per-request `QueryClient`, prefetch, and hydrate into the
browser client. Do not share a server `QueryClient` across requests.

## Non-Goals

- Do not use Query for SSE or long-lived stream bodies.
- Do not add Query to `apps/mastra-runtime`.
- Do not force one-shot submit-and-redirect flows into Query unless they need
  cache invalidation.
