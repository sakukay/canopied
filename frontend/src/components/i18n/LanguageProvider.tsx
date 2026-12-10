"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { LanguageCode } from "@/lib/api";
import {
  getMessages,
  readStoredLanguage,
  writeStoredLanguage,
  type Messages,
} from "@/lib/i18n";

export interface LanguageOption {
  code: LanguageCode;
  label: string;
  shortLabel: string;
}

export const SUPPORTED_LANGUAGES: readonly LanguageOption[] = [
  { code: "en", label: "English", shortLabel: "EN" },
  { code: "si", label: "සිංහල", shortLabel: "සිං" },
  { code: "ta", label: "தமிழ்", shortLabel: "தமிழ்" },
];

const PROTOTYPE_LANG_KEY = "cnp.lang";

interface LanguageContextValue {
  lang: LanguageCode;
  setLang: (next: LanguageCode) => void;
  messages: Messages;
  languages: readonly LanguageOption[];
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

function isLanguageCode(val: string | null): val is LanguageCode {
  return val === "en" || val === "si" || val === "ta";
}

function readPrototypeLang(): LanguageCode | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(PROTOTYPE_LANG_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    return typeof parsed === "string" && isLanguageCode(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function writePrototypeLang(lang: LanguageCode): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PROTOTYPE_LANG_KEY, JSON.stringify(lang));
  } catch {
    // Ignore storage errors.
  }
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<LanguageCode>("en");

  useEffect(() => {
    let initial: LanguageCode = "en";
    if (typeof window !== "undefined") {
      const param = new URLSearchParams(window.location.search).get("lang");
      if (isLanguageCode(param)) {
        initial = param;
      } else {
        const storedProto = readPrototypeLang();
        const storedLegacy = readStoredLanguage();
        initial = storedProto ?? storedLegacy ?? "en";
      }
      document.documentElement.lang = initial;
    }
    setLangState(initial);
  }, []);

  const setLang = useCallback((next: LanguageCode) => {
    setLangState(next);
    writeStoredLanguage(next);
    writePrototypeLang(next);
    if (typeof document !== "undefined") {
      document.documentElement.lang = next;
    }
  }, []);

  const value = useMemo<LanguageContextValue>(
    () => ({
      lang,
      setLang,
      messages: getMessages(lang),
      languages: SUPPORTED_LANGUAGES,
    }),
    [lang, setLang],
  );

  return (
    <LanguageContext.Provider value={value}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    return {
      lang: "en",
      setLang: () => {},
      messages: getMessages("en"),
      languages: SUPPORTED_LANGUAGES,
    };
  }
  return ctx;
}
