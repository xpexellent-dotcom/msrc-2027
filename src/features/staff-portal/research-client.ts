"use client";
import type { ResearchPayload, ResearchResponse, ScientificQueueCursor, ScientificQueueStage } from "./research-contract";

type ResearchReadOptions = { signal?: AbortSignal } & (
  | { area?: "window" | "settings" | "screening-settings" | "list" | "reviewers" | "queue" | "packet" | "submission"; assignmentId?: string; submissionId?: string }
  | { area: "list-page"; query: string; stage: ScientificQueueStage; cursor?: ScientificQueueCursor | null }
);

export async function requestResearch(payload?: ResearchPayload, options: ResearchReadOptions = {}): Promise<ResearchResponse> {
  try {
    const query = new URLSearchParams({ area: options.area ?? "settings" });
    if (options.area === "list-page") {
      if (options.query) query.set("query", options.query);
      query.set("stage", options.stage);
      if (options.cursor) {
        query.set("afterFinalizedAt", options.cursor.finalizedAt);
        query.set("afterSubmissionId", options.cursor.submissionId);
      }
    } else {
      if (options.assignmentId) query.set("assignmentId", options.assignmentId);
      if (options.submissionId) query.set("submissionId", options.submissionId);
    }
    const response = await fetch(`/api/staff-portal/research${payload ? "" : `?${query}`}`, { method: payload ? "POST" : "GET", cache: "no-store", credentials: "same-origin", signal: options.signal, ...(payload ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) } : {}) });
    if (!response.headers.get("content-type")?.includes("application/json")) return { state: "unavailable" };
    const value = await response.json() as ResearchResponse; return value && typeof value.state === "string" ? value : { state: "unavailable" };
  } catch { return { state: "unavailable" }; }
}
