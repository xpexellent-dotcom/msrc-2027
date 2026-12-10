import { beforeEach, describe, expect, it, vi } from "vitest";
import { researchPreviewAllowed } from "@/features/research-preview/gate";
import { initialDemoAbstract, requestDemoAbstract, requestDemoResearch, sampleAbstract } from "@/features/research-preview/preview-model";

const host = "msrc-2027-git-codex-scientific-review-decisions-msrc2027.vercel.app";
const env = { VERCEL: "1", VERCEL_ENV: "preview", VERCEL_TARGET_ENV: "preview", VERCEL_GIT_REPO_SLUG: "msrc-2027",
  VERCEL_GIT_REPO_OWNER: "xpexellent-dotcom", VERCEL_GIT_COMMIT_REF: "codex/scientific-review-decisions", VERCEL_BRANCH_URL: host };

describe("research pull request rehearsal boundaries", () => {
  it("requires the designated Vercel preview, repository, branch and generated host", () => {
    expect(researchPreviewAllowed(env, host)).toBe(true);
    for (const change of [{ VERCEL: undefined }, { VERCEL_ENV: "production" }, { VERCEL_TARGET_ENV: "staging" },
      { VERCEL_GIT_REPO_SLUG: "another-repo" }, { VERCEL_GIT_REPO_OWNER: "another-owner" }, { VERCEL_GIT_COMMIT_REF: "main" }]) {
      expect(researchPreviewAllowed({ ...env, ...change }, host)).toBe(false);
    }
    expect(researchPreviewAllowed(env, "www.msrc2027.com")).toBe(false);
    expect(researchPreviewAllowed({ ...env, VERCEL_BRANCH_URL: "www.msrc2027.com" }, "www.msrc2027.com")).toBe(false);
  });
});

describe("browser-local intake and staff rehearsal", () => {
  beforeEach(() => {
    const storage = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => { storage.set(key, value); } });
    vi.stubGlobal("fetch", vi.fn(() => { throw new Error("The rehearsal must stay in this browser"); }));
  });

  it("keeps drafts out of the staff queue until the form is finalized and locks the final record", async () => {
    expect(initialDemoAbstract.window?.state).toBe("open");
    const body = { submissionId: null, expectedVersion: 0, operationId: crypto.randomUUID(), formToken: "research-demo-local" };
    const saved = await requestDemoAbstract({ ...body, action: "save", document: sampleAbstract });
    expect(saved).toMatchObject({ state: "ready", outcome: "saved" });
    if (saved.state !== "ready") throw new Error("Draft did not save");
    const query = { area: "list-page", query: sampleAbstract.title, stage: "all" } as const;
    expect((await requestDemoResearch(undefined, query)).submissions).toEqual([]);
    const submitted = await requestDemoAbstract({ ...body, action: "finalize", submissionId: saved.submissionId!, expectedVersion: 1 });
    expect(submitted).toMatchObject({ state: "ready", outcome: "finalized", submissions: [{ status: "submitted", reference: "DEMO-001" }] });
    expect((await requestDemoResearch(undefined, query)).submissions).toMatchObject([{ reference: "DEMO-001", nextAction: "screening" }]);
    expect(await requestDemoAbstract({ ...body, action: "save", document: sampleAbstract })).toMatchObject({ state: "submission_used" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("can preview and publish only an explicitly selected synthetic decision", async () => {
    const selected = (await requestDemoResearch(undefined, { area: "list-page", query: "DEMO-103", stage: "publication" })).submissions?.[0].decision;
    expect(selected?.state).toBe("draft");
    const input = { action: "batch", decisionIds: [selected!.id], operationId: crypto.randomUUID(), confirmed: true } as const;
    const args = { ...input, decisionIds: [...input.decisionIds] };
    expect(await requestDemoResearch({ ...args, stage: "publish" })).toMatchObject({ state: "batch-conflict" });
    expect(await requestDemoResearch({ ...args, stage: "prepare" })).toMatchObject({ state: "prepared", emailState: "draft_held" });
    expect(await requestDemoResearch({ ...args, stage: "publish" })).toMatchObject({ state: "published" });
    expect((await requestDemoResearch(undefined, { area: "list-page", query: "DEMO-103", stage: "closed" })).submissions).toMatchObject([{ status: "accepted" }]);
    expect(fetch).not.toHaveBeenCalled();
  });
});
