"use client";

import { useEffect, useState } from "react";
import type { Locale } from "@/lib/i18n";
import { ABSTRACT_PROGRESS_STAGES, type AbstractProgress } from "@/features/submissions/contracts";
import { abstractCopy } from "@/features/submissions/copy";
import { abstractRecord } from "@/features/submissions/validation";
import { formatWindowInstant } from "@/features/submissions/window-copy";
import type { ParticipantProfile } from "./contracts";

function readProgress(value: unknown): AbstractProgress | null {
  const response = abstractRecord(value);
  const progress = abstractRecord(response?.progress);
  if (response?.state !== "ready" || Object.keys(response).length !== 2 || !progress || Object.keys(progress).length !== 3) return null;
  const { reference, at } = progress;
  const stage = ABSTRACT_PROGRESS_STAGES.find((item) => item === progress.stage);
  if (!stage || typeof reference !== "string" || !reference.trim() || reference.length > 160) return null;
  if (at !== null && (typeof at !== "string" || !Number.isFinite(Date.parse(at)) || new Date(at).toISOString() !== at)) return null;
  return { reference, stage, at };
}

export function ParticipantAbstractProgress({ locale, account }: { locale: Locale; account: ParticipantProfile }) {
  const [snapshot, setSnapshot] = useState<{ account: ParticipantProfile; progress: AbstractProgress } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(`/api/abstracts?locale=${locale}&view=progress`, {
          credentials: "same-origin", cache: "no-store", signal: controller.signal,
        });
        const progress = response.ok ? readProgress(await response.json()) : null;
        if (!controller.signal.aborted) setSnapshot(progress ? { account, progress } : null);
      } catch {
        if (!controller.signal.aborted) setSnapshot(null);
      }
    }
    function restore(event: PageTransitionEvent) {
      if (!event.persisted) return;
      controller.abort();
      // The account shell revalidates the session after a history restore.
      setSnapshot(null);
    }

    void load();
    window.addEventListener("pageshow", restore);
    return () => {
      controller.abort();
      window.removeEventListener("pageshow", restore);
    };
  }, [account, locale]);

  if (snapshot?.account !== account) return null;
  const { progress } = snapshot;
  return <p data-testid="participant-abstract-progress" role="status">
    <strong>{abstractCopy[locale].status[progress.stage]}</strong>{" · "}<bdi dir="ltr">{progress.reference}</bdi>
    {progress.at ? <> {"· "}<time dateTime={progress.at}>{formatWindowInstant(progress.at, locale)}</time></> : null}
  </p>;
}
