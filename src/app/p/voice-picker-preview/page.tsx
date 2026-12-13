import { notFound } from "next/navigation";

import { VoicePickerPreview } from "./preview";

export const metadata = { title: "Voice picker preview" };

export default function VoicePickerPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <VoicePickerPreview />;
}
