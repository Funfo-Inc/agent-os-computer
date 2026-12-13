import { notFound } from "next/navigation";
import { DispatchPreview } from "./preview";

export const metadata = { title: "Agent hand-off preview" };
export default function DispatchPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <DispatchPreview />;
}
