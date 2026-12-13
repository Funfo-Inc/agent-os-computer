import { notFound } from "next/navigation";

import { AudioCardPreview } from "./preview";

export const metadata = { title: "Audio card preview", robots: { index: false, follow: false } };

export default function AudioCardPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <AudioCardPreview />;
}
