import { notFound } from "next/navigation";

import { ProjectGraphPreview } from "./preview";

export const metadata = { title: "Project graph preview" };

export default function ProjectGraphPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <ProjectGraphPreview />;
}
