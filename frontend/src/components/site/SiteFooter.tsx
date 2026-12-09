"use client";

import Link from "next/link";
import { BRAND } from "@/config/brand";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import { LogoMark } from "@/components/kit/LogoMark";
import { useToast } from "@/components/kit/ToastProvider";
import { interpolate } from "@/lib/i18n";

export function SiteFooter() {
  const { lang, setLang, languages, messages } = useLanguage();
  const { showToast } = useToast();
  const ft = messages.site.footer;
  const hd = messages.site.header;

  return (
    <footer className="ftr">
      <div className="wrap">
        <div className="fgrid">
          <div>
            <Link className="brandl" href="/" style={{ color: "#fff" }}>
              <LogoMark className="!bg-[#1D4A33]" />
              <span>{BRAND.appName}</span>
            </Link>
            <p
              style={{
                color: "rgba(255,255,255,.6)",
                fontSize: "14.5px",
                lineHeight: 1.6,
                maxWidth: "340px",
                margin: "14px 0 0",
              }}
            >
              {ft.tagline}
            </p>
          </div>

          <div>
            <h4>{ft.toolsHeading}</h4>
            <Link href="/check">{hd.plotCheck}</Link>
            <Link href="/watch">{hd.forestWatch}</Link>
            <Link href="/signin">{hd.signIn}</Link>
          </div>

          <div>
            <h4>{ft.learnHeading}</h4>
            <Link href="/how-it-works">{messages.nav.howItWorks}</Link>
            <Link href="/accuracy">
              {interpolate(ft.accuracyLink, {
                assistant: BRAND.assistantName,
              })}
            </Link>
          </div>

          <div>
            <h4>{BRAND.appName}</h4>
            <Link href="/contact">{ft.contactLink}</Link>
            <Link href="/privacy">{ft.privacyLink}</Link>
          </div>
        </div>

        <div className="flang" aria-label={hd.selectLanguage}>
          {languages.map((option) => (
            <button
              key={option.code}
              type="button"
              aria-pressed={option.code === lang}
              onClick={() => {
                setLang(option.code);
                showToast(
                  interpolate(messages.common.languageChanged, {
                    label: option.label,
                  }),
                  "translate",
                );
              }}
            >
              {option.label}
            </button>
          ))}
        </div>

        <div className="fbot">
          <span>{ft.attribution}</span>
          <span>{ft.precheckNote}</span>
        </div>
      </div>
    </footer>
  );
}

export default SiteFooter;
