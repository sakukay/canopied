import type { Metadata } from "next";
import {
  Inter,
  JetBrains_Mono,
  Noto_Sans_Sinhala,
  Noto_Sans_Tamil,
} from "next/font/google";
import Link from "next/link";
import { MapPin, ShieldCheck, Trees } from "lucide-react";
import { BRAND } from "@/config/brand";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const notoSinhala = Noto_Sans_Sinhala({
  subsets: ["sinhala"],
  variable: "--font-sinhala",
  display: "swap",
});

const notoTamil = Noto_Sans_Tamil({
  subsets: ["tamil"],
  variable: "--font-tamil",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: BRAND.appName,
  description: BRAND.tagline,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${notoSinhala.variable} ${notoTamil.variable} ${jetbrainsMono.variable}`}
    >
      <body className="min-h-dvh bg-canvas text-ink-primary antialiased">
        <header className="border-b border-border bg-surface">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
            <Link
              href="/"
              className="flex min-h-[40px] items-center gap-2 text-base font-semibold tracking-tight text-ink-primary"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-[6px] bg-brand-soft text-brand">
                <Trees className="h-4 w-4" aria-hidden="true" />
              </span>
              <span>{BRAND.appName}</span>
            </Link>
            <nav aria-label="Primary navigation" className="flex flex-wrap items-center gap-2">
              <Link
                href="/check"
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[6px] border border-border bg-surface px-3 py-1.5 text-sm font-medium text-ink-primary transition-colors hover:border-border-strong hover:bg-surface-subtle"
              >
                <MapPin className="h-4 w-4 text-brand" aria-hidden="true" />
                <span>Forest-Safe Plot Check</span>
              </Link>
              <Link
                href="/watch"
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[6px] bg-brand px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-brand-hover"
              >
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                <span>Supply &amp; Forest Watch</span>
              </Link>
            </nav>
          </div>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
