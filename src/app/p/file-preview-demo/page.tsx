import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { notFound } from "next/navigation";
import { FilePreviewDemo } from "./preview";

export const metadata = { title: "File preview design · Agent OS", robots: { index: false, follow: false } };
export default async function FilePreviewDemoPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  const html = await readFile(join(process.cwd(), "apps/mastra-runtime/default-skills/html-design/assets/analytical-report.html"), "utf8");
  return <FilePreviewDemo html={html} />;
}
