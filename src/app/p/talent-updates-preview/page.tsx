import { notFound } from "next/navigation";

import { TalentUpdatesPreview } from "./preview";

export const metadata = { title: "Talent updates preview" };

export default function TalentUpdatesPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <TalentUpdatesPreview />;
}
