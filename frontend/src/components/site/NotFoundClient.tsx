"use client";

import Link from "next/link";
import { ArrowUpRight, MapPinArea } from "@phosphor-icons/react";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import { SiteShell } from "@/components/site/SiteShell";

export function NotFoundClient() {
  const { messages } = useLanguage();

  return (
    <SiteShell page="home" mainClassName="wrap band">
      <div className="mx-auto max-w-[680px]">
        <div className="panel grid gap-4 p-7 sm:p-9">
          <span className="eyebrow-pill" style={{ justifySelf: "start" }}>
            <MapPinArea size={15} weight="fill" aria-hidden="true" />
            <span>{messages.errors.notFoundBadge}</span>
          </span>
          <h1 className="h-l">{messages.errors.notFoundTitle}</h1>
          <p className="lead m-0">{messages.errors.notFoundBody}</p>
          <div className="flex flex-wrap gap-2.5 pt-1">
            <Link className="btn btn-lime btn-split" href="/check">
              <span>{messages.errors.notFoundCheckCta}</span>
              <span className="bi bi-arrow" aria-hidden="true">
                <ArrowUpRight size={17} weight="regular" />
              </span>
            </Link>
            <Link className="btn btn-line" href="/watch">
              {messages.errors.notFoundWatchCta}
            </Link>
            <Link className="btn btn-ghost" href="/">
              {messages.common.backToHome}
            </Link>
          </div>
        </div>
      </div>
    </SiteShell>
  );
}

export default NotFoundClient;
