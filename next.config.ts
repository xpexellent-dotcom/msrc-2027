import type { NextConfig } from "next";
import { previewPlaceholdersAllowed } from "./src/lib/preview-placeholders";

// ORG-013: production is public and indexable; previews, local runs and CI stay noindex.
const production = process.env.VERCEL_ENV === "production";
// Vercel's own addresses for the production deployment send visitors to the real domain.
const vercelHosts = ["msrc-2027.vercel.app", "msrc-2027-msrc2027.vercel.app", "msrc-2027-git-main-msrc2027.vercel.app"];

// Matched against the whole Accept-Language value: "ar", "ar-SA,ar;q=0.9,en;q=0.8", "ar;q=1".
const arabicFirst = "ar([-;,].*)?";

const nextConfig: NextConfig = {
  // Preserve the handoff's existing project instructions unchanged.
  agentRules: false,
  poweredByHeader: false,
  // ENG-094: source maps retain original env identifiers even after executable code is inlined.
  // Keep the placeholder freeze auditable across the complete server output, including prerender.
  productionBrowserSourceMaps: false,
  enablePrerenderSourceMaps: false,
  // ORG-072 / ENG-094: freeze illustrative homepage content at build time, including ISR.
  env: { MSRC_HOME_PLACEHOLDERS: previewPlaceholdersAllowed({ VERCEL_ENV: process.env.VERCEL_ENV, MSRC_PREVIEW_PLACEHOLDERS: process.env.MSRC_PREVIEW_PLACEHOLDERS }) ? "true" : "false" },
  serverExternalPackages: ["pdfkit"],
  // The authorized import reads checked-in image sources in the server runtime.
  // Films stay static; only their WebP posters enter the image pipeline.
  outputFileTracingIncludes: {
    "/api/staff-portal/media": ["./public/media/editions/**/*.webp", "./public/media/team/*-v4.jpg"],
    "/api/staff-portal/certificates": ["./node_modules/@fontsource/inter/files/inter-latin-400-normal.woff", "./node_modules/@fontsource/noto-sans-arabic/files/noto-sans-arabic-arabic-400-normal.woff"],
    "/api/staff-portal/research-certificates": ["./node_modules/@fontsource/inter/files/inter-latin-400-normal.woff", "./node_modules/@fontsource/noto-sans-arabic/files/noto-sans-arabic-arabic-400-normal.woff"],
    "/api/jobs/outbox/drain": ["./node_modules/@fontsource/inter/files/inter-latin-400-normal.woff", "./node_modules/@fontsource/noto-sans-arabic/files/noto-sans-arabic-arabic-400-normal.woff"],
  },
  // Content e2e only: one prerendered build per synthetic provider state (scripts/build-content-e2e.ts).
  // The regular build type-checks the same sources, so these test builds skip that pass.
  ...(/^\.next\/content-(published|empty|down)$/.test(process.env.MSRC_CONTENT_E2E_DIST_DIR ?? "")
    ? { distDir: process.env.MSRC_CONTENT_E2E_DIST_DIR, typescript: { ignoreBuildErrors: true } } : {}),
  ...(process.env.MSRC_HOME_PREVIEW_DIST_DIR === ".next/home-preview"
    ? { distDir: ".next/home-preview", typescript: { ignoreBuildErrors: true } } : {}),
  // ENG-045: unmatched routes bypass the throwing catch-all and render a localized document.
  experimental: { globalNotFound: true, serverSourceMaps: false },
  // English is the default locale (LOC-01). A config redirect is answered at the CDN edge;
  // the previous route handler made every root visit wait on a function in iad1.
  // A browser whose first language is Arabic opens the Arabic site; everyone else gets English.
  async redirects() {
    return [
      ...(production ? vercelHosts.map((value) => ({ source: "/:path*", has: [{ type: "host" as const, value }], destination: "https://www.msrc2027.com/:path*", permanent: true })) : []),
      { source: "/", has: [{ type: "header" as const, key: "accept-language", value: arabicFirst }], destination: "/ar", permanent: false },
      { source: "/", destination: "/en", permanent: false },
      // Cached manifests and bookmarks can still resolve the old icon addresses.
      { source: "/icon.svg", destination: "/icon.png", permanent: true },
      { source: "/apple-icon", destination: "/apple-icon.png", permanent: true },
      // ORG-037: the published short policy URLs follow the same locale preference.
      // ORG-067/069: independent Privacy and Terms snapshots, with Terms aliases.
      ...["privacy", "terms"].flatMap((kind) => (kind === "privacy" ? ["", "/v1.0", "/v1.1", "/v1.2"] : ["", "/v1.0", "/v1.1", "/1.0", "/1.1"]).flatMap((suffix) => [
        { source: `/${kind}${suffix}`, has: [{ type: "header" as const, key: "accept-language", value: arabicFirst }], destination: `/ar/${kind}${suffix}`, permanent: false },
        { source: `/${kind}${suffix}`, destination: `/en/${kind}${suffix}`, permanent: false },
      ])),
      ...["1.0", "1.1"].map((version) => ({ source: `/:locale(en|ar)/terms/${version}`, destination: `/:locale/terms/v${version}`, permanent: true })),
      // British-spelling and long-form aliases are permanent, answered at the edge, and keep the query.
      { source: "/:locale(en|ar)/programme", destination: "/:locale/program", permanent: true },
      { source: "/:locale(en|ar)/participation", destination: "/:locale/participate", permanent: true },
    ];
  },
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        ...(production ? [] : [{ key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" }]),
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        // Public SSG keeps this policy. src/proxy.ts overrides it on private dynamic routes.
        { key: "Content-Security-Policy", value: "base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'" },
        { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
      ],
    }, {
      // ORG-008: the approved film and posters are versioned by file name (hero-desktop-v1.mp4),
      // so browsers keep them for 30 days instead of revalidating 2.8 MB on every visit. A
      // replacement ships under a new name (-v2), never over an existing file.
      source: "/media/:path*",
      headers: [{ key: "Cache-Control", value: "public, max-age=2592000, stale-while-revalidate=86400" }],
    }];
  },
};

export default nextConfig;
