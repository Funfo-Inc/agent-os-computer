import { notFound } from "next/navigation";

import { GoogleCardPreview } from "./preview";

export const metadata = { title: "Google card preview" };

export default function GoogleCardPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <GoogleCardPreview />;
}
