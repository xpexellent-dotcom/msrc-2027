import { createHash } from "node:crypto";
import { crc32 } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { materialActionPayload, materialMaxBytes, materialMime, projectMaterialArea } from "@/features/research-judging/materials-contract";
import { materialScannerConfig } from "@/features/research-judging/materials-config.server";
import { matchesMaterialFormat, scanResearchMaterial } from "@/features/research-judging/materials-scan.server";
import { boundedMaterialBody } from "@/features/research-judging/materials-storage.server";
import { isResearchMaterialsPage, researchMaterialsUploadOrigin } from "@/lib/content-security-policy";

const id = "fa000000-0000-4000-8000-000000000001";
const deadline = "2027-04-07T06:00:00.000Z";
const scanner = { url: "http://127.0.0.1:3218/__synthetic/material-scan", token: "test-only-".repeat(8) };
const pdf = Buffer.from("%PDF-1.7\n% Synthetic PDF signature fixture\n%%EOF\n");
const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

function storedZip(files: Record<string, string>): Buffer {
  const bodies: Buffer[] = [], directory: Buffer[] = [];
  let offset = 0;
  for (const [name, contents] of Object.entries(files)) {
    const filename = Buffer.from(name), bytes = Buffer.from(contents);
    const local = Buffer.alloc(30), central = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc32(bytes), 14);
    local.writeUInt32LE(bytes.length, 18);
    local.writeUInt32LE(bytes.length, 22);
    local.writeUInt16LE(filename.length, 26);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    local.copy(central, 16, 14, 28);
    central.writeUInt32LE(offset, 42);
    bodies.push(local, filename, bytes);
    directory.push(central, filename);
    offset += local.length + filename.length + bytes.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(directory.length / 2, 8);
  end.writeUInt16LE(directory.length / 2, 10);
  end.writeUInt32LE(directory.reduce((sum, part) => sum + part.length, 0), 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...bodies, ...directory, end]);
}

const wordMember = "word/document.xml";
const wordManifest = '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>';
const presentation = storedZip({ "[Content_Types].xml": '<Types><Override ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml" PartName="/ppt/presentation.xml"/></Types>', "ppt/presentation.xml": "<presentation/>" });

describe("stage-two materials HTTP contracts", () => {
  const reserve = { requestId: id, deliverableKey: "poster", expectedVersion: 1, name: "Poster.PDF", size: materialMaxBytes, mime: materialMime.pdf };
  it.each([{ name: "poster.docm" }, { name: "../poster.pdf" }, { name: "poster.pdf.exe" }, { size: materialMaxBytes + 1 }, { mime: materialMime.pptx }, { format: "pdf" }])("denies invalid file reservation %#", (change) => {
    expect(materialActionPayload("reserve", { ...reserve, ...change }, false)).toBeNull();
  });
  it("accepts configured format metadata and keeps clean decisions off the participant input", () => {
    expect(materialActionPayload("reserve", reserve, false)).toEqual(reserve);
    expect(materialActionPayload("finalize", { fileId: id, expectedVersion: 2 }, false)).toEqual({ fileId: id, expectedVersion: 2 });
    expect(materialActionPayload("finalize", { fileId: id, expectedVersion: 2, verdict: "clean" }, false)).toBeNull();
    expect(materialActionPayload("scan_finish", { fileId: id, verdict: "clean" }, false)).toBeNull();
  });
  it("keeps an earlier clean file visible alongside a rejected replacement", () => {
    const clean = { id, version: 1, name: "Poster.pdf", mime: materialMime.pdf, size: 100, state: "clean", finalizedAt: deadline };
    const latest = { ...clean, id: "fa000000-0000-4000-8000-000000000002", version: 2, state: "rejected" };
    const request = { id, deadline, instructionsEn: "Prepare the poster", instructionsAr: "أعدّ الملصق", open: false,
      deliverables: [{ key: "poster", labelEn: "Poster", labelAr: "الملصق", formats: ["pdf"], maxBytes: 500, version: 2, latest, clean }] };
    const entry = { submissionId: id, expectedVersion: 1, allocationId: id, format: "poster", request };
    const read = { state: "ready", uploadsEnabled: true, entries: [entry] };
    expect(projectMaterialArea(read, false)).toEqual(read);
    expect(projectMaterialArea({ ...read, entries: [{ ...entry, draft: request }] }, false)).toBeNull();
    request.deliverables[0].latest = { ...latest, path: "private path" } as typeof latest;
    expect(projectMaterialArea(read, false)).toBeNull();
  });
  it("scopes the Storage connect origin and permits a synthetic scanner only in loopback mode", () => {
    const env = { RESEARCH_JUDGING_ENABLED: "true", RESEARCH_FINAL_MATERIALS_ENABLED: "true", PARTICIPANT_ACCOUNTS_ENABLED: "true",
      PARTICIPANT_ACCOUNTS_TEST_MODE: "true", PARTICIPANT_SUPABASE_URL: "http://127.0.0.1:3218",
      RESEARCH_FINAL_MATERIALS_SCAN_URL: scanner.url, RESEARCH_FINAL_MATERIALS_SCAN_TOKEN: scanner.token };
    expect(isResearchMaterialsPage("/ar/my-msrc/research")).toBe(true);
    expect(isResearchMaterialsPage("/ar/my-msrc")).toBe(false);
    expect(researchMaterialsUploadOrigin(env)).toBe("http://127.0.0.1:3218");
    expect(researchMaterialsUploadOrigin({ ...env, RESEARCH_FINAL_MATERIALS_ENABLED: "false" })).toBeUndefined();
    expect(materialScannerConfig(true, env)).toEqual(scanner);
    expect(materialScannerConfig(false, env)).toBeNull();
    expect(materialScannerConfig(true, { ...env, VERCEL: "1" })).toBeNull();
  });
});

