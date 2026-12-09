"use client";

import Link from "next/link";
import { BRAND } from "@/config/brand";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import { LogoMark } from "@/components/kit/LogoMark";
import { useToast } from "@/components/kit/ToastProvider";

export function SiteFooter() {
  const { lang, setLang, languages } = useLanguage();
  const { showToast } = useToast();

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
              Forest-free rubber checks for Sri Lankan farmers, exporters and forest watchdogs.
            </p>
          </div>

          <div>
            <h4>Tools</h4>
            <Link href="/check">Plot Check</Link>
            <Link href="/watch">Forest Watch</Link>
            <Link href="/signin">Sign in</Link>
          </div>

          <div>
            <h4>Learn</h4>
            <Link href="/how-it-works">How it works</Link>
            <Link href="/accuracy">
              Accuracy and how {BRAND.assistantName} works
            </Link>
          </div>

          <div>
            <h4>{BRAND.appName}</h4>
            <Link href="/contact">Contact us</Link>
            <Link href="/privacy">Privacy</Link>
          </div>
        </div>

        <div className="flang" aria-label="Footer language switcher">
          {languages.map((option) => (
            <button
              key={option.code}
              type="button"
              aria-pressed={option.code === lang}
              onClick={() => {
                setLang(option.code);
                showToast(`Language: ${option.label}`, "translate");
              }}
            >
              {option.label}
            </button>
          ))}
        </div>

        <div className="fbot">
          <span>
            Map data: Esri, Maxar, OpenStreetMap, EU JRC, WDPA, HDX. Photos: Unsplash.
          </span>
          <span>Pre-check only. Buyers complete the EU export check.</span>
        </div>
      </div>
    </footer>
  );
}

export default SiteFooter;
