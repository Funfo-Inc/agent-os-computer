import { notFound } from "next/navigation";

import { LocalUpdatePreview } from "./preview";

export const metadata = {
  title: "Mac app updates · Agent OS",
  robots: { index: false, follow: false },
};

export default function LocalUpdatePreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <LocalUpdatePreview />;
}
