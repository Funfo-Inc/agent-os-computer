"use client";

import * as React from "react";

import { shouldAskForModelFirst } from "@/components/chat/ask-for-model";
import { openLocalModelStep } from "@/components/onboarding/local/open-model-step";
import { useRuntimeSecretStatus } from "@/components/settings/use-runtime-secret-status";
import { isLocalEdition } from "@/lib/local-edition";

/**
 * For a composer's send: returns a function that, when the agent has no model
 * to answer with (`shouldAskForModelFirst`), opens the local edition's model
 * step and returns true. The caller then sends nothing, and the draft stays
 * where it is for after a model is connected.
 */
export function useAskForModelFirst(model: string | null | undefined): () => boolean {
  const { keys, ready } = useRuntimeSecretStatus();
  const ask = shouldAskForModelFirst({ local: isLocalEdition(), model, setKeys: keys, ready });
  return React.useCallback(() => {
    if (!ask) return false;
    openLocalModelStep();
    return true;
  }, [ask]);
}
