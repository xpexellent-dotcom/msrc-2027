"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ResearchCertificateOwnerResponse, ResearchCertificateStaffResponse } from "./certificate-contract";

export const researchCertificatesStaffEndpoint = "/api/staff-portal/research-certificates";
export const researchCertificatesPresenterEndpoint = "/api/research-certificates";

export function useResearchCertificateView<T extends ResearchCertificateOwnerResponse | ResearchCertificateStaffResponse>(url: string, enabled = true) {
  const [data, setData] = useState<T | null>(null);
  const current = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    if (!enabled) return;
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    try {
      const response = await fetch(url, { credentials: "same-origin", cache: "no-store", signal: controller.signal });
      const value = (await response.json()) as T;
      if (!controller.signal.aborted) setData(value?.state === "ready" ? value : null);
    } catch {
      if (!controller.signal.aborted) setData(null);
    }
  }, [enabled, url]);

  useEffect(() => {
    let mounted = true;
    queueMicrotask(() => { if (mounted) void refresh(); });
    return () => { mounted = false; current.current?.abort(); };
  }, [refresh]);

  return { data: enabled ? data : null, refresh };
}

export async function requestResearchCertificateAction(action: string, payload: Record<string, unknown>, operationId: string, formToken: string, endpoint = researchCertificatesStaffEndpoint) {
  const response = await fetch(endpoint, {
    method: "POST", credentials: "same-origin", cache: "no-store", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, payload, operationId, formToken }),
  });
  return await response.json() as { state: string; formToken?: string; batchId?: string; count?: number };
}
