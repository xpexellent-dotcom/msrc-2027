import { afterEach, describe, expect, it, vi } from "vitest";
import { archiveMutation, decodeOwnerArchive, decodePublicArchive, decodeStaffArchive } from "@/features/research-archive/contract";
import { handleOwnerArchive, handleStaffArchive } from "@/features/research-archive/handler.server";
import { readPublicResearchArchive } from "@/features/research-archive/read.server";

const id = "9a000000-0000-4000-8000-000000000001";
const operationId = "9a000000-0000-4000-8000-000000000002";
const winner = { displayName: "Synthetic Winner", awardLabel: "Synthetic Award" };
const record = { ...winner, id, version: 0, state: "pending" };

afterEach(() => vi.unstubAllEnvs());

describe("research archive boundaries", () => {
  it("projects exactly the consented public fields", () => {
    expect(decodePublicArchive({ state: "ready", winners: [winner] })).toEqual([winner]);
    expect(decodePublicArchive({ state: "ready", winners: [{ ...winner, awardId: id }] })).toBeNull();
    expect(decodePublicArchive({ state: "ready", winners: [winner], title: "Private abstract title" })).toBeNull();
    expect(decodePublicArchive({ state: "closed", winners: [winner] })).toBeNull();
  });

  it("keeps staff candidates and internal award IDs out of the owner view", () => {
    expect(decodeOwnerArchive({ state: "ready", enabled: true, records: [record] })?.records).toEqual([record]);
    expect(decodeOwnerArchive({ state: "ready", enabled: true, records: [{ ...record, awardId: id }] })).toBeNull();
    expect(decodeOwnerArchive({ state: "ready", enabled: true, records: [{ ...record, state: "published" }] })).toBeNull();
    expect(decodeStaffArchive({ state: "ready", publicEnabled: false, candidates: [{ ...winner, awardId: id }], records: [] })?.candidates).toHaveLength(1);
  });

  it("validates the role-specific actions and versioned consent", () => {
    const authority = { operationId, formToken: "synthetic-session-token" };
    expect(archiveMutation({ ...authority, action: "consent", payload: { recordId: id, expectedVersion: 8, granted: false } }, false)?.action).toBe("consent");
    expect(archiveMutation({ ...authority, action: "consent", payload: { recordId: id, expectedVersion: 8, granted: false } }, true)).toBeNull();
    expect(archiveMutation({ ...authority, action: "consent", payload: { recordId: id, expectedVersion: 8, granted: true, ownerId: id } }, false)).toBeNull();
    expect(archiveMutation({ ...authority, action: "publish", payload: { recordId: id, expectedVersion: 8 } }, true)?.action).toBe("publish");
    expect(archiveMutation({ ...authority, action: "publish", payload: { recordId: id, expectedVersion: 8 } }, false)).toBeNull();
  });

  it("returns a closed no-store response when the archive runtime is disabled", async () => {
    vi.stubEnv("RESEARCH_ARCHIVE_ENABLED", "false");
    const request = new Request("http://localhost/api/research-archive");
    for (const reply of await Promise.all([handleOwnerArchive(request), handleStaffArchive(request)])) {
      expect(reply.status).toBe(503);
      expect(reply.headers.get("cache-control")).toContain("no-store");
      expect(await reply.json()).toEqual({ state: "closed" });
    }
    await expect(readPublicResearchArchive()).resolves.toBeNull();
  });
});
