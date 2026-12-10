export const BRAND = {
  appName: process.env.NEXT_PUBLIC_APP_NAME || "Canopied",
  assistantName: process.env.NEXT_PUBLIC_ASSISTANT_NAME || "Atlas",
  tagline:
    process.env.NEXT_PUBLIC_TAGLINE ||
    "Keep Sri Lanka's rainforests standing, starting with forest-free rubber.",
  contactEmail:
    process.env.NEXT_PUBLIC_CONTACT_EMAIL || "canopied-support@googlegroups.com",
} as const;