describe("stage-two content and scanner verification", () => {
  it("distinguishes supported PDF, presentation and document content", async () => {
    const document = storedZip({ "[Content_Types].xml": wordManifest, [wordMember]: "<document/>" });
    expect(await matchesMaterialFormat(pdf, "pdf")).toBe(true);
    expect(await matchesMaterialFormat(document, "docx")).toBe(true);
    expect(await matchesMaterialFormat(presentation, "pptx")).toBe(true);
    expect(await matchesMaterialFormat(document, "pptx")).toBe(false);
    expect(await matchesMaterialFormat(pdf, "docx")).toBe(false);
    expect(await matchesMaterialFormat(Buffer.from("%PDF-1.7\nincomplete"), "pdf")).toBe(false);
  });

  it("rejects macro metadata, embedded archives and malformed packages before scanning", async () => {
    const macro = storedZip({ "[Content_Types].xml": wordManifest.replace("document.main", "macroEnabled.main"), [wordMember]: "<document/>" });
    const embed = storedZip({ "[Content_Types].xml": wordManifest, [wordMember]: "<document/>", "word/embeddings/fixture.zip": "harmless marker" });
    const unwired = vi.fn<typeof fetch>();
    for (const bytes of [macro, embed, Buffer.from("PK\x03\x04 synthetic malformed archive")]) {
      expect(await scanResearchMaterial(bytes, "docx", scanner, unwired)).toEqual({ verdict: "rejected", sha256: digest(bytes) });
    }
    expect(unwired).not.toHaveBeenCalled();
  });

  it("requires an authenticated scanner verdict bound to the same exact bytes", async () => {
    const sha256 = digest(pdf);
    const transport = vi.fn<typeof fetch>(async (_input, init) => {
      expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${scanner.token}`);
      expect(new Headers(init?.headers).get("x-content-sha256")).toBe(sha256);
      expect(Buffer.from(init?.body as Uint8Array)).toEqual(pdf);
      return Response.json({ verdict: "clean", sha256 });
    });
    expect(await scanResearchMaterial(pdf, "pdf", scanner, transport)).toEqual({ verdict: "clean", sha256 });
    expect(await scanResearchMaterial(pdf, "pdf", scanner, async () => Response.json({ verdict: "infected", sha256 }))).toEqual({ verdict: "rejected", sha256 });
    expect(await scanResearchMaterial(pdf, "pdf", scanner, async () => Response.json({ verdict: "clean", sha256: "0".repeat(64) }))).toEqual({ verdict: "retry", sha256: null });
    expect(await scanResearchMaterial(pdf, "pdf", scanner, async () => new Response("unavailable", { status: 503 }))).toEqual({ verdict: "retry", sha256: null });
    await expect(boundedMaterialBody(new Response(new Uint8Array(20)), 10)).rejects.toThrow();
  });
});
