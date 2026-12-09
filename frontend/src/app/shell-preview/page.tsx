import type { Metadata } from "next";
import { ShellPreviewClient } from "@/components/shell/ShellPreviewClient";

export const metadata: Metadata = {
  title: "Shell Preview",
  robots: { index: false, follow: false },
};

export default function ShellPreviewPage() {
  return <ShellPreviewClient />;
}
