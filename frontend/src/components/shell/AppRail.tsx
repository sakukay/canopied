"use client";

import Link from "next/link";
import {
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import {
  CaretRight,
  Check,
  Info,
  List,
  SignIn,
  SignOut,
  Translate,
  UserCircle,
} from "@phosphor-icons/react";
import { BRAND } from "@/config/brand";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import { LogoMark } from "@/components/kit/LogoMark";
import { PopoverMenu } from "@/components/kit/PopoverMenu";
import { useToast } from "@/components/kit/ToastProvider";
import {
  AssistantOrb,
  type AssistantOrbState,
} from "@/components/shell/AssistantOrb";
import { interpolate } from "@/lib/i18n";

const RAIL_STORAGE_KEY = "cnp.rail-open";

export interface AppRailItem {
  id: string;
  label: string;
  icon: ReactNode;
  href?: string;
  current?: boolean;
  badge?: number | string;
  onClick?: () => void;
}

export interface AppRailUser {
  initials: string;
  name: string;
  org: string;
  email: string;
}

export interface AppRailProps {
  mainItems: readonly AppRailItem[];
  lowerItems?: readonly AppRailItem[];
  showLanguageItem?: boolean;
  showAssistantSlot?: boolean;
  assistantState?: AssistantOrbState;
  onOpenAssistant?: () => void;
  user?: AppRailUser | null;
  signInHref?: string;
  profileHref?: string;
  onOpenProfile?: () => void;
  onSignOut?: () => void;
  hideMobileTools?: boolean;
}

function readRailOpen(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const raw = window.localStorage.getItem(RAIL_STORAGE_KEY);
    return raw ? Boolean(JSON.parse(raw)) : false;
  } catch {
    return false;
  }
}

function writeRailOpen(open: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(RAIL_STORAGE_KEY, JSON.stringify(open));
  } catch {
    // Ignore storage errors.
  }
}

