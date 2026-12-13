"use client";

import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { Tabs } from "@base-ui/react/tabs";
import { ChartNoAxesColumnIncreasing, Check, ChevronDown, Gauge, KeyRound, RotateCcw } from "lucide-react";
import * as React from "react";

import { CodingCliStatusPanel, useCodingCliVersion } from "@/components/chat/coding-cli-status-panel";
import { ModelIcon } from "@/components/icons/emblems";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import {
  CODING_CLI_API_KEY_AUTH,
  CODING_CLI_EFFORT_LABELS,
  codingCliEffortsFor,
  codingCliOptionsSet,
  codingCliOptionsStorageKey,
  codingCliPickerForAgent,
  parseCodingCliOptions,
  type CodingCliEffort,
  type CodingCliOptions,
  type CodingCliPicker,
} from "@/lib/models/coding-cli-options";
import { cn } from "@/lib/utils";

/**
 * The model and reasoning effort of the coding CLI an agent drives (Claude
 * Code Cody's `claude`, Codex Ada's `codex exec`) for the next message, and
 * for Claude Code the API key switch: on, that message's `claude` runs on the
 * agent computer's Anthropic API key from Settings → Providers instead of the
 * Claude plan (apps/mastra-runtime/src/claude-api-turn.ts).
 *
 * The choice is the PERSON's, per agent, remembered in the browser: it is
 * sent with each message and nothing about the agent changes. The agent
 * computer tells the agent to put it on the CLI commands it runs for that
 * message (apps/mastra-runtime/src/coding-cli-choice.ts). A field left on
 * "Default" sends nothing, so the CLI's own default applies. An agent that
 * drives no coding CLI has no picker (`picker` is null) and sends nothing.
 */
export function useCodingCliOptions(
  agent: { slug: string; tool_names?: readonly string[] | null } | null | undefined,
): {
  picker: CodingCliPicker | null;
  options: CodingCliOptions;
  setOptions: (next: CodingCliOptions) => void;
  /** The `codingCli` field of the chat request, or undefined when there is nothing to send. */
  requestRef: React.RefObject<CodingCliOptions | undefined>;
} {
  const workspaceSlug = useWorkspaceSlug();
  const tools = agent?.tool_names?.join(" ") ?? "";
  const picker = React.useMemo(() => codingCliPickerForAgent({ tool_names: tools.split(" ") }), [tools]);
  const storageKey = picker && agent ? codingCliOptionsStorageKey(workspaceSlug, agent.slug) : null;
  const [options, setStored] = React.useState<CodingCliOptions>({});

  // Browser storage is read after mount: the server render has no access to
  // it, and a private window may refuse it.
  React.useEffect(() => {
    if (!storageKey) {
      setStored({});
      return;
    }
    try {
      const raw = window.localStorage.getItem(storageKey);
      setStored(raw && picker ? parseCodingCliOptions(JSON.parse(raw), picker) : {});
    } catch {
      setStored({});
    }
  }, [picker, storageKey]);

  const setOptions = React.useCallback(
    (next: CodingCliOptions) => {
      setStored(next);
      if (!storageKey) return;
      try {
        if (codingCliOptionsSet(next)) window.localStorage.setItem(storageKey, JSON.stringify(next));
        else window.localStorage.removeItem(storageKey);
      } catch {
        // The choice still applies to this page.
      }
    },
    [storageKey],
  );

  // Send paths are long-lived callbacks; they read the current choice here
  // instead of being rebuilt on every change.
  const requestRef = React.useRef<CodingCliOptions | undefined>(undefined);
  React.useLayoutEffect(() => {
    requestRef.current = picker && codingCliOptionsSet(options) ? options : undefined;
  }, [options, picker]);

  return { picker, options, setOptions, requestRef };
}

const DEFAULT = "default";

