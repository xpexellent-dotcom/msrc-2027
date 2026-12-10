import type { PresentationFormat } from "./presentation-schedule";

export type JudgeMaterial = { id: string; name: string; size: number; mime: string };
export type StaffOnsiteMaterial = JudgeMaterial & { shared: boolean };
export type StaffOnsiteEntry = {
  allocationId: string;
  format: PresentationFormat;
  piVerificationVersion: number;
  piStatus: "required" | "matched" | "no_match" | "stale" | "not_required";
  files: StaffOnsiteMaterial[];
};

export function onsiteAction(action: string): boolean {
  return action === "verify_oral_pi" || action === "share_judge_material" || action === "unshare_judge_material";
}
