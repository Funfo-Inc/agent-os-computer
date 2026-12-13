import { notFound } from "next/navigation";
import { AgentFilesPreview } from "./preview";

export const metadata = {
  title: "Files design · Agent OS",
  robots: { index: false, follow: false },
};
export default function AgentFilesPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <AgentFilesPreview />;
}
