import { handleCopilotKitRequest } from "../runtime";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 800;

export const GET = handleCopilotKitRequest;
export const POST = handleCopilotKitRequest;
export const PATCH = handleCopilotKitRequest;
export const DELETE = handleCopilotKitRequest;
export const OPTIONS = handleCopilotKitRequest;
