import "server-only";

import { createHash } from "node:crypto";
import { fromBufferPromise } from "yauzl";
import type { MaterialFormat } from "./materials-contract";
import { boundedMaterialBody } from "./materials-storage.server";
import { record } from "./staff-contract";

const manifestName = "[Content_Types].xml";
const manifestLimit = 256 * 1024;
const totalOfficeBytes = 200_000_000;
const officeTypes = {
  docx: { member: "word/document.xml", type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml" },
  pptx: { member: "ppt/presentation.xml", type: "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml" },
} as const;

async function officeContent(bytes: Buffer, format: "docx" | "pptx"): Promise<boolean> {
  const zip = await fromBufferPromise(bytes, { lazyEntries: true, autoClose: false, strictFileNames: true, validateEntrySizes: true });
  try {
    if (!zip.entryCount || zip.entryCount > 4000) return false;
    const expected = officeTypes[format];
    const names = new Set<string>();
    let total = 0;
    let manifest: string | null = null;
    for await (const entry of zip.eachEntry()) {
      const path = entry.fileName;
      const folded = path.toLowerCase();
      total += entry.uncompressedSize;
      if (total > totalOfficeBytes || names.has(folded) || entry.isEncrypted() || ![0, 8].includes(entry.compressionMethod)
        || /(?:^|\/)(?:vba(?:project|data)[^/]*|activex|embeddings|oleobject[^/]*)\b|\.(?:exe|dll|bat|cmd|com|ps1|js|vbs|msi|jar|zip|rar|7z|pptm|docm)$/i.test(path)
        || (entry.externalFileAttributes >>> 28) === 0xA) return false;
      names.add(folded);
      if (path === manifestName) {
        if (entry.uncompressedSize < 1 || entry.uncompressedSize > manifestLimit) return false;
        const stream = await zip.openReadStreamPromise(entry);
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const value of stream) {
          const chunk = Buffer.from(value);
          size += chunk.length;
          if (size > manifestLimit) return false;
          chunks.push(chunk);
        }
        const raw = Buffer.concat(chunks, size);
        const encoding = raw[0] === 0xff && raw[1] === 0xfe ? "utf-16le" : raw[0] === 0xfe && raw[1] === 0xff ? "utf-16be" : "utf-8";
        manifest = new TextDecoder(encoding, { fatal: true }).decode(raw);
      }
    }
    if (!manifest || /<!DOCTYPE|<!ENTITY|macroenabled|vbaproject|vbadata|oleobject|activex/i.test(manifest) || !names.has(expected.member)) return false;
    return (manifest.match(/<Override\b[^>]*>/g) ?? []).some((tag) => {
      const partName = /\bPartName\s*=\s*(["'])([^"']+)\1/.exec(tag)?.[2];
      const contentType = /\bContentType\s*=\s*(["'])([^"']+)\1/.exec(tag)?.[2];
      return partName === `/${expected.member}` && contentType === expected.type;
    });
  } finally {
    zip.close();
  }
}

export async function matchesMaterialFormat(bytes: Buffer, format: MaterialFormat): Promise<boolean> {
  if (format === "pdf") {
    return /^%PDF-[12]\.\d[\r\n]/.test(bytes.subarray(0, 12).toString("latin1"))
      && /%%EOF[\t\n\r ]*$/.test(bytes.subarray(-1024).toString("latin1"));
  }
  if (bytes.length < 22 || bytes.readUInt32LE(0) !== 0x04034b50) return false;
  try { return await officeContent(bytes, format); } catch { return false; }
}

type ScanVerdict = { verdict: "clean" | "rejected"; sha256: string } | { verdict: "retry"; sha256: null };

export async function scanResearchMaterial(bytes: Buffer, format: MaterialFormat, scanner: { url: string; token: string }, transport: typeof fetch = fetch): Promise<ScanVerdict> {
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (!await matchesMaterialFormat(bytes, format)) return { verdict: "rejected", sha256 };
  try {
    const response = await transport(scanner.url, {
      method: "POST", headers: { authorization: `Bearer ${scanner.token}`, "content-type": "application/octet-stream", "x-content-sha256": sha256 },
      body: new Uint8Array(bytes), cache: "no-store", redirect: "error", signal: AbortSignal.timeout(20_000),
    });
    const result = record(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await boundedMaterialBody(response, 2048))));
    if (result && Object.keys(result).length === 2 && result.sha256 === sha256) {
      if (result.verdict === "clean") return { verdict: "clean", sha256 };
      if (result.verdict === "infected") return { verdict: "rejected", sha256 };
    }
  } catch { /* An unavailable scanner leaves the object quarantined. */ }
  return { verdict: "retry", sha256: null };
}
