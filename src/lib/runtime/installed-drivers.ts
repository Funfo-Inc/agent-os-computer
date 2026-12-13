import "server-only";

import type { RuntimeDriver } from "@/lib/runtime/driver";
import { localDriver } from "@/lib/runtime/local-driver";
import type { RuntimeProvider } from "@/lib/runtime/types";

/**
 * The places an agent computer can run in this build: the computer the app
 * runs next to. A hosting provider is added by writing a driver
 * (`src/lib/runtime/driver.ts`) and listing it here.
 */
export const INSTALLED_RUNTIME_DRIVERS: readonly RuntimeDriver[] = [localDriver];

/** Where a row with no provider routes. */
export const DEFAULT_RUNTIME_PROVIDER: RuntimeProvider = "local";
