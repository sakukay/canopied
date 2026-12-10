import type { Metadata } from "next";
import { Suspense } from "react";
import { BRAND } from "@/config/brand";
import PlotCheckClient from "@/components/check/PlotCheckClient";

export const metadata: Metadata = {
  title: `Plot Check | ${BRAND.appName}`,
  description:
    "Check a Sri Lankan rubber plot for EUDR deforestation-free compliance in three steps.",
  openGraph: {
    title: `Plot Check | ${BRAND.appName}`,
    description:
      "Check a Sri Lankan rubber plot for EUDR deforestation-free compliance in three steps.",
    type: "website",
  },
};

export default function PlotCheckPage() {
  return (
    <Suspense
      fallback={
        <div className="stage" aria-label="Loading plot check">
          <div className="h-full w-full bg-[#132219]" />
        </div>
      }
    >
      <PlotCheckClient />
    </Suspense>
  );
}
