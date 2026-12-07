import fs from "fs";
import path from "path";
import dotenv from "dotenv";
import type { NextConfig } from "next";

function loadPublicRootEnv(): Record<string, string> {
  const rootEnvPath = path.resolve(process.cwd(), "..", ".env");
  let parsed: Record<string, string> = {};

  if (fs.existsSync(rootEnvPath)) {
    parsed = dotenv.parse(fs.readFileSync(rootEnvPath, "utf8"));
  }

  const publicEnv: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (key.startsWith("NEXT_PUBLIC_")) {
      publicEnv[key] = process.env[key] ?? value;
    }
  }

  for (const [key, value] of Object.entries(process.env)) {
    if (key.startsWith("NEXT_PUBLIC_") && typeof value === "string") {
      publicEnv[key] = value;
    }
  }

  return publicEnv;
}

const nextConfig: NextConfig = {
  env: loadPublicRootEnv(),
  outputFileTracingRoot: path.resolve(process.cwd()),
};

export default nextConfig;
