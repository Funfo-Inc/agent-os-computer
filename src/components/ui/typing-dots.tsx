import { cn } from "@/lib/utils";

/**
 * Three staggered bouncing dots — the classic messaging "typing" cue, drawn
 * inside a bubble while someone composes.
 *
 * Bounce, not pulse: the wave motion is what makes a bubble read as someone
 * typing rather than something loading. Stilled under reduced motion.
 *
 * Shared because two surfaces show the same presence: an agent mid-reply in a
 * discussion channel (`components/discussion/message.tsx`) and a dispatched
 * teammate mid-turn in a chat transcript
 * (`components/chat/agent-dispatch-card.tsx`). Same widget, one definition —
 * two copies drift on the next tweak.
 *
 * Decorative by construction: `aria-hidden`, so the row around it must carry
 * the sentence a screen reader hears.
 */
export function TypingDots({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={cn("inline-flex items-center gap-1", className)}>
      {[0, 160, 320].map((delay) => (
        <span
          key={delay}
          className="size-1.5 animate-bounce rounded-full bg-muted-foreground/70 motion-reduce:animate-none"
          style={{ animationDelay: `${delay}ms`, animationDuration: "1.1s" }}
        />
      ))}
    </span>
  );
}
