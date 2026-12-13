import { searchTextMatches } from "@/lib/projects/search-text";

export function SearchHighlight({
  text,
  query,
}: {
  text: string;
  query: string;
}) {
  const matches = searchTextMatches(text, query);
  let end = 0;
  return (
    <>
      {matches.map((match) => {
        const before = text.slice(end, match.start);
        end = match.end;
        return (
          <span key={match.start}>
            {before}
            <mark className="rounded-sm bg-amber-200/70 text-inherit dark:bg-amber-400/30">
              {text.slice(match.start, match.end)}
            </mark>
          </span>
        );
      })}
      {text.slice(end)}
    </>
  );
}
