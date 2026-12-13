import "server-only";

import type { RuntimeDriver, RuntimeSizeDefaults } from "@/lib/runtime/driver";
import { DEFAULT_RUNTIME_PROVIDER, INSTALLED_RUNTIME_DRIVERS } from "@/lib/runtime/installed-drivers";
import type { RuntimeProvider } from "@/lib/runtime/types";

/** The driver for `provider`, or null when this build has none (a retired provider). */
export function runtimeDriverFor(provider: RuntimeProvider): RuntimeDriver | null {
  return INSTALLED_RUNTIME_DRIVERS.find((driver) => driver.provider === provider) ?? null;
}

export function defaultRuntimeProvider(): RuntimeProvider {
  return DEFAULT_RUNTIME_PROVIDER;
}

/** The driver that creates new cloud agent computers. Throws when this build has none. */
export function provisioningDriver(): RuntimeDriver & { create: NonNullable<RuntimeDriver["create"]> } {
  const driver = runtimeDriverFor(DEFAULT_RUNTIME_PROVIDER);
  if (!driver?.create) {
    throw new Error(`This build cannot create a ${DEFAULT_RUNTIME_PROVIDER} agent computer.`);
  }
  return driver as RuntimeDriver & { create: NonNullable<RuntimeDriver["create"]> };
}

/** Did any installed provider refuse a call because its request budget is spent? */
export function anyRuntimeProviderBusy(err: unknown): boolean {
  return INSTALLED_RUNTIME_DRIVERS.some((driver) => driver.isBusy?.(err) === true);
}

/**
 * Something a route offers or refuses by where the agent computer runs:
 *
 *   - `sleep`: it can be put to sleep when idle (the idle sweep, scheduled
 *     sleep, the "asleep" state).
 *   - `update`: it can be moved to another image from here (the update button,
 *     automatic updates, the fleet rollout).
 *   - `restart`: it can be restarted from here.
 *   - `resize`: its compute plan and volume can be changed from here.
 *   - `exec`: it can run a command (tool installs).
 */
export type RuntimeAbility = "sleep" | "update" | "restart" | "resize" | "exec";

function driverCan(driver: RuntimeDriver, ability: RuntimeAbility): boolean {
  switch (ability) {
    case "sleep":
      return driver.canSleep;
    case "update":
      return driver.redeployToImage !== undefined;
    case "restart":
      return driver.restart !== undefined;
    case "resize":
      return driver.size !== undefined;
    case "exec":
      return driver.exec !== undefined;
  }
}

/**
 * Can an agent computer of `provider` do this? False for a provider this build
 * has no driver for (a retired one), so a route asks this instead of naming a
 * provider.
 */
export function runtimeProviderCan(provider: RuntimeProvider | null | undefined, ability: RuntimeAbility): boolean {
  if (!provider) return false;
  const driver = runtimeDriverFor(provider);
  return driver !== null && driverCan(driver, ability);
}

/**
 * Every provider in this build that can do this, for a query that picks rows by
 * `workspace_runtimes.runtime_provider`. May be empty: a query filtered by an
 * empty list matches nothing, which is the right answer then.
 */
export function runtimeProvidersThatCan(ability: RuntimeAbility): RuntimeProvider[] {
  return INSTALLED_RUNTIME_DRIVERS.filter((driver) => driverCan(driver, ability)).map((driver) => driver.provider);
}

/**
 * Minutes of no activity before an agent computer that can sleep is put to
 * sleep; 0 = never. One number for the build: when more than one installed
 * provider sleeps, the longest wait wins, so none sleeps sooner than its own
 * setting.
 */
export function runtimeIdleMinutesSetting(): number {
  let minutes = 0;
  for (const driver of INSTALLED_RUNTIME_DRIVERS) {
    if (driver.canSleep) minutes = Math.max(minutes, driver.idleMinutes?.() ?? 0);
  }
  return minutes;
}

/**
 * The plans and volume a new agent computer gets from the provider that
 * creates them, or null when it has no sizes (or this build creates none).
 */
export function runtimeSizeDefaults(): RuntimeSizeDefaults | null {
  return runtimeDriverFor(DEFAULT_RUNTIME_PROVIDER)?.size?.defaults() ?? null;
}
