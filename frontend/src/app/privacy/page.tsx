import type { Metadata } from "next";
import Link from "next/link";
import { SiteShell } from "@/components/site/SiteShell";
import { BRAND } from "@/config/brand";

export const metadata: Metadata = {
  title: `Privacy notice | ${BRAND.appName}`,
  description:
    "Plain-language privacy notice under Sri Lanka's Personal Data Protection Act (No. 9 of 2022) covering RAM-only deed photos, NIC masking, and workspace isolation.",
  openGraph: {
    title: `Privacy notice | ${BRAND.appName}`,
    description:
      "Plain-language privacy notice under Sri Lanka's Personal Data Protection Act (No. 9 of 2022) covering RAM-only deed photos, NIC masking, and workspace isolation.",
    type: "website",
  },
};

export default function PrivacyPage() {
  return (
    <SiteShell page="privacy" mainClassName="wrap band">
      <article className="prose">
        <h1 className="h-l">Privacy notice</h1>
        <p className="small">
          Under Sri Lanka&apos;s Personal Data Protection Act (No. 9 of 2022). Last updated December
          2026.
        </p>

        <h2>What we collect, and what we don&apos;t</h2>
        <p>
          We only use the information needed to check your land: where the plot is, its size, and
          the details from your land papers.
        </p>

        <h2>Deed and permit photos</h2>
        <p>
          When you snap or upload a deed, permit or field photo, it is read in the server&apos;s
          memory and deleted straight away. We never save the photo on disk, in our database or in
          logs.
        </p>

        <h2>ID and phone numbers</h2>
        <p>
          Sri Lankan NIC numbers (old 9-digit and new 12-digit) and mobile numbers are hidden
          before any result is shown or recorded.
        </p>

        <h2>Plot Check on your phone</h2>
        <p>
          Plot Check does not store your plot on our servers. If you save a plot for later, it stays
          only on your phone. Saved plots delete themselves after 24 hours, are removed once they
          are sent, and you can delete them with one tap.
        </p>

        <h2>Forest Watch accounts</h2>
        <p>
          Each organisation has its own private workspace that other organisations can&apos;t see.
          Signed-off records are kept for 5 years, as the EU rule requires.
        </p>

        <h2>{BRAND.assistantName}, the assistant</h2>
        <p>
          {BRAND.assistantName} uses Google&apos;s Gemini AI on a paid service to read papers and
          explain results. What you send is used to answer you, not to train the AI.
        </p>

        <h2>Contact</h2>
        <p>
          For privacy questions, <Link href="/contact">contact us</Link>.
        </p>
      </article>
    </SiteShell>
  );
}
