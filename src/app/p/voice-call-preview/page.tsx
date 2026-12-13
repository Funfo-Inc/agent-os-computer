import { notFound } from "next/navigation";
import { VoiceCallPreview } from "./preview";

export const metadata = { title: "Voice call preview" };

export default function VoiceCallPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <VoiceCallPreview />;
}
