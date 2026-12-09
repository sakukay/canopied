import type { Metadata } from "next";
import { AccuracyPageClient } from "@/components/site/AccuracyPageClient";
import { BRAND } from "@/config/brand";

export const metadata: Metadata = {
  title: `Accuracy and ${BRAND.assistantName} | ${BRAND.appName}`,
  description: `How fixed rules decide every plot result, how ${BRAND.assistantName} explains outcomes, and live 50-plot Sri Lankan benchmark results.`,
  openGraph: {
    title: `Accuracy and ${BRAND.assistantName} | ${BRAND.appName}`,
    description: `How fixed rules decide every plot result, how ${BRAND.assistantName} explains outcomes, and live 50-plot Sri Lankan benchmark results.`,
    type: "website",
  },
};

export default function AccuracyPage() {
  return <AccuracyPageClient />;
}
