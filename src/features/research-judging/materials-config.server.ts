import "server-only";

type Environment = Readonly<Record<string, string | undefined>>;

export function researchMaterialsEnabled(env: Environment = process.env): boolean {
  return env.RESEARCH_JUDGING_ENABLED === "true" && env.RESEARCH_FINAL_MATERIALS_ENABLED === "true";
}

export function materialScannerConfig(testMode: boolean, env: Environment = process.env): { url: string; token: string } | null {
  const raw = env.RESEARCH_FINAL_MATERIALS_SCAN_URL;
  const token = env.RESEARCH_FINAL_MATERIALS_SCAN_TOKEN;
  if (!raw || !token || !/^[A-Za-z0-9_-]{32,256}$/.test(token)) return null;
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  if (url.username || url.password || url.search || url.hash) return null;
  if (testMode) {
    if (env.VERCEL || env.VERCEL_ENV || env.VERCEL_URL || env.VERCEL_TARGET_ENV || url.href !== "http://127.0.0.1:3218/__synthetic/material-scan") return null;
  } else if (url.protocol !== "https:" || !url.hostname.includes(".") || /^[\d.]+$/.test(url.hostname) || url.hostname.endsWith(".localhost")
    || url.hostname.endsWith(".local") || url.hostname.endsWith(".internal") || url.port) return null;
  return { url: url.href, token };
}
