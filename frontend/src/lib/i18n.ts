import type { LanguageCode } from "@/lib/api";
import enMessages from "../../messages/en.json";
import siMessages from "../../messages/si.json";
import taMessages from "../../messages/ta.json";

export type Messages = typeof enMessages;

export const MESSAGES_BY_LANG: Record<LanguageCode, Messages> = {
  en: enMessages,
  si: siMessages,
  ta: taMessages,
};

export function getMessages(lang: LanguageCode): Messages {
  return MESSAGES_BY_LANG[lang] ?? enMessages;
}

export function interpolate(
  template: string,
  vars: Record<string, string | number>,
): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) =>
    key in vars ? String(vars[key]) : `{${key}}`,
  );
}

const LANG_STORAGE_KEY = "plot_check_lang";

export function readStoredLanguage(): LanguageCode | null {
  if (typeof window === "undefined") return null;
  try {
    const val = window.localStorage.getItem(LANG_STORAGE_KEY);
    if (val === "en" || val === "si" || val === "ta") {
      return val;
    }
  } catch {
    // Ignore storage errors.
  }
  return null;
}

export function writeStoredLanguage(lang: LanguageCode): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LANG_STORAGE_KEY, lang);
  } catch {
    // Ignore storage errors.
  }
}
