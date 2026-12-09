import type { Metadata, Viewport } from "next";
import { BRAND } from "@/config/brand";
import { LanguageProvider } from "@/components/i18n/LanguageProvider";
import { ToastProvider } from "@/components/kit/ToastProvider";
import AppHeader from "@/components/layout/AppHeader";
import "./globals.css";

export const viewport: Viewport = {
  themeColor: "#123524",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export const metadata: Metadata = {
  title: BRAND.appName,
  description: BRAND.tagline,
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: BRAND.appName,
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-dvh bg-canvas text-ink-primary antialiased">
        <LanguageProvider>
          <ToastProvider>
            <AppHeader />
            <main>{children}</main>
          </ToastProvider>
        </LanguageProvider>
      </body>
    </html>
  );
}
