// Browser-only rehearsal for the research PR. Production and custom environments stay closed.
export function researchPreviewAllowed(env: Record<string, string | undefined>, host: string | null): boolean {
  return env.VERCEL === "1" && env.VERCEL_ENV === "preview"
    && (!env.VERCEL_TARGET_ENV || env.VERCEL_TARGET_ENV === "preview")
    && env.VERCEL_GIT_REPO_SLUG === "msrc-2027" && env.VERCEL_GIT_REPO_OWNER === "xpexellent-dotcom"
    && env.VERCEL_GIT_COMMIT_REF === "codex/scientific-review-decisions"
    && typeof host === "string" && /^msrc-2027-[a-z0-9-]+[.]vercel[.]app$/.test(host)
    && (host === env.VERCEL_URL || host === env.VERCEL_BRANCH_URL);
}
