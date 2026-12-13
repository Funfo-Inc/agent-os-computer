import { notFound } from "next/navigation";
import { ThreadFilesPreview } from "./preview";

export const metadata = {
  title: "Chat files · Agent OS",
  robots: { index: false, follow: false },
};
export default function ThreadFilesPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <ThreadFilesPreview />;
}
