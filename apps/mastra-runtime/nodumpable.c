/*
 * Agent OS runtime hardening shim.
 *
 * Marks the loading process non-dumpable (PR_SET_DUMPABLE = 0). The kernel then
 * reassigns its /proc/<pid>/{environ,mem,maps,...} to root:root, so a process
 * running as the SAME uid but without CAP_SYS_PTRACE can no longer read them.
 *
 * Why: the runtime container runs the agent's `execute_command` as the same
 * `mastra` uid as the Node server (Mastra LocalSandbox, isolation: none — and
 * bwrap is not available on the cloud host). Without this, a prompt-injected
 * shell command can read the server's /proc/<pid>/environ and lift
 * FUNFO_GATEWAY_SECRET (the key that decrypts the runtime secrets store) plus
 * any other initial-env secrets. See docs/runtime-sandbox-security.md.
 *
 * Delivered via LD_PRELOAD rather than a wrapper exec because PR_SET_DUMPABLE is
 * reset to 1 by execve(2); the constructor below runs AFTER execve, inside the
 * Node process's own address space, so the flag sticks. The agent sandbox builds
 * a filtered env (no LD_PRELOAD), so agent commands never load this shim — only
 * the server process (and its full-env children) do, which is exactly the goal.
 */
#define _GNU_SOURCE
#include <sys/prctl.h>

__attribute__((constructor))
static void agent_os_set_nondumpable(void) {
  /* Best-effort: PR_SET_DUMPABLE=0 is always permitted for the calling process
   * on Linux, but never abort process startup if it somehow fails. */
  (void) prctl(PR_SET_DUMPABLE, 0, 0, 0, 0);
}
