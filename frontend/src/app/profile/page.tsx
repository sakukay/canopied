import type { Metadata } from "next";
import { ProfilePageClient } from "@/components/site/ProfilePageClient";
import { BRAND } from "@/config/brand";

export const metadata: Metadata = {
  title: `Profile and organisation | ${BRAND.appName}`,
  description:
    "Manage your organisation workspace profile, view group and annual ledger counts, or reset your password.",
  openGraph: {
    title: `Profile and organisation | ${BRAND.appName}`,
    description:
      "Manage your organisation workspace profile, view group and annual ledger counts, or reset your password.",
    type: "website",
  },
};

export default function ProfilePage() {
  return <ProfilePageClient />;
}
