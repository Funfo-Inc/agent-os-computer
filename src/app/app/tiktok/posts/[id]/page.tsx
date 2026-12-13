import { notFound, redirect } from "next/navigation";
import { loadTiktokPostForm } from "@/lib/tiktok/post-forms";
import { tiktokPostArgs } from "@/lib/tiktok/post-settings";
import { TiktokPostingPage } from "@/components/chat/tiktok-posting-page";
export const dynamic = "force-dynamic";
export const metadata = { title: "TikTok · Agent OS", robots: { index: false, follow: false } };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const loaded = await loadTiktokPostForm(id);
  if (!loaded.ok) {
    if (loaded.status === 401) redirect(`/login?next=${encodeURIComponent(`/app/tiktok/posts/${id}`)}`);
    notFound();
  }
  const args = tiktokPostArgs(loaded.form.input);
  if (!args) notFound();
  return <TiktokPostingPage id={id} args={args} initialStatus={loaded.form.status} />;
}
