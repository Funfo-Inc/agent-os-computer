import { notFound } from "next/navigation";
import { ChatStreamPreview } from "./preview";

export const metadata = { title: "Chat stream preview", robots: { index: false, follow: false } };

export default async function ChatStreamPreviewPage({ searchParams }: {
  searchParams: Promise<{ queue?: string }>;
}) {
  if (process.env.NODE_ENV !== "development") notFound();
  const { queue } = await searchParams;
  return <ChatStreamPreview queue={queue === "capacity" || queue === "thread" ? queue : undefined} />;
}
