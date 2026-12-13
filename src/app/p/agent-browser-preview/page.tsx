import { notFound } from "next/navigation";

import { AgentBrowserPreview } from "./preview";

export const metadata = {
  title: "Agent browser · Agent OS",
  robots: { index: false, follow: false },
};

export default function AgentBrowserPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <AgentBrowserPreview />;
}
