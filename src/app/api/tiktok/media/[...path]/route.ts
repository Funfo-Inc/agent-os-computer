import { readObjectResponse } from "@/lib/r2/client";
import { serveTiktokTransfer } from "@/lib/tiktok/transfer";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

async function serve(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  return serveTiktokTransfer(request, (await params).path, readObjectResponse);
}
export { serve as HEAD, serve as GET };
