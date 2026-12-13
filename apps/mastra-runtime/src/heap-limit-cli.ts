// Run by the image's entrypoint before it starts the server: prints the
// `--max-old-space-size` value in MiB, or nothing to keep Node's default
// (heap-limit.ts). Must stay free of the server's imports: it runs on every
// start and restart, and it has to answer in a few tens of milliseconds.

import { getHeapStatistics } from "node:v8";

import { effectiveMemoryBytes } from "./box-memory.js";
import { heapLimitMiB } from "./heap-limit.js";

const mib = heapLimitMiB({
  memBytes: effectiveMemoryBytes(),
  defaultLimitBytes: getHeapStatistics().heap_size_limit,
  env: process.env,
});
if (mib != null) process.stdout.write(`${mib}\n`);
