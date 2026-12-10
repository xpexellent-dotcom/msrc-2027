import "server-only";

import { getWindowReader } from "@/features/submissions/window-config.server";
import { archiveObject, decodePublicArchive } from "./contract";

export function archiveEnabled() { return process.env.RESEARCH_ARCHIVE_ENABLED === "true"; }

export class ArchiveRpcMissing extends Error {}

export async function archiveServiceRpc(config: { supabaseUrl: string; secretKey: string }, name: "msrc_research_archive_owner" | "msrc_research_archive_public",
  payload: Record<string, unknown>, request: typeof fetch = fetch): Promise<unknown> {
  const response = await request(`${config.supabaseUrl}/rest/v1/rpc/${name}`, {
    method: "POST", headers: { apikey: config.secretKey, "Content-Type": "application/json" }, body: JSON.stringify(payload),
    cache: "no-store", redirect: "error", signal: AbortSignal.timeout(5000),
  });
  if (response.status === 404 && archiveObject(await response.json().catch(() => null))?.code === "PGRST202") throw new ArchiveRpcMissing();
  if (!response.ok) {
    if (!response.bodyUsed) await response.body?.cancel();
    throw new Error("Archive RPC unavailable");
  }
  return response.json();
}

export async function readPublicResearchArchive() {
  if (!archiveEnabled()) return null;
  const config = getWindowReader();
  if (!config) return null;
  try {
    const value = await archiveServiceRpc(config, "msrc_research_archive_public", { edition_key: config.editionKey });
    return archiveEnabled() ? decodePublicArchive(value) : null;
  } catch { return null; }
}
