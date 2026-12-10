import type { Metadata } from "next";
import { PrivacyPageClient } from "@/components/site/PrivacyPageClient";
import { BRAND } from "@/config/brand";

export const metadata: Metadata = {
  title: `Privacy notice | ${BRAND.appName}`,
  description:
    "Plain-language privacy notice under Sri Lanka's Personal Data Protection Act (No. 9 of 2022) covering RAM-only deed photos, NIC masking, and workspace isolation.",
  openGraph: {
    title: `Privacy notice | ${BRAND.appName}`,
    description:
      "Plain-language privacy notice under Sri Lanka's Personal Data Protection Act (No. 9 of 2022) covering RAM-only deed photos, NIC masking, and workspace isolation.",
    type: "website",
  },
};

export default function PrivacyPage() {
  return <PrivacyPageClient />;
}
