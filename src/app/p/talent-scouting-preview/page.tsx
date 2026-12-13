import { notFound } from "next/navigation";

import { TalentScoutingPreview } from "./preview";

export const metadata = { title: "Talent scouting preview" };

export default function TalentScoutingPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <TalentScoutingPreview />;
}
