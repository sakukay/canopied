import type { Metadata } from "next";
import { HowItWorksPageClient } from "@/components/site/HowItWorksPageClient";
import { BRAND } from "@/config/brand";

export const metadata: Metadata = {
  title: `How it works | ${BRAND.appName}`,
  description:
    "See how Sri Lankan rubber plots are checked against 2020 forest maps, protected forest reserves, and EU deforestation rules.",
  openGraph: {
    title: `How it works | ${BRAND.appName}`,
    description:
      "See how Sri Lankan rubber plots are checked against 2020 forest maps, protected forest reserves, and EU deforestation rules.",
    type: "website",
  },
};

export default function HowItWorksPage() {
  return <HowItWorksPageClient />;
}
