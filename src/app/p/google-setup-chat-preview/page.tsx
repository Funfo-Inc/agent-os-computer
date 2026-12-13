import { notFound } from "next/navigation";

import { GoogleSetupChatPreview } from "./preview";

export const metadata = { title: "Google Workspace setup in chat preview" };

export default function GoogleSetupChatPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <GoogleSetupChatPreview />;
}
