import { notFound } from "next/navigation";

import { ProjectCardsPreview } from "./preview";

export const metadata = { title: "Project cards preview" };

export default function ProjectCardsPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <ProjectCardsPreview />;
}
