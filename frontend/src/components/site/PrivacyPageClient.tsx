"use client";

import Link from "next/link";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import { SiteShell } from "@/components/site/SiteShell";
import { BRAND } from "@/config/brand";
import { interpolate } from "@/lib/i18n";

export function PrivacyPageClient() {
  const { messages } = useLanguage();
  const p = messages.privacy;

  return (
    <SiteShell page="privacy" mainClassName="wrap band">
      <article className="prose">
        <h1 className="h-l">{p.title}</h1>
        <p className="small">{p.subtitle}</p>

        <h2>{p.s1Title}</h2>
        <p>{p.s1Body}</p>

        <h2>{p.s2Title}</h2>
        <p>{p.s2Body}</p>

        <h2>{p.s3Title}</h2>
        <p>{p.s3Body}</p>

        <h2>{p.s4Title}</h2>
        <p>{p.s4Body}</p>

        <h2>{p.s5Title}</h2>
        <p>{p.s5Body}</p>

        <h2>{interpolate(p.s6Title, { assistant: BRAND.assistantName })}</h2>
        <p>{interpolate(p.s6Body, { assistant: BRAND.assistantName })}</p>

        <h2>{p.s7Title}</h2>
        <p>
          {p.s7Prefix} <Link href="/contact">{p.s7Link}</Link>.
        </p>
      </article>
    </SiteShell>
  );
}

export default PrivacyPageClient;