export function CodingCliOptionsChip({
  agentSlug,
  picker,
  options,
  onChange,
  disabled,
}: {
  agentSlug: string;
  picker: CodingCliPicker;
  options: CodingCliOptions;
  onChange: (next: CodingCliOptions) => void;
  disabled?: boolean;
}) {
  const t = useT();
  const modelLabelId = React.useId();
  const effortLabelId = React.useId();
  const apiKeyLabelId = React.useId();
  const apiKeyHintId = React.useId();
  const apiKeyOn = picker.apiKey && options.auth === CODING_CLI_API_KEY_AUTH;
  // Nothing picked: the chip names the CLI, whose own default then applies.
  const modelLabel = picker.models.find((option) => option.id === options.model)?.label ?? picker.name;
  const compactModelLabel = options.model ? modelLabel.replace(/^Claude /, "") : modelLabel;
  const effortLabel = options.effort ? t(CODING_CLI_EFFORT_LABELS[options.effort]) : t("Default");
  const version = useCodingCliVersion(picker.cli, !disabled);
  const updateHint = version.available ? ` · ${t("Update available")}` : "";
  const apiKeyHint = apiKeyOn ? ` · ${t("API key")}` : "";
  const selectionLabel = `${t("Model and reasoning")}: ${modelLabel} · ${effortLabel}${apiKeyHint}${updateHint}`;
  const modelOptions = [
    { id: DEFAULT, label: t("{tool} default", { tool: picker.name }) },
    ...picker.models,
  ];
  // A picked model may take fewer levels than the CLI does (no Ultra on some).
  const efforts = codingCliEffortsFor(picker, options.model);
  const effortOptions = [DEFAULT, ...efforts] as const;

  return (
    <Popover>
      <PopoverTrigger
        render={
          <button
            type="button"
            disabled={disabled}
            aria-label={selectionLabel}
            title={selectionLabel}
            data-testid="coding-cli-options-chip"
            className="group inline-flex h-11 min-w-0 max-w-full items-center gap-1.5 rounded-lg px-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 data-popup-open:bg-muted data-popup-open:text-foreground @min-[480px]/composer:h-7 @min-[480px]/composer:px-2 [@media(pointer:coarse)]:h-11"
          >
            <span className="flex min-w-0 flex-col items-start gap-0.5 @min-[480px]/composer:hidden">
              <span className="max-w-full truncate font-medium text-foreground/80">{compactModelLabel}</span>
              <span className="text-[10px] leading-3">{effortLabel}</span>
            </span>
            <span className="hidden max-w-44 truncate font-medium text-foreground/80 @min-[480px]/composer:block">{modelLabel}</span>
            <span className="mx-0.5 hidden h-3 w-px shrink-0 bg-border @min-[480px]/composer:block" aria-hidden="true" />
            <Gauge className="hidden size-3 shrink-0 opacity-70 @min-[480px]/composer:block" aria-hidden="true" />
            <span className="hidden shrink-0 @min-[480px]/composer:block">{effortLabel}</span>
            {apiKeyOn && <KeyRound data-testid="coding-cli-api-key-on" className="size-3 shrink-0 text-foreground/80" aria-hidden="true" />}
            {version.available && <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-unread" />}
            <ChevronDown className="size-3 shrink-0 opacity-60 transition-transform motion-reduce:transition-none group-data-popup-open:rotate-180" aria-hidden="true" />
          </button>
        }
      />
      <PopoverContent
        // The chip sits by the send button, at the right end of the row.
        align="end"
        side="top"
        sideOffset={10}
        aria-label={t("Model and reasoning")}
        className="w-80 max-w-[calc(100vw-1.5rem)] max-h-(--available-height) overflow-y-auto rounded-2xl p-0 shadow-xl shadow-black/10"
      >
        <Tabs.Root defaultValue="model">
          <div className="flex items-center justify-between gap-2 px-2.5 pb-1 pt-2">
            <Tabs.List aria-label={picker.name} activateOnFocus className="flex min-w-0 items-center gap-1">
              {([
                { value: "model", label: "Model", icon: ModelIcon, hint: "" },
                { value: "status", label: "Usage and version", icon: ChartNoAxesColumnIncreasing, hint: updateHint },
              ] as const).map(({ value, label, icon: Icon, hint }) => (
                <Tabs.Tab
                  key={value}
                  value={value}
                  id={value === "model" ? modelLabelId : undefined}
                  aria-label={t(label) + hint}
                  title={t(label) + hint}
                  className={cn(
                    "group/tab relative inline-flex h-7 min-w-8 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-active:bg-sidebar-accent/70 data-active:text-foreground [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:min-w-11",
                    hint && "data-active:pr-5",
                  )}
                >
                  <Icon aria-hidden="true" className="size-4 shrink-0" />
                  <span className="hidden truncate group-data-active/tab:block">{t(label)}</span>
                  {hint && <span aria-hidden="true" className="absolute top-1 right-1 size-1.5 rounded-full bg-unread" />}
                </Tabs.Tab>
              ))}
            </Tabs.List>
            <span className="shrink-0 text-[10px] font-medium text-muted-foreground">{picker.name}</span>
          </div>
          <Tabs.Panel value="model" className="outline-none">
            <div className="p-2">
              <RadioGroup
                aria-labelledby={modelLabelId}
                disabled={disabled}
                value={options.model ?? DEFAULT}
                onValueChange={(value: string) => {
                  const next = { ...options };
                  if (value === DEFAULT) delete next.model;
                  else next.model = value;
                  // A level the newly picked model doesn't take goes back to Default.
                  if (next.effort && !codingCliEffortsFor(picker, next.model).includes(next.effort)) delete next.effort;
                  onChange(next);
                }}
                className="flex flex-col gap-0.5"
              >
                {modelOptions.map((option) => (
                  <Radio.Root
                    key={option.id}
                    value={option.id}
                    nativeButton
                    render={<button type="button" />}
                    className="flex min-h-9 w-full cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 text-left text-sm outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring/50 data-checked:bg-accent data-checked:font-medium data-checked:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50 max-sm:min-h-11 [@media(pointer:coarse)]:min-h-11"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{option.label}</span>
                      {option.id === DEFAULT ? (
                        <span className="mt-0.5 block truncate text-xs font-normal text-muted-foreground">
                          {t("The model {tool} picks by itself", { tool: picker.name })}
                        </span>
                      ) : null}
                    </span>
                    <Radio.Indicator className="flex size-5 shrink-0 items-center justify-center">
                      <Check className="size-3.5" aria-hidden="true" />
                    </Radio.Indicator>
                  </Radio.Root>
                ))}
              </RadioGroup>
            </div>
            <div className="border-t px-3.5 pb-3.5 pt-3">
              <div className="mb-2.5 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <Gauge className="size-3.5" aria-hidden="true" />
                <span id={effortLabelId}>{t("Reasoning effort")}</span>
              </div>
              <RadioGroup
                aria-labelledby={effortLabelId}
                disabled={disabled}
                value={options.effort ?? DEFAULT}
                onValueChange={(value: CodingCliEffort | typeof DEFAULT) => {
                  const next = { ...options };
                  if (value === DEFAULT) delete next.effort;
                  else next.effort = value;
                  onChange(next);
                }}
                className="grid grid-cols-3 gap-1 rounded-xl bg-muted/60 p-1"
              >
                {effortOptions.map((effort, index) => (
                  <Radio.Root
                    key={effort}
                    value={effort}
                    nativeButton
                    render={<button type="button" />}
                    className={cn(
                      "flex min-h-9 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-lg px-1 py-2 text-xs text-muted-foreground outline-none transition-colors hover:bg-background/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 data-checked:bg-background data-checked:font-medium data-checked:text-foreground data-checked:shadow-sm data-checked:ring-1 data-checked:ring-border/60 data-disabled:pointer-events-none data-disabled:opacity-50 max-sm:min-h-11 [@media(pointer:coarse)]:min-h-11",
                      // Seven choices (Codex with Ultra): Default takes a row of its own, the levels fill two rows of three.
                      effort === DEFAULT && effortOptions.length % 3 === 1 && "col-span-3",
                    )}
                  >
                    {effort === DEFAULT ? (
                      <RotateCcw className="size-3 shrink-0" aria-hidden="true" />
                    ) : (
                      <span className="flex h-3 shrink-0 items-end gap-px" aria-hidden="true">
                        {efforts.map((level, bar) => (
                          <span
                            key={level}
                            className={cn("w-0.5 rounded-full bg-current", bar < index ? "opacity-70" : "opacity-15")}
                            style={{ height: `${4 + bar * 2}px` }}
                          />
                        ))}
                      </span>
                    )}
                    <span>{effort === DEFAULT ? t("Default") : t(CODING_CLI_EFFORT_LABELS[effort])}</span>
                  </Radio.Root>
                ))}
              </RadioGroup>
              <p className="mt-2.5 text-[11px] leading-relaxed text-muted-foreground">
                {t("Applies to the {tool} commands this agent runs for your messages.", { tool: picker.name })}
              </p>
            </div>
            {picker.apiKey && (
              <div className="border-t px-3.5 pb-3.5 pt-3">
                <div className="flex items-center gap-3">
                  <KeyRound className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span id={apiKeyLabelId} className="min-w-0 flex-1 text-sm font-medium">
                    {t("API key")}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={apiKeyOn}
                    aria-labelledby={apiKeyLabelId}
                    aria-describedby={apiKeyHintId}
                    disabled={disabled}
                    data-testid="coding-cli-api-key-switch"
                    onClick={() => {
                      const next = { ...options };
                      if (apiKeyOn) delete next.auth;
                      else next.auth = CODING_CLI_API_KEY_AUTH;
                      onChange(next);
                    }}
                    className={cn(
                      "flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-50 [@media(pointer:coarse)]:my-3",
                      apiKeyOn ? "agent-os-switch-checked" : "bg-muted-foreground/30",
                    )}
                  >
                    <span
                      className={cn(
                        "size-4 rounded-full shadow-sm transition-transform motion-reduce:transition-none",
                        apiKeyOn ? "translate-x-4 bg-white" : "bg-background",
                      )}
                    />
                  </button>
                </div>
                <p id={apiKeyHintId} className="mt-1.5 pl-6.5 text-[11px] leading-relaxed text-muted-foreground">
                  {apiKeyOn
                    ? t("Runs on the Anthropic API key in Settings → Providers, billed to that key.")
                    : t("Off: runs on the Claude plan connected on this agent's Claude Code card.")}
                </p>
              </div>
            )}
          </Tabs.Panel>
          <Tabs.Panel value="status" className="outline-none">
            <CodingCliStatusPanel agentSlug={agentSlug} picker={picker} version={version} />
          </Tabs.Panel>
        </Tabs.Root>
      </PopoverContent>
    </Popover>
  );
}
