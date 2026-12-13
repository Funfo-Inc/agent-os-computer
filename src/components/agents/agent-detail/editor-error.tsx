export function AgentEditorError({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
      {error}
    </div>
  );
}
