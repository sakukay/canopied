import type { Metadata } from "next";
import ForestWatchClient from "@/components/watch/ForestWatchClient";
import { BRAND } from "@/config/brand";

export const metadata: Metadata = {
  title: `Forest Watch | ${BRAND.appName}`,
  description:
    "Screen supplier plots against 2020 forests and Sri Lankan protected reserves, check RRISL annual rubber volume limits, and sign off EU TRACES exports.",
  openGraph: {
    title: `Forest Watch | ${BRAND.appName}`,
    description:
      "Screen supplier plots against 2020 forests and Sri Lankan protected reserves, check RRISL annual rubber volume limits, and sign off EU TRACES exports.",
    type: "website",
  },
};

export default function ForestWatchPage() {
  return <ForestWatchClient />;
}
