import type { loadEnv } from "./config.js";

export async function callAgentOsApi(
  url: string,
  bearer: string,
  body: Record<string, unknown>,
  options?: { timeoutMs?: number },
): Promise<Response> {
  return fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${bearer}`,
      "X-Mastra-Auth": bearer,
    },
    body: JSON.stringify(body),
    ...(options?.timeoutMs ? { signal: AbortSignal.timeout(options.timeoutMs) } : {}),
  });
}

export async function callRuntimeAdmin(
  env: ReturnType<typeof loadEnv>,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  body?: Record<string, unknown>,
): Promise<Response> {
  return fetch(`http://127.0.0.1:${env.port}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${env.gatewaySecret}`,
      "X-Mastra-Auth": env.gatewaySecret,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
