import fs from "fs";
import path from "path";
import dotenv from "dotenv";
import type { NextConfig } from "next";

const FIREBASE_WEBAPP_FALLBACK_KEYS: ReadonlyArray<readonly [string, string]> = [
  ["apiKey", "NEXT_PUBLIC_FIREBASE_API_KEY"],
  ["authDomain", "NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN"],
  ["projectId", "NEXT_PUBLIC_FIREBASE_PROJECT_ID"],
  ["appId", "NEXT_PUBLIC_FIREBASE_APP_ID"],
];

function parseFirebaseWebappConfig(raw: string | undefined): Record<string, string> {
  if (!raw || !raw.trim()) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const result: Record<string, string> = {};
    const record = parsed as Record<string, unknown>;
    for (const [webappKey] of FIREBASE_WEBAPP_FALLBACK_KEYS) {
      const val = record[webappKey];
      if (typeof val === "string" && val.trim().length > 0) {
        result[webappKey] = val.trim();
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function loadPublicRootEnv(options?: {
  env?: NodeJS.ProcessEnv;
  rootEnvPath?: string;
}): Record<string, string> {
  const envSource = options?.env ?? process.env;
  const rootEnvPath = options?.rootEnvPath ?? path.resolve(process.cwd(), "..", ".env");
  let parsed: Record<string, string> = {};

  if (fs.existsSync(rootEnvPath)) {
    parsed = dotenv.parse(fs.readFileSync(rootEnvPath, "utf8"));
  }

  const publicEnv: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (key.startsWith("NEXT_PUBLIC_")) {
      publicEnv[key] = value;
    }
  }

  for (const [key, value] of Object.entries(envSource)) {
    if (key.startsWith("NEXT_PUBLIC_") && typeof value === "string") {
      if (value.trim().length > 0 || !(key in publicEnv)) {
        publicEnv[key] = value;
      }
    }
  }

  const webappConfig = parseFirebaseWebappConfig(envSource.FIREBASE_WEBAPP_CONFIG);
  for (const [webappKey, publicKey] of FIREBASE_WEBAPP_FALLBACK_KEYS) {
    if (!(publicEnv[publicKey] || "").trim() && webappConfig[webappKey]) {
      publicEnv[publicKey] = webappConfig[webappKey];
    }
  }

  return publicEnv;
}

const nextConfig: NextConfig = {
  env: loadPublicRootEnv(),
  outputFileTracingRoot: path.resolve(process.cwd()),
};

export default nextConfig;
