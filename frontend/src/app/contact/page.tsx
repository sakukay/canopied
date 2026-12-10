import type { Metadata } from "next";
import { ContactPageClient } from "@/components/site/ContactPageClient";
import { BRAND } from "@/config/brand";

export const metadata: Metadata = {
  title: `Contact us | ${BRAND.appName}`,
  description:
    "Reach our support team in English, Sinhala, or Tamil for plot check help or Forest Watch organisation enquiries.",
  openGraph: {
    title: `Contact us | ${BRAND.appName}`,
    description:
      "Reach our support team in English, Sinhala, or Tamil for plot check help or Forest Watch organisation enquiries.",
    type: "website",
  },
};

export default function ContactPage() {
  return <ContactPageClient />;
}
