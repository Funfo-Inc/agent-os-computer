import { authorizeClient, computerNotFound, loadClientComputer } from "@/lib/client-api/auth";
import { describeClientComputer } from "@/lib/client-api/computers";
import { clientApiFailure, clientApiJson } from "@/lib/client-api/errors";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type Params = { params: Promise<{ computer: string }> };

/** One agent computer this key may use (docs/client-api.md). */
export async function GET(request: Request, { params }: Params) {
  try {
    const authorized = await authorizeClient(request);
    if (!authorized.ok) return authorized.response;
    const computer = await loadClientComputer(authorized.admin, authorized.auth, (await params).computer);
    return computer ? clientApiJson(await describeClientComputer(authorized.admin, computer)) : computerNotFound();
  } catch (error) {
    return clientApiFailure("GET computer", error);
  }
}
