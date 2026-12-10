"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MaterialAreaRead } from "./materials-contract";

export const participantMaterialsEndpoint = "/api/research-materials";
export const staffMaterialsEndpoint = "/api/staff-portal/research-materials";
export type MaterialsEndpoint = typeof participantMaterialsEndpoint | typeof staffMaterialsEndpoint;

export async function sendMaterialAction(endpoint: MaterialsEndpoint, formToken: string, action: string, operationId: string, payload: Record<string, unknown>) {
  const response = await fetch(endpoint, {
    method: "POST", credentials: "same-origin", cache: "no-store", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, payload, operationId, formToken }),
  });
  return await response.json() as { state: string; fileId?: string; version?: number; uploadUrl?: string };
}

export function useResearchMaterials(endpoint: MaterialsEndpoint, enabled: boolean) {
  const [data, setData] = useState<MaterialAreaRead | null>(null);
  const current = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    if (!enabled) return;
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    try {
      const response = await fetch(endpoint, { credentials: "same-origin", cache: "no-store", signal: controller.signal });
      const next: unknown = response.ok ? await response.json() : null;
      if (!controller.signal.aborted) {
        const row = next as MaterialAreaRead | null;
        setData(row?.state === "ready" && Array.isArray(row.entries) ? row : null);
      }
    } catch {
      if (!controller.signal.aborted) setData(null);
    }
  }, [enabled, endpoint]);

  useEffect(() => {
    let mounted = true;
    queueMicrotask(() => { if (mounted) void refresh(); });
    return () => { mounted = false; current.current?.abort(); };
  }, [refresh]);

  const entries = useMemo(() => new Map(data?.entries.map((entry) => [entry.submissionId, entry])), [data]);
  return { data: enabled ? data : null, entries, refresh };
}
