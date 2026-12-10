"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  Buildings,
  CaretDown,
  Check,
  EnvelopeSimple,
  GlobeSimple,
  List,
  MapPinArea,
  SignIn,
  Translate,
} from "@phosphor-icons/react";
import { BRAND } from "@/config/brand";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import { LogoMark } from "@/components/kit/LogoMark";
import { PopoverMenu } from "@/components/kit/PopoverMenu";
import { useToast } from "@/components/kit/ToastProvider";
import { subscribeAuthState } from "@/lib/firebaseAuth";
import { interpolate } from "@/lib/i18n";

export type SitePageId = "home" | "how" | "accuracy" | "contact" | "privacy" | "profile";

interface SiteHeaderProps {
  activePage: SitePageId;
}

export function SiteHeader({ activePage }: SiteHeaderProps) {
  const [scrolled, setScrolled] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const langBtnRef = useRef<HTMLButtonElement | null>(null);
  const mobileMenuBtnRef = useRef<HTMLButtonElement | null>(null);

  const { lang, setLang, languages, messages } = useLanguage();
  const { showToast } = useToast();
  const sh = messages.site.header;
  const activeLanguage =
    languages.find((option) => option.code === lang) ?? languages[0];

  useEffect(() => {
    const onScroll = () => {
      setScrolled(window.scrollY > 8);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    const unsubscribe = subscribeAuthState((user) => {
      setSignedIn(Boolean(user));
    });
    return () => unsubscribe();
  }, []);

  return (
    <header className={`hdr ${scrolled ? "sc" : ""}`.trim()}>
      <div className="wrap">
        <Link className="brandl" href="/">
          <LogoMark />
          <span>{BRAND.appName}</span>
        </Link>

        <nav className="hnav" aria-label={sh.mainNav}>
          <Link href="/check">{sh.plotCheck}</Link>
          <Link href="/watch">{sh.forestWatch}</Link>
          <Link
            href="/contact"
            aria-current={activePage === "contact" ? "page" : undefined}
          >
            {sh.contactUs}
          </Link>
        </nav>

        <div className="hright">
          <button
            ref={langBtnRef}
            type="button"
            className="langp"
            aria-label={messages.common.language}
            aria-expanded={langMenuOpen}
            onClick={() => setLangMenuOpen((prev) => !prev)}
          >
            <GlobeSimple size={17} weight="light" aria-hidden="true" />
            <span>{activeLanguage?.shortLabel ?? lang.toUpperCase()}</span>
            <CaretDown size={14} weight="light" aria-hidden="true" />
          </button>

          {signedIn ? (
            <Link className="btn btn-dark btn-sm" href="/watch">
              {sh.openForestWatch}
            </Link>
          ) : (
            <Link className="signin" href="/signin">
              {sh.signIn}
            </Link>
          )}

          <button
            ref={mobileMenuBtnRef}
            type="button"
            className="icon-btn flat hmenu"
            aria-label={sh.menu}
            aria-expanded={mobileMenuOpen}
            onClick={() => setMobileMenuOpen((prev) => !prev)}
          >
            <List size={20} weight="light" aria-hidden="true" />
          </button>
        </div>
      </div>

      <PopoverMenu
        open={langMenuOpen}
        anchorRef={langBtnRef}
        onClose={() => setLangMenuOpen(false)}
        side="bottom-right"
        ariaLabel={sh.selectLanguage}
      >
        <div className="mh">{messages.common.language}</div>
        {languages.map((option) => {
          const active = option.code === lang;
          return (
            <button
              key={option.code}
              type="button"
              role="menuitemradio"
              aria-checked={active}
              className={active ? "on-lang" : undefined}
              onClick={() => {
                setLang(option.code);
                setLangMenuOpen(false);
                showToast(
                  interpolate(messages.common.languageChanged, {
                    label: option.label,
                  }),
                  "translate",
                );
              }}
            >
              {active ? (
                <Check size={17} weight="light" aria-hidden="true" />
              ) : (
                <Translate size={17} weight="light" aria-hidden="true" />
              )}
              <span>{option.label}</span>
            </button>
          );
        })}
      </PopoverMenu>

      <PopoverMenu
        open={mobileMenuOpen}
        anchorRef={mobileMenuBtnRef}
        onClose={() => setMobileMenuOpen(false)}
        side="bottom-right"
        ariaLabel={sh.siteNav}
      >
        <Link
          href="/check"
          role="menuitem"
          onClick={() => setMobileMenuOpen(false)}
        >
          <MapPinArea size={18} weight="light" aria-hidden="true" />
          <span>{sh.plotCheck}</span>
        </Link>
        <Link
          href="/watch"
          role="menuitem"
          onClick={() => setMobileMenuOpen(false)}
        >
          <Buildings size={18} weight="light" aria-hidden="true" />
          <span>{sh.forestWatch}</span>
        </Link>
        <Link
          href="/contact"
          role="menuitem"
          onClick={() => setMobileMenuOpen(false)}
        >
          <EnvelopeSimple size={18} weight="light" aria-hidden="true" />
          <span>{sh.contactUs}</span>
        </Link>
        <div className="divider my-1.5" />
        <Link
          href={signedIn ? "/watch" : "/signin"}
          role="menuitem"
          onClick={() => setMobileMenuOpen(false)}
        >
          <SignIn size={18} weight="light" aria-hidden="true" />
          <span>{signedIn ? sh.openForestWatch : sh.signIn}</span>
        </Link>
      </PopoverMenu>
    </header>
  );
}

export default SiteHeader;
