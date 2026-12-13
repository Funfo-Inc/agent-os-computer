"use client";

import type { CopilotChatMessageViewProps, CopilotChatView } from "@copilotkit/react-core/v2";
import { ArrowDown } from "lucide-react";
import * as React from "react";

import { ThreadActivityMessages } from "@/components/chat/thread-activity-view";
import { observeThreadScroll, type ThreadScrollPosition } from "@/components/chat/thread-scroll";
import { useT } from "@/lib/i18n";

/** Use the public layout slot to keep measured message DOM in place. Switching
 * to estimated, absolutely positioned rows at message 51 made long replies jump
 * and remounted disclosures whenever the reader scrolled back to them. The
 * library still owns message rendering, memoization, tools and interrupts. */
export const renderStableThreadMessages: NonNullable<CopilotChatMessageViewProps["children"]> = (props) => (
  <ThreadActivityMessages {...props} />
);

export function ThreadScrollView({ children }: React.ComponentProps<typeof CopilotChatView.ScrollView>) {
  const t = useT();
  const viewportRef = React.useRef<HTMLDivElement>(null);
  const contentRef = React.useRef<HTMLDivElement>(null);
  const railRef = React.useRef<HTMLElement>(null);
  const controller = React.useRef<ReturnType<typeof observeThreadScroll> | null>(null);
  const [position, setPosition] = React.useState<ThreadScrollPosition>({
    prompts: [], active: 0, atBottom: true, scrollable: false,
  });

  React.useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const content = contentRef.current;
    if (!viewport || !content) return;
    const observer = observeThreadScroll(viewport, content, setPosition);
    controller.current = observer;
    return () => {
      observer.destroy();
      controller.current = null;
    };
  }, []);

  React.useEffect(() => {
    const rail = railRef.current;
    const active = rail?.children[position.active] as HTMLElement | undefined;
    if (!rail || !active) return;
    // Scroll only the rail; scrollIntoView would also move the transcript.
    const top = active.offsetTop;
    if (top < rail.scrollTop) rail.scrollTop = top;
    else if (top + active.offsetHeight > rail.scrollTop + rail.clientHeight) {
      rail.scrollTop = top + active.offsetHeight - rail.clientHeight;
    }
  }, [position.active, position.prompts.length, position.scrollable]);

  const navigate = (index: number) => controller.current?.jumpToPrompt(index);
  return (
    <div className="agent-os-thread-scroll relative min-h-0 flex-1">
      <div
        ref={viewportRef}
        className="agent-os-copilot-scroll-view chat-scrollbar h-full"
        tabIndex={0}
        role="region"
        aria-label={t("Conversation messages")}
      >
        <div ref={contentRef}>{children}</div>
      </div>
      {position.scrollable && position.prompts.length > 1 && (
        <nav ref={railRef} className="agent-os-thread-position" aria-label={t("Conversation position")}>
          {position.prompts.map((prompt, index) => {
            const label = t("Message {number}: {preview}", {
              number: index + 1, preview: prompt.preview || t("Attachments"),
            });
            return (
              <button
                key={prompt.id}
                type="button"
                title={label}
                aria-label={label}
                aria-current={index === position.active ? "location" : undefined}
                tabIndex={index === position.active ? 0 : -1}
                onClick={() => navigate(index)}
                onKeyDown={(event) => {
                  let next = index;
                  if (event.key === "ArrowUp") next--;
                  else if (event.key === "ArrowDown") next++;
                  else if (event.key === "Home") next = 0;
                  else if (event.key === "End") next = position.prompts.length - 1;
                  else return;
                  event.preventDefault();
                  next = Math.max(0, Math.min(position.prompts.length - 1, next));
                  (railRef.current?.children[next] as HTMLElement | undefined)?.focus({ preventScroll: true });
                  navigate(next);
                }}
              >
                <span aria-hidden />
              </button>
            );
          })}
        </nav>
      )}
      {!position.atBottom && (
        <button
          type="button"
          className="agent-os-thread-latest absolute bottom-3 left-1/2 z-20 flex size-8 -translate-x-1/2 items-center justify-center rounded-full border bg-card/95 text-muted-foreground shadow-sm backdrop-blur hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          title={t("Jump to latest")}
          aria-label={t("Jump to latest")}
          onClick={() => controller.current?.scrollToLatest()}
        >
          <ArrowDown className="size-4" />
        </button>
      )}
    </div>
  );
}
