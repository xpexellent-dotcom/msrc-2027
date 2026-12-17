import "server-only";

import type { ParticipantConfig } from "@/features/participant-accounts/config.server";
import { ResearchParticipantRpcMissingError } from "./participant-backend.server";

export function materialServiceRpc(config: Pick<ParticipantConfig, "supabaseUrl" | "secretKey">) {
  return async (name: "msrc_research_materials" | "msrc_research_material_scan_claim" | "msrc_research_material_scan_finish", args: Record<string, unknown>): Promise<unknown> => {
    const response = await fetch(`${config.supabaseUrl}/rest/v1/rpc/${name}`, {
      method: "POST", headers: { apikey: config.secretKey, "Content-Type": "application/json" }, body: JSON.stringify(args),
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(6_000),
    });
    if (response.status === 404) {
      const error: unknown = await response.json().catch(() => null);
      if (error && typeof error === "object" && "code" in error && error.code === "PGRST202") throw new ResearchParticipantRpcMissingError();
    }
    if (!response.ok) {
      if (!response.bodyUsed) await response.body?.cancel();
      throw new Error("Private materials RPC unavailable");
    }
    return response.json();
  };
}
