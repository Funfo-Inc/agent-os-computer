import { createHash } from "node:crypto";
import { notFound } from "next/navigation";
import { ChatVisualsPreview } from "./preview";
import { chatVisualFixtures } from "./fixtures";

export const metadata = { title: "Chat visuals preview", robots: { index: false, follow: false } };

export default async function ChatVisualsPreviewPage({ searchParams }: {
  searchParams: Promise<{ view?: string }>;
}) {
  if (process.env.NODE_ENV !== "development") notFound();
  const fixtures = chatVisualFixtures().map((fixture) => ({
    ...fixture, sha256: createHash("sha256").update(fixture.content).digest("hex"),
  }));
  return <ChatVisualsPreview fixtures={fixtures} fileExample={(await searchParams).view === "file"} />;
}
