import type { Metadata } from "next";
import { BRAND } from "@/config/brand";
import { HomePageClient } from "@/components/site/HomePageClient";

export const metadata: Metadata = {
  title: BRAND.appName,
  description:
    "Check Sri Lankan rubber plots against 2020 forests and today's satellite maps, protect rainforest reserves, and prepare EU deforestation-free evidence.",
  openGraph: {
    title: BRAND.appName,
    description:
      "Check Sri Lankan rubber plots against 2020 forests and today's satellite maps, protect rainforest reserves, and prepare EU deforestation-free evidence.",
    type: "website",
  },
};

export default function HomePage() {
  return <HomePageClient />;
}
