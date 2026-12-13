import { notFound } from "next/navigation";

import { ComputerMenuPreview } from "./preview";

export const metadata = {
  title: "Computer menu · Agent OS",
  robots: { index: false, follow: false },
};

export default function ComputerMenuPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <ComputerMenuPreview />;
}
