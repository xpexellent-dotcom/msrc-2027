import "server-only";

import { materialBucket, materialFileInput, materialMaxBytes } from "./material-file";
import { materialObjectPath } from "./materials-storage.server";
import type { JudgeMaterial } from "./onsite-contract";
import { decodeJudgeMaterial, record } from "./staff-contract";

type StorageConfig = { supabaseUrl: string; secretKey: string };
type DownloadMaterial = JudgeMaterial & { path: string };

export function authorizeJudgeDownload(value: unknown, fileId: string): DownloadMaterial | null {
  const row = record(value);
  if (!row || row.state !== "available" || row.fileId !== fileId || row.bucket !== materialBucket || !materialObjectPath(row.path)) return null;
  const material = decodeJudgeMaterial({ id: row.fileId, name: row.name, size: row.size, mime: row.mime });
  return material && row.path.endsWith(`/${fileId}.${materialFileInput(material.name)}`) ? { ...material, path: row.path } : null;
}

export function judgeMaterialDisposition(material: JudgeMaterial): string {
  const encoded = encodeURIComponent(material.name.toWellFormed()).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="research-material.${materialFileInput(material.name)}"; filename*=UTF-8''${encoded}`;
}

export async function openJudgeMaterial(config: StorageConfig, file: DownloadMaterial, signal: AbortSignal): Promise<ReadableStream<Uint8Array>> {
  if (!materialObjectPath(file.path) || !Number.isInteger(file.size) || file.size < 1 || file.size > materialMaxBytes) throw new Error("Invalid private object");
  const origin = new URL(config.supabaseUrl).origin;
  const response = await fetch(`${origin}/storage/v1/object/authenticated/${materialBucket}/${file.path}`, {
    headers: { apikey: config.secretKey, "Accept-Encoding": "identity" },
    redirect: "error", cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(50_000)]),
  });
  const size = response.headers.get("content-length");
  const encoding = response.headers.get("content-encoding");
  if (response.status !== 200 || !response.body || size !== null && (!/^\d+$/.test(size) || Number(size) !== file.size)
    || response.headers.get("content-type")?.split(";")[0].trim() !== file.mime || encoding && encoding !== "identity") {
    await response.body?.cancel();
    throw new Error("Private object unavailable");
  }

  const reader = response.body.getReader();
  let received = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          reader.releaseLock();
          if (received !== file.size) controller.error(new Error("Private object was truncated"));
          else controller.close();
          return;
        }
        received += value.byteLength;
        if (received > file.size) {
          await reader.cancel().catch(() => undefined);
          reader.releaseLock();
          controller.error(new Error("Private object exceeds recorded size"));
          return;
        }
        controller.enqueue(value);
      } catch (error) {
        reader.releaseLock();
        controller.error(error);
      }
    },
    async cancel(reason) {
      try { await reader.cancel(reason); } finally { reader.releaseLock(); }
    },
  });
}
