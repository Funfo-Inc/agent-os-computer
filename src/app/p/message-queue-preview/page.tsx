import { notFound } from "next/navigation";

import { MessageQueuePreview } from "./preview";

export const metadata = { title: "Message queue preview" };

export default function MessageQueuePreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <MessageQueuePreview />;
}
