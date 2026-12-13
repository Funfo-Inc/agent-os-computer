import { notFound } from "next/navigation";

import { MemberOnboardingPreview } from "./preview";

export const metadata = {
  title: "Member onboarding preview",
  robots: { index: false, follow: false },
};

export default function MemberOnboardingPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <MemberOnboardingPreview />;
}
