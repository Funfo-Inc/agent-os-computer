import { addClientAgent, type AddAgentRefusal } from "@/lib/client-api/agents";
import { authorizeClient, computerNotFound, computerNotReady, isReadyComputer, loadClientComputer } from "@/lib/client-api/auth";
import { listClientAgents } from "@/lib/client-api/conversations";
import { clientApiError, clientApiFailure, clientApiJson, type ClientApiErrorCode } from "@/lib/client-api/errors";
import { CLIENT_REQUEST_MAX_BYTES, parseAddAgent } from "@/lib/client-api/request";
import { clientSpecialistTemplate } from "@/lib/client-api/specialists";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
// Adding an agent wakes a sleeping agent computer first, and a specialist with
// a command-line tool installs it, which takes minutes on a cold one (as the
// web app's own install route).
export const maxDuration = 800;

type Params = { params: Promise<{ computer: string }> };

/**
 * The agents a conversation on this agent computer may mention: the ones its
 * owner shares with everyone there (docs/client-api.md).
 */
export async function GET(request: Request, { params }: Params) {
  try {
    const authorized = await authorizeClient(request);
    if (!authorized.ok) return authorized.response;
    const computer = await loadClientComputer(authorized.admin, authorized.auth, (await params).computer);
    if (!computer) return computerNotFound();
    if (!isReadyComputer(computer)) return computerNotReady();
    return clientApiJson({ agents: await listClientAgents(authorized.admin, computer.tenantId) });
  } catch (error) {
    return clientApiFailure("GET agents", error);
  }
}

const REFUSALS: Record<AddAgentRefusal, ClientApiErrorCode> = {
  not_shared: "agent_not_shared",
  taken: "agent_id_taken",
  update_required: "computer_update_required",
  model_key: "model_key_missing",
  install_in_progress: "agent_install_in_progress",
};

/**
 * Add a pre-built agent to this agent computer, shared with everyone there
 * (docs/client-api.md). 201 with the agent when this call made it, 200 with
 * the agent already there when the agent computer had it. The request stays
 * open while the work is done, so a client that gives up waiting sends it
 * again: it gets 409 `agent_install_in_progress` while the first is still
 * running, and the agent once it is done.
 */
export async function POST(request: Request, { params }: Params) {
  try {
    const authorized = await authorizeClient(request);
    if (!authorized.ok) return authorized.response;
    const { admin, auth } = authorized;
    const computer = await loadClientComputer(admin, auth, (await params).computer);
    if (!computer) return computerNotFound();
    if (!isReadyComputer(computer)) return computerNotReady();

    const raw = await request.text();
    if (Buffer.byteLength(raw, "utf8") > CLIENT_REQUEST_MAX_BYTES) {
      return clientApiError(413, "too_large", `The request is larger than ${CLIENT_REQUEST_MAX_BYTES} bytes.`);
    }
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return clientApiError(400, "invalid_request", "The request body must be JSON.");
    }
    const parsed = parseAddAgent(json);
    if (!parsed.ok) return clientApiError(parsed.status, parsed.code, parsed.message);
    const template = clientSpecialistTemplate(parsed.specialist);
    if (!template) {
      return clientApiError(404, "specialist_not_found", "No pre-built agent has that id. GET /v1/specialists lists them.");
    }

    const result = await addClientAgent(admin, { tenantId: computer.tenantId, computerLocale: computer.locale, template });
    if (!result.ok) return clientApiError(409, REFUSALS[result.reason], result.message);
    return clientApiJson(result.agent, result.created ? 201 : 200);
  } catch (error) {
    return clientApiFailure("POST agent", error);
  }
}
