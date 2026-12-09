import type { Metadata } from "next";
import { NotFoundClient } from "@/components/site/NotFoundClient";
import { BRAND } from "@/config/brand";

export const metadata: Metadata = {
  title: `Page not found | ${BRAND.appName}`,
  description: BRAND.tagline,
  openGraph: {
    title: `Page not found | ${BRAND.appName}`,
    description: BRAND.tagline,
    type: "website",
  },
};

export default function NotFoundPage() {
  return <NotFoundClient />;
}
