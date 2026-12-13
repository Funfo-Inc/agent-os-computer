import { notFound } from "next/navigation";
import { AttachmentComposerPreview } from "./preview";

export const metadata = { title: "Attachment composer preview" };
export default function AttachmentComposerPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <AttachmentComposerPreview />;
}
