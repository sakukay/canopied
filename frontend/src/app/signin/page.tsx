import type { Metadata } from "next";
import WatchAuthGate from "@/components/watch/WatchAuthGate";
import { BRAND } from "@/config/brand";

export const metadata: Metadata = {
  title: `Sign in | ${BRAND.appName}`,
  description:
    "Sign in or create an isolated Forest Watch workspace for exporters, auditors, government officers, and NGOs.",
  openGraph: {
    title: `Sign in | ${BRAND.appName}`,
    description:
      "Sign in or create an isolated Forest Watch workspace for exporters, auditors, government officers, and NGOs.",
    type: "website",
  },
};

export default function SignInPage() {
  return <WatchAuthGate redirectTo="/watch" />;
}
