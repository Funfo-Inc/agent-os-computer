import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { publicFileById, publicFilePublisherName } from "@/lib/api/public-files";
import { servesPublicFileKind } from "@/lib/api/share-origin";
import { PublicFileView } from "@/components/workspace-preview/public-file-view";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const metadata = { title: "Shared file · Agent OS", robots: { index: false, follow: false } };

export default async function PublicFilePage({ params }: { params: Promise<{ publicId: string }> }) {
  const { publicId } = await params;
  const file = await publicFileById(publicId);
  // Free shares only on the share domain, members' only on ours (share-origin.ts).
  if (!file || !servesPublicFileKind(file.kind, (await headers()).get("host"))) notFound();
  const publisherName = await publicFilePublisherName(file);
  return <PublicFileView publicId={publicId} name={file.filename} size={file.size_bytes} contentType={file.mime_type} updatedAt={file.updated_at} publisherName={publisherName} kind={file.kind} />;
}
