/**
 * CopilotKit's server package reports usage to its makers (one event in
 * twenty, through Scarf and Segment) unless it is told not to. It reads that
 * switch once, while the package itself is being imported, so this module must
 * be imported before `@copilotkit/runtime` (see the first line of
 * `./runtime.ts`).
 *
 * Agent OS turns it off everywhere: in Agent OS Cloud, on a person's Mac, and
 * in any install of the open-source edition. Someone who runs their own
 * install and wants to report can set COPILOTKIT_TELEMETRY_DISABLED=false.
 */
if (!process.env.COPILOTKIT_TELEMETRY_DISABLED) {
  process.env.COPILOTKIT_TELEMETRY_DISABLED = "true";
}

export {};