export function AppRail({
  mainItems,
  lowerItems = [],
  showLanguageItem = true,
  showAssistantSlot = true,
  assistantState = "idle",
  onOpenAssistant,
  user = null,
  signInHref = "/signin",
  profileHref = "/profile",
  onOpenProfile,
  onSignOut,
  hideMobileTools = false,
}: AppRailProps) {
  const [railOpen, setRailOpen] = useState(false);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [tooltipCoords, setTooltipCoords] = useState<{
    id: string;
    left: number;
    top: number;
  } | null>(null);

  const langBtnRef = useRef<HTMLButtonElement | null>(null);
  const userBtnRef = useRef<HTMLButtonElement | null>(null);
  const mobileMenuBtnRef = useRef<HTMLButtonElement | null>(null);

  const { lang, setLang, languages, messages } = useLanguage();
  const { showToast } = useToast();
  const rl = messages.rail;

  useEffect(() => {
    const stored = readRailOpen();
    setRailOpen(stored);
  }, []);

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.body.classList.toggle("rail-wide", railOpen);
    return () => {
      document.body.classList.remove("rail-wide");
    };
  }, [railOpen]);

  function toggleRail() {
    setRailOpen((prev) => {
      const next = !prev;
      writeRailOpen(next);
      return next;
    });
  }

  function handleTipEnter(id: string, event: MouseEvent<HTMLElement>) {
    if (railOpen) return;
    const rect = event.currentTarget.getBoundingClientRect();
    setTooltipCoords({
      id,
      left: rect.right + 10,
      top: rect.top + rect.height / 2,
    });
  }

  function handleTipLeave() {
    setTooltipCoords(null);
  }

  function renderRailItem(item: AppRailItem) {
    const tipStyle =
      tooltipCoords && tooltipCoords.id === item.id
        ? { left: `${tooltipCoords.left}px`, top: `${tooltipCoords.top}px` }
        : undefined;

    const inner = (
      <>
        <span className="rcirc">
          {item.icon}
          {item.badge !== undefined && item.badge !== null ? (
            <span className="badge">{item.badge}</span>
          ) : null}
        </span>
        <span className="t">{item.label}</span>
        <span className="tip" style={tipStyle}>
          {item.label}
        </span>
      </>
    );

    if (item.href) {
      return (
        <Link
          key={item.id}
          href={item.href}
          className="ri"
          aria-current={item.current ? "page" : undefined}
          aria-label={item.label}
          onMouseEnter={(e) => handleTipEnter(item.id, e)}
          onMouseLeave={handleTipLeave}
        >
          {inner}
        </Link>
      );
    }

    return (
      <button
        key={item.id}
        type="button"
        className="ri"
        aria-current={item.current ? "page" : undefined}
        aria-label={item.label}
        onClick={item.onClick}
        onMouseEnter={(e) => handleTipEnter(item.id, e)}
        onMouseLeave={handleTipLeave}
      >
        {inner}
      </button>
    );
  }

  const assistantTipStyle =
    tooltipCoords && tooltipCoords.id === "assistant-slot"
      ? { left: `${tooltipCoords.left}px`, top: `${tooltipCoords.top}px` }
      : undefined;

  const langTipStyle =
    tooltipCoords && tooltipCoords.id === "rail-language"
      ? { left: `${tooltipCoords.left}px`, top: `${tooltipCoords.top}px` }
      : undefined;

  const signInTipStyle =
    tooltipCoords && tooltipCoords.id === "rail-signin"
      ? { left: `${tooltipCoords.left}px`, top: `${tooltipCoords.top}px` }
      : undefined;

  return (
    <>
      <aside
        className={`rail ${railOpen ? "open" : ""}`.trim()}
        aria-label={rl.mainNav}
      >
        <Link
          className="brand"
          href="/"
          aria-label={interpolate(rl.homeAria, { app: BRAND.appName })}
        >
          <LogoMark />
          <b>{BRAND.appName}</b>
        </Link>

        <button
          type="button"
          className="rail-toggle"
          onClick={toggleRail}
          aria-label={railOpen ? rl.collapseMenu : rl.expandMenu}
          aria-expanded={railOpen}
        >
          <CaretRight size={14} weight="light" aria-hidden="true" />
        </button>

        <nav>{mainItems.map(renderRailItem)}</nav>

        <div className="sep" />

        <nav style={{ marginTop: 0 }}>
          {lowerItems.map(renderRailItem)}
          {showLanguageItem ? (
            <button
              ref={langBtnRef}
              type="button"
              className="ri"
              aria-label={messages.common.language}
              aria-expanded={langMenuOpen}
              onClick={() => setLangMenuOpen((prev) => !prev)}
              onMouseEnter={(e) => handleTipEnter("rail-language", e)}
              onMouseLeave={handleTipLeave}
            >
              <span className="rcirc">
                <Translate size={23} weight="light" aria-hidden="true" />
              </span>
              <span className="t">{messages.common.language}</span>
              <span className="tip" style={langTipStyle}>
                {messages.common.language}
              </span>
            </button>
          ) : null}
        </nav>

        <div className="grow" />

        {showAssistantSlot ? (
          <nav className="atlas-slot">
            <button
              type="button"
              className="ri"
              aria-label={BRAND.assistantName}
              onClick={onOpenAssistant}
              onMouseEnter={(e) => handleTipEnter("assistant-slot", e)}
              onMouseLeave={handleTipLeave}
            >
              <AssistantOrb size="sm" customPx={44} state={assistantState} />
              <span className="t">{BRAND.assistantName}</span>
              <span className="tip" style={assistantTipStyle}>
                {BRAND.assistantName}
              </span>
            </button>
          </nav>
        ) : null}

        {user ? (
          <button
            ref={userBtnRef}
            type="button"
            className="me"
            aria-label={rl.account}
            aria-expanded={userMenuOpen}
            onClick={() => setUserMenuOpen((prev) => !prev)}
          >
            <span className="av">{user.initials}</span>
            <span className="who">
              <b>{user.name}</b>
              <small>{user.org}</small>
            </span>
          </button>
        ) : (
          <Link
            className="ri"
            href={signInHref}
            aria-label={messages.site.header.signIn}
            onMouseEnter={(e) => handleTipEnter("rail-signin", e)}
            onMouseLeave={handleTipLeave}
          >
            <span className="rcirc">
              <SignIn size={23} weight="light" aria-hidden="true" />
            </span>
            <span className="t">{messages.site.header.signIn}</span>
            <span className="tip" style={signInTipStyle}>
              {messages.site.header.signIn}
            </span>
          </Link>
        )}
      </aside>

      {/* Mobile top-right triggers below 760px */}
      {!hideMobileTools ? (
        <div className="tr-tools m-only">
          {showAssistantSlot ? (
            <button
              type="button"
              className="icon-btn"
              aria-label={BRAND.assistantName}
              onClick={onOpenAssistant}
            >
              <AssistantOrb size="sm" customPx={28} state={assistantState} />
            </button>
          ) : null}
          <button
            ref={mobileMenuBtnRef}
            type="button"
            className="icon-btn"
            aria-label={rl.openMenu}
            aria-expanded={mobileMenuOpen}
            onClick={() => setMobileMenuOpen((prev) => !prev)}
          >
            <List size={20} weight="light" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      <PopoverMenu
        open={langMenuOpen}
        anchorRef={langBtnRef}
        onClose={() => setLangMenuOpen(false)}
        side="right"
        ariaLabel={messages.site.header.selectLanguage}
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
        open={userMenuOpen}
        anchorRef={userBtnRef}
        onClose={() => setUserMenuOpen(false)}
        side="right"
        ariaLabel={rl.account}
      >
        {user ? <div className="mh">{user.email}</div> : null}
        {onOpenProfile ? (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setUserMenuOpen(false);
              onOpenProfile();
            }}
          >
            <UserCircle size={18} weight="light" aria-hidden="true" />
            <span>{rl.profileOrg}</span>
          </button>
        ) : (
          <Link
            href={profileHref}
            role="menuitem"
            onClick={() => setUserMenuOpen(false)}
          >
            <UserCircle size={18} weight="light" aria-hidden="true" />
            <span>{rl.profileOrg}</span>
          </Link>
        )}
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            setUserMenuOpen(false);
            if (onSignOut) {
              onSignOut();
            } else {
              showToast(rl.signedOut, "info");
            }
          }}
        >
          <SignOut size={18} weight="light" aria-hidden="true" />
          <span>{rl.signOut}</span>
        </button>
      </PopoverMenu>

      {!hideMobileTools ? (
        <PopoverMenu
          open={mobileMenuOpen}
          anchorRef={mobileMenuBtnRef}
          onClose={() => setMobileMenuOpen(false)}
          side="bottom-right"
          ariaLabel={rl.mobileNav}
        >
          <div className="mh">{BRAND.appName}</div>
          {[...mainItems, ...lowerItems].map((item) =>
            item.href ? (
              <Link
                key={item.id}
                href={item.href}
                role="menuitem"
                onClick={() => setMobileMenuOpen(false)}
              >
                {item.icon}
                <span>{item.label}</span>
              </Link>
            ) : (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                onClick={() => {
                  setMobileMenuOpen(false);
                  item.onClick?.();
                }}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ),
          )}
          {showLanguageItem ? (
            <>
              <div className="mh">{messages.common.language}</div>
              {languages.map((option) => (
                <button
                  key={option.code}
                  type="button"
                  role="menuitemradio"
                  aria-checked={option.code === lang}
                  className={option.code === lang ? "on-lang" : undefined}
                  onClick={() => {
                    setLang(option.code);
                    setMobileMenuOpen(false);
                    showToast(
                      interpolate(messages.common.languageChanged, {
                        label: option.label,
                      }),
                      "translate",
                    );
                  }}
                >
                  {option.code === lang ? (
                    <Check size={17} weight="light" aria-hidden="true" />
                  ) : (
                    <Info size={17} weight="light" aria-hidden="true" />
                  )}
                  <span>{option.label}</span>
                </button>
              ))}
            </>
          ) : null}
        </PopoverMenu>
      ) : null}
    </>
  );
}

export default AppRail;
