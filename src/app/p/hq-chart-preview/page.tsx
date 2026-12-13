import { notFound } from "next/navigation";

import { HqChartPreview } from "./preview";

export const metadata = { title: "HQ org chart preview" };

export default function Page() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <HqChartPreview />;
}
