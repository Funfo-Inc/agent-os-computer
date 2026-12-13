import { notFound } from "next/navigation";
import { AgentBootPreview } from "./preview";

export const metadata = { title: "Agent computer startup preview" };

export default function AgentBootPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <AgentBootPreview />;
}
