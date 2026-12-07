import { Suspense } from "react";
import PlotCheckClient from "@/components/check/PlotCheckClient";

export default function PlotCheckPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-6xl px-4 py-6 text-sm text-ink-secondary sm:px-6">
          Loading plot checker...
        </div>
      }
    >
      <PlotCheckClient />
    </Suspense>
  );
}
