import "server-only";

import { createClient } from "@supabase/supabase-js";
import { materialBucket, materialMaxBytes } from "./materials-contract";

type StorageConfig = { supabaseUrl: string; secretKey: string };
export type MaterialStorage = {
  sign(path: string, upload: boolean): Promise<string>;
  read(path: string, expectedSize: number): Promise<Buffer>;
};

export function materialObjectPath(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9-]{36}\/[a-f0-9-]{36}\.(?:pdf|docx|pptx)$/.test(value);
}

export async function boundedMaterialBody(response: Response, limit: number): Promise<Buffer> {
  const length = response.headers.get("content-length");
  if (!response.ok || !response.body || (length !== null && (!/^\d+$/.test(length) || Number(length) > limit))) {
    await response.body?.cancel();
    throw new Error("Private material unavailable");
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new Error("Private material exceeds recorded size");
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks, size);
  } finally {
    reader.releaseLock();
  }
}

export function createMaterialStorage(config: StorageConfig): MaterialStorage {
  const origin = new URL(config.supabaseUrl).origin;
  const safeFetch: typeof fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.origin !== origin) throw new Error("Unexpected materials storage origin");
    const headers = new Headers(init?.headers);
    if (headers.get("authorization") === "Bearer " + config.secretKey) headers.delete("authorization");
    return fetch(input, { ...init, headers, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(12_000) });
  };
  const client = createClient(config.supabaseUrl, config.secretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }, global: { fetch: safeFetch },
  });
  const bucket = client.storage.from(materialBucket);
  return {
    async sign(path, upload) {
      if (!materialObjectPath(path)) throw new Error("Unexpected materials storage path");
      const result = upload ? await bucket.createSignedUploadUrl(path, { upsert: false }) : await bucket.createSignedUrl(path, 60, { download: true });
      if (result.error || !result.data?.signedUrl) throw new Error("Private materials signing unavailable");
      const url = new URL(result.data.signedUrl);
      const signPath = `/storage/v1/object/${upload ? "upload/sign" : "sign"}/${materialBucket}/${path}`;
      if (url.origin !== origin || url.username || url.password || url.hash || url.pathname !== signPath
        || !url.searchParams.get("token") || url.searchParams.getAll("token").length !== 1) throw new Error("Unexpected materials signing URL");
      return url.href;
    },
    async read(path, expectedSize) {
      if (!materialObjectPath(path) || !Number.isInteger(expectedSize) || expectedSize < 1 || expectedSize > materialMaxBytes) throw new Error("Invalid materials object");
      const response = await safeFetch(`${origin}/storage/v1/object/authenticated/${materialBucket}/${path}`, { headers: { apikey: config.secretKey } });
      const bytes = await boundedMaterialBody(response, expectedSize);
      if (bytes.length !== expectedSize) throw new Error("Private material size changed");
      return bytes;
    },
  };
}
