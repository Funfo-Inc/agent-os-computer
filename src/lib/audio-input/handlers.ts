import {
  AUDIO_INPUT_MAX_BYTES, AudioInputTooLargeError, audioInputMimeType, readAudioInput,
} from "./protocol";

type Context = { userId: string; role: string; isEmbedViewer: boolean; tenantId: string };
type Dependencies = {
  authorize: () => Promise<Context | Response>;
  request: (tenantId: string, path: string, init?: RequestInit) => Promise<Response>;
};
const json = (body: unknown, status = 200) => Response.json(body, {
  status, headers: { "Cache-Control": "no-store" },
});
const error = (code: string, status: number) => json({ code }, status);

/** Auth and role checks precede every request to the tenant's paid API. */
export function audioInputHandlers(deps: Dependencies) {
  async function handle(request: Request, operation: "read" | "save" | "transcribe") {
    const ctx = await deps.authorize();
    if (ctx instanceof Response) return ctx;
    if (ctx.isEmbedViewer) return error("forbidden", 403);
    const canManage = ctx.role === "owner" || ctx.role === "admin";
    if (operation === "save" && !canManage) return error("forbidden", 403);
    let init: RequestInit = { signal: request.signal };
    if (operation === "save") {
      const body = await request.json().catch(() => null);
      if (!body || typeof body.enabled !== "boolean") return error("invalid_setting", 400);
      init = { ...init, method: "PUT", body: JSON.stringify({ enabled: body.enabled }) };
    } else if (operation === "transcribe") {
      const mimeType = audioInputMimeType(request.headers.get("content-type") ?? "");
      if (!mimeType) return error("invalid_audio", 415);
      if (Number(request.headers.get("content-length")) > AUDIO_INPUT_MAX_BYTES) return error("too_large", 413);
      try {
        const bytes = await readAudioInput(request);
        if (!bytes.length) return error("empty", 400);
        init = { ...init, method: "POST", headers: {
          "Content-Type": mimeType,
          "X-Audio-Input-User-Id": ctx.userId,
        }, body: bytes };
      } catch (e) {
        return e instanceof AudioInputTooLargeError ? error("too_large", 413) : error("invalid_audio", 400);
      }
    }
    try {
      const response = await deps.request(ctx.tenantId,
        operation === "transcribe" ? "/admin/audio-input/transcriptions" : "/admin/audio-input", init);
      if (response.status === 404) {
        await response.body?.cancel();
        return operation === "read"
          ? json({ enabled: false, hasKey: false, supported: false, canManage })
          : error("upgrade", 409);
      }
      const body = await response.json().catch(() => null);
      if (!response.ok) return error(body?.code ?? "unavailable", response.status);
      if (operation === "transcribe") {
        if (typeof body?.text !== "string" || !body.text.trim()) return error("empty", 422);
        return json({ text: body.text });
      }
      return json({ enabled: body?.enabled === true, hasKey: body?.hasKey === true,
        supported: body?.supported === true, canManage });
    } catch {
      return error("unavailable", 503);
    }
  }
  return {
    GET: (request: Request) => handle(request, "read"),
    PUT: (request: Request) => handle(request, "save"),
    POST: (request: Request) => handle(request, "transcribe"),
  };
}
